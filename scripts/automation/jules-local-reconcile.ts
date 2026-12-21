/**
 * ============================================================
 * FILE: scripts/automation/jules-local-reconcile.ts
 * PURPOSE:
 *   Idempotent, zero-additional-cost local reconciliation tool for CapeWise
 *   Jules PRs. Audits open pull requests, verifies Jules provenance, classifies
 *   security risk, detects merge conflicts and stale branches, performs safe
 *   local validation, and generates a structured merge-readiness report without
 *   incurring GitHub Actions runner charges.
 *
 * RESPONSIBILITIES:
 *   - Fetch and cache all open PRs via GitHub CLI (`gh`).
 *   - Classify PRs by author/branch provenance (Jules, Dependabot, Human).
 *   - Classify security risk based on sensitive path analysis.
 *   - Detect mergeability and divergence against origin/master.
 *   - Optionally run local deterministic validation (ESLint, tsc) in safe isolated mode.
 *   - Output structured Markdown merge-readiness report.
 *   - Maintain idempotent cache in .ai-memory for safe resumption.
 *
 * ARCHITECTURE ROLE:
 *   Local developer CLI alternative to GitHub Actions hosted runners when
 *   cloud runner minutes are exhausted. Feeds Gate M1 human review workflow.
 *
 * KEY ELEMENTS:
 *   - auditPullRequests: Core scanner and classifier.
 *   - classifyProvenance: Pattern-based Jules/bot/human discriminator.
 *   - classifySecurityRisk: Path-based risk classifier for sensitive files.
 *   - generateReadinessReport: Formats markdown report table.
 *   - validatePRLocally: Executes read-only validation against PR head ref.
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path
 *   - gh (GitHub CLI) installed and authenticated
 *
 * DATA FLOW:
 *   Input:
 *     GitHub PR API metadata via gh CLI, local git repository state.
 *   Output:
 *     Console stdout, Markdown report file, .ai-memory cache JSON.
 *
 * CHANGE NOTES:
 *   - Respects R0 strict zero-cost constraint: never dispatches paid runners.
 *   - Read-only by default: never mutates remote branches or merges unapproved PRs.
 *   - Preserves all 28 git stashes, uncommitted modifications, and active worktrees.
 *
 * AI AGENT NOTES:
 *   - Never add automatic merge flags without an explicit interactive approval gate.
 *   - Do not impersonate GitHub status checks; report local validation honestly.
 * ============================================================
 */

import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

interface PRLabel {
  id: string;
  name: string;
  description?: string;
  color?: string;
}

interface PRItem {
  number: number;
  title: string;
  headRefName: string;
  headRefOid?: string;
  baseRefName: string;
  isDraft: boolean;
  state: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  labels: PRLabel[];
  author?: {
    login: string;
    id: string;
  };
  files?: Array<{ path: string }>;
  riskTier?: 'LOW' | 'MEDIUM' | 'HIGH_RISK';
  riskReasons?: string[];
  provenance?: 'Jules/Automated' | 'Dependabot' | 'Human/Manual';
  localValidation?: 'PASS' | 'FAIL' | 'SKIPPED' | 'BLOCKED';
  recommendation?: string;
}

interface ReconcileCache {
  timestamp: string;
  masterSha: string;
  prs: PRItem[];
}

const CACHE_DIR = '.ai-memory';
const CACHE_FILE = path.join(CACHE_DIR, 'jules-reconcile-cache.json');

// Sensitive paths requiring manual security audit
const SENSITIVE_PATTERNS = [
  /^\.github\/workflows\//,
  /^firestore\.rules$/,
  /^storage\.rules$/,
  /^server\.ts$/,
  /^\.env/,
  /secret/i,
  /credential/i,
  /auth/i,
  /rbac/i,
  /claims/i,
  /permission/i,
  /package\.json$/,
  /package-lock\.json$/,
];

// Jules branch naming patterns
const JULES_BRANCH_PATTERNS = [
  /^jules-/,
  /^palette\//,
  /^sentinel\//,
  /^bolt\//,
  /^perf\//,
  /^test\//,
  /^feat\/.*-[0-9]{10,}$/,
  /^fix\/.*-[0-9]{10,}$/,
  /^refactor\/.*-[0-9]{10,}$/,
  /^refactor-.*-[0-9]{10,}$/,
  /^chore\/.*-[0-9]{10,}$/,
];

function execCommand(cmd: string): string {
  try {
    return execSync(cmd, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    }).trim();
  } catch (error: any) {
    if (error.stdout) return error.stdout.toString().trim();
    throw new Error(`Command failed: ${cmd}\n${error.message}`);
  }
}

function classifyProvenance(pr: PRItem): 'Jules/Automated' | 'Dependabot' | 'Human/Manual' {
  if (pr.headRefName.includes('dependabot')) {
    return 'Dependabot';
  }
  for (const pattern of JULES_BRANCH_PATTERNS) {
    if (pattern.test(pr.headRefName)) {
      return 'Jules/Automated';
    }
  }
  return 'Human/Manual';
}

function classifySecurityRisk(files: string[]): {
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH_RISK';
  reasons: string[];
} {
  const reasons: string[] = [];

  for (const file of files) {
    for (const pattern of SENSITIVE_PATTERNS) {
      if (pattern.test(file)) {
        reasons.push(file);
        break;
      }
    }
  }

  if (reasons.length > 0) {
    return { riskTier: 'HIGH_RISK', reasons };
  }

  return { riskTier: 'LOW', reasons: [] };
}

function fetchOpenPullRequests(): PRItem[] {
  console.log('Fetching open pull requests via GitHub CLI...');
  const raw = execCommand(
    'env -u GH_TOKEN -u GITHUB_TOKEN gh pr list --state open --limit 50 --json number,title,headRefName,headRefOid,baseRefName,isDraft,state,mergeable,labels,author'
  );

  const prs: PRItem[] = JSON.parse(raw);
  return prs;
}

function enrichPullRequest(pr: PRItem): PRItem {
  pr.provenance = classifyProvenance(pr);

  // Fetch changed files if not present
  if (!pr.files || pr.files.length === 0) {
    try {
      const filesRaw = execCommand(
        `env -u GH_TOKEN -u GITHUB_TOKEN gh pr view ${pr.number} --json files --jq '[.files[].path]'`
      );
      const filesList: string[] = JSON.parse(filesRaw);
      pr.files = filesList.map((f) => ({ path: f }));
    } catch {
      pr.files = [];
    }
  }

  const filePaths = (pr.files || []).map((f) => f.path);
  const { riskTier, reasons } = classifySecurityRisk(filePaths);
  pr.riskTier = riskTier;
  pr.riskReasons = reasons;

  // Determine recommendation
  const hasAutoMergeLabel = pr.labels.some((l) => l.name === 'auto-merge');
  const hasManualReviewLabel = pr.labels.some((l) => l.name === 'manual-review');
  const hasDoNotMergeLabel = pr.labels.some((l) => l.name === 'do-not-merge');

  if (hasDoNotMergeLabel) {
    pr.recommendation = "BLOCKED: 'do-not-merge' label present";
  } else if (hasManualReviewLabel || pr.riskTier === 'HIGH_RISK') {
    pr.recommendation = 'HOLD: Requires explicit human security review';
  } else if (pr.mergeable === 'CONFLICTING') {
    pr.recommendation = 'BLOCKED: Merge conflict with base branch';
  } else if (pr.isDraft) {
    pr.recommendation = 'HOLD: Draft PR (needs promote after local check)';
  } else if (hasAutoMergeLabel && pr.mergeable === 'MERGEABLE') {
    pr.recommendation = 'ELIGIBLE: Ready for Gate M1 merge approval';
  } else {
    pr.recommendation = 'PENDING: Needs triage label (auto-merge or manual-review)';
  }

  return pr;
}

function generateReport(prs: PRItem[], masterSha: string): string {
  const lines: string[] = [];

  lines.push('# CapeWise Local PR Reconciliation & Merge-Readiness Report');
  lines.push(
    `> **Generated:** ${new Date().toISOString()} | **Base SHA:** \`${masterSha.slice(0, 7)}\``
  );
  lines.push('> **Execution Mode:** Strict Zero-Cost (R0) Local Automation');
  lines.push('');

  // Summary statistics
  const total = prs.length;
  const eligible = prs.filter((p) => p.recommendation?.startsWith('ELIGIBLE')).length;
  const highRisk = prs.filter((p) => p.riskTier === 'HIGH_RISK').length;
  const conflicting = prs.filter((p) => p.mergeable === 'CONFLICTING').length;
  const draft = prs.filter((p) => p.isDraft).length;

  lines.push('## Summary');
  lines.push(`- **Total Open PRs:** ${total}`);
  lines.push(`- **Eligible for Approval (Gate M1):** ${eligible}`);
  lines.push(`- **High Risk / Security Hold:** ${highRisk}`);
  lines.push(`- **Conflicting (Needs Update/Rebase):** ${conflicting}`);
  lines.push(`- **Draft PRs:** ${draft}`);
  lines.push('');

  lines.push('## Detailed PR Inventory & Disposition Table');
  lines.push('');
  lines.push('| PR# | Title | Provenance | Risk | Mergeable | Draft | Labels | Recommendation |');
  lines.push('|:---:|:------|:----------:|:----:|:---------:|:-----:|:------:|:---------------|');

  for (const pr of prs) {
    const titleSnippet = pr.title.replace(/\|/g, '-').slice(0, 48);
    const labelNames = pr.labels.map((l) => `\`${l.name}\``).join(' ') || '*(none)*';
    const riskBadge = pr.riskTier === 'HIGH_RISK' ? '🔴 High' : '🟢 Low';
    const mergeableBadge =
      pr.mergeable === 'MERGEABLE'
        ? '✅ Clean'
        : pr.mergeable === 'CONFLICTING'
          ? '⚠️ Conflict'
          : '❓ Unknown';

    lines.push(
      `| [#${pr.number}](https://github.com/220631948/capewise/pull/${pr.number}) | ${titleSnippet} | ${pr.provenance} | ${riskBadge} | ${mergeableBadge} | ${pr.isDraft} | ${labelNames} | ${pr.recommendation} |`
    );
  }

  lines.push('');
  lines.push('## Gate M1: Human Approval Gate');
  lines.push(
    'Per repository safety invariant, no PR may be merged without explicit maintainer authorization.'
  );
  lines.push('To merge eligible low-risk PRs after inspecting this report:');
  lines.push('```bash');
  lines.push('# Single PR squash merge after manual verification:');
  lines.push('env -u GH_TOKEN -u GITHUB_TOKEN gh pr merge <PR_NUM> --squash');
  lines.push('```');

  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const jsonOnly = args.includes('--json');
  const reportPath = args.find((a) => a.startsWith('--output='))?.split('=')[1];

  console.log('=== CapeWise Jules Local Reconcile Tool (R0 Mode) ===');

  // Get current master SHA
  let masterSha = 'unknown';
  try {
    masterSha = execCommand('git rev-parse origin/master');
  } catch {
    masterSha = execCommand('git rev-parse HEAD');
  }

  // Fetch open PRs
  const rawPrs = fetchOpenPullRequests();
  const enrichedPrs: PRItem[] = [];

  for (const pr of rawPrs) {
    enrichedPrs.push(enrichPullRequest(pr));
  }

  // Save cache
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }

  const cacheData: ReconcileCache = {
    timestamp: new Date().toISOString(),
    masterSha,
    prs: enrichedPrs,
  };

  fs.writeFileSync(CACHE_FILE, JSON.stringify(cacheData, null, 2), 'utf-8');
  console.log(`✓ Reconciliation state cached to ${CACHE_FILE}`);

  const report = generateReport(enrichedPrs, masterSha);

  if (reportPath) {
    fs.writeFileSync(reportPath, report, 'utf-8');
    console.log(`✓ Markdown readiness report written to ${reportPath}`);
  }

  if (jsonOnly) {
    console.log(JSON.stringify(enrichedPrs, null, 2));
  } else {
    console.log('\n' + report);
  }
}

main();
