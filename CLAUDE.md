<!--
FILE: CLAUDE.md
PURPOSE: Thin Claude Code adapter — routing + tool-unique commands only. All facts live upstream.
LAST-VERIFIED: 2026-10-09 (documentation routing; deployment not tested)
CHANGE NOTES:
  - 2026-10-02: instruction-system refactor — restated AGENTS.md content removed (doc headers, .agents layout, git/grilling/CI blocks); stale claims fixed (9-tool count → registry pointer, archived test paths). Pre-refactor copy: docs/engineering/archive/2026-10-02-instruction-refactor/CLAUDE.pre-refactor.md
  - 2026-10-06: AGENTS.md §18 Agent Operating Contract added (nine canonical behaviour rules); this adapter gained a compress-only pointer block + the verified deploy command surface (`deploy:all`/`deploy:azure`/`deploy:hosting`/`smoke` all confirmed present in package.json 2026-10-06). No new facts: every rule lives upstream in §18.
  - 2026-10-12: AGENTS.md §21 Agent Work Modes added (DISCOVER/PLAN/IMPLEMENT/RESUME); pointer in Operating rules below. No new facts: every mode lives upstream in §21.
  - 2026-11-08: AGENTS.md §22 Global Personas added (persona system + task router + global rules); this adapter gained a compress-only pointer block. No new facts: every persona lives upstream in AGENTS.md §22 and ~/.config/agent-personas/global-personas.md.
-->

# AGENTS.md - CapeWise AI Development Instructions

## Project

CapeWise is a multi-tenant urban property intelligence and WebGIS platform focused on Cape Town and the Western Cape.

## Mandatory Documentation

Before making changes, consult the relevant project documentation.

### Core
- `README.md` - Project setup and overview
- `DESIGN.md` - UI/UX and interaction principles
- `ARCHITECTURE.md` - System architecture and boundaries
- [`docs/DOCUMENTATION_MAP.md`](docs/DOCUMENTATION_MAP.md) - Canonical source-of-truth matrix for all concerns
- `docs/REQUIREMENTS.md` - Functional and non-functional requirements
- `docs/PRODUCT.md` - Product objectives and scope

### Engineering
- `docs/API_CONTRACTS.md`
- `docs/DATA_MODEL.md`
- `docs/SECURITY.md`
- `docs/TESTING.md`
- `docs/DEPLOYMENT.md`
- `docs/GIS_DATA_GOVERNANCE.md`

### Planning
- `docs/ROADMAP.md`
- `docs/BACKLOG.md`
- `docs/IMPLEMENTATION_HANDOFF.md`
- `docs/REPOSITORY_AUDIT.md`
- `docs/decisions/`
- `docs/features/`

## Source-of-Truth Rules

1. Inspect the current repository before assuming documented behavior is implemented.
2. Current source code and executable configuration establish current implementation behavior.
3. Approved architecture decisions establish intended architectural constraints.
4. Requirements and feature specifications describe expected behavior, not necessarily existing functionality.
5. Historical documentation and proposed ADRs are not automatically authoritative.
6. Report contradictions rather than silently choosing an interpretation.

## Required Workflow

1. Discover and inspect the relevant code.
2. Read the applicable documentation.
3. Identify implementation gaps and documentation inconsistencies.
4. Classify findings as CURRENT, PARTIAL, PLANNED, PROPOSED, BLOCKED, or RESEARCH_REQUIRED.
5. Produce a scoped implementation plan with dependencies, risks and acceptance criteria.
6. Wait for approval before major architectural changes or feature implementation.
7. Implement one approved, manageable task at a time.
8. Run relevant lint, TypeScript, build, tests and security checks.
9. Update affected documentation after verified changes.

## Non-Negotiable Engineering Constraints

- Preserve tenant isolation and server-side authorization.
- Never treat UI-only feature restrictions as security controls.
- Use EPSG:4326 and longitude/latitude ordering at defined GIS interchange boundaries.
- Do not invent statutory zoning, valuation, parcel or other official evidence.
- Preserve evidence provenance, source dates, uncertainty and limitations.
- Do not expose credentials or sensitive tenant information.
- Never describe unimplemented features as complete.
- Do not merge or deploy failing changes.

## Agent Output Format

For each task provide:

- Objective
- Relevant documentation
- Verified current behavior
- Gaps and contradictions
- Proposed implementation
- Files affected
- Dependencies and risks
- Acceptance criteria
- Validation results
- Documentation updates

## Default Mode

Start in **PLAN / READ-ONLY MODE** unless implementation is explicitly authorized.

Do not attempt to implement the entire roadmap in one execution.

---

# CLAUDE.md — Claude Code Adapter (CapeWise)

Compressed adapter. AGENTS.md decides on conflict; all detailed policies live in AGENTS.md.

## Commands (Claude-unique surface: the npm script list)

- **Dev (full stack, one process):** `npm run dev` — `tsx server.ts`; Vite middleware mounted in dev (no separate 5173 server)
- **Production backend:** `npm run start` — `node dist/server.cjs`
- **Build:** `npm run build` — `vite build` + esbuild server bundle
- **Lint & typecheck:** `npm run lint` (`eslint src/ && tsc --noEmit`)
- **Quality regression (CI-gated):** `npm run test:quality` (runs `src/services/planning/capewise-quality.regression.test.ts`)
- **Secret scan:** `npm run security:scan` (gitleaks) · **Seed:** `npm run seed` · **Clean:** `npm run clean` · **Smoke:** `npm run smoke`
- **Deploy (FACT, verified in `package.json` 2026-10-06):** `npm run deploy:azure` → `scripts/deploy-azure.sh` (Azure App Service API) · `npm run deploy:hosting` → `scripts/deploy-firebase.sh` (Firebase Hosting static SPA) · `npm run deploy:all` → `scripts/deploy-all.sh` (orchestrates both). Order is API first, then hosting. There is no bare top-level `deploy` script (only the three suffixed variants above). For a pre-deploy smoke probe see AGENTS.md §12.
- **Run a single test/demo file:** `npx tsx <file>.ts` (no unified framework; Playwright specs live in `e2e-verification/` — `npx playwright test`)

## Claude-specific behavior

- `.claude/rules/*.md` (13 files) auto-apply by `paths:` glob and compress `AGENTS.md` + `docs/engineering/domains/`. `.claude/skills|agents|commands` are symlinks into `.agents/` / user-global config — never author content under `.claude/` (AGENTS.md §16).
- Before editing any path, read its canonical domain doc; adapters are compressions, not sources.
- Follow AGENTS.md §8 for `FILE:` headers on edited/created **source** files (`.md`/config use slim headers), §10 for claim tagging (FACT/ASSUMPTION/VERIFIED), §11 for tiered interactive scoping and gates, §17 for governance of instruction-file edits.
- **Completion protocol (AGENTS.md §11):** after any code change, dispatch the repo-registered `docs-writer` Task subagent (`.claude/agents/docs-writer.md`) for the docs pass, then write a timestamped completion note to `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail; format in docs/engineering/AI-AGENT-GOVERNANCE.md §G). Never report complete before both.
- Do not run `git push`, force operations, or history rewrites without explicit user authorization (AGENTS.md §11 approval gates).
- **Documentation workflow:** read [AGENTS.md §19](AGENTS.md#19-documentation-and-agent-operating-contract) and [docs navigation](docs/README.md). Keep current-source verification separate from intended requirements; Proposed ADRs remain unapproved. Explicit documentation authorization permits scoped edits; otherwise follow the approval gates.

## Directory-Scoped Instructions

Follow the repository root `AGENTS.md`.

Before **changing** a file — create, edit, move or delete — read every
nested `AGENTS.md` from the repository root down to that directory, in
parent-to-child order. Reading, listing and searching are not gated.

The authoritative directory→file list is `AGENTS.md` §20.3. Nested files
are not guaranteed to auto-load in every host, so cite the one you used.

For `docs/**`, load `docs/AGENTS.md` first. Recheck on a directory,
branch, worktree or scope change, and before delegating to a subagent.

Tier 2 changes require the interview in
`docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`; instruction-file
edits are never exempt from it.

## Operating rules

Read [AGENTS.md §18](AGENTS.md#18-agent-operating-contract-tool-neutral-behaviour-rules) for the ten canonical behavior rules and §19 for documentation routing and approval boundaries. Interactive interview protocol: [`docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`](docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md). Security and Git gates: [`docs/engineering/SECURITY_AND_GIT_GATES.md`](docs/engineering/SECURITY_AND_GIT_GATES.md). This adapter introduces no independent policy. Preserve the host-specific conventions above; command availability does not grant authorization to execute deployments, seeds, cleanup or Git operations. Agent work modes (DISCOVER / PLAN / IMPLEMENT / RESUME): canonical definitions in [AGENTS.md §21](AGENTS.md#21-agent-work-modes-shared-definitions); task gating in [`docs/planning/AGENT_TASK_PROTOCOL.md`](docs/planning/AGENT_TASK_PROTOCOL.md), eligible work in [`docs/planning/15-NEXT-WORK-QUEUE.md`](docs/planning/15-NEXT-WORK-QUEUE.md). DISCOVER and PLAN never modify product code; IMPLEMENT works one READY task only; RESUME preserves uncommitted changes.

## Global Personas

Personas and the task router live upstream in `AGENTS.md` §22 and in the global config
`~/.config/agent-personas/global-personas.md`. This adapter is compress-only: use the
persona that best fits the TASK; never author persona content here. Default persona when
no task matches: **Lelouch** for planning, **Law** for execution.


# MERGED FROM CLAUDE CODE VISUAL BIBLE (Mark J. Price)

tail: cannot open '/home/mr/Desktop/capewise/CLAUDE_BIBLE_EXTRACT.md' for reading: No such file or directory


# MERGED FROM CLAUDE CODE VISUAL BIBLE (Mark J. Price)

comes later
Watch out: Look at the person you named in your brief’s user and problem section. If 
it’s “anyone who wants to...” or “small business owners who need...,” you’ve written a 
product for a market, not a tool for a person, and you’ll stumble upon the age-old business 
nightmare known as “marketing and distribution.” That’s a fair idea to have, but it’s a 
separate project with its own separate skills, not something to fold into your first brief. 
If a business idea excites you while you’re drafting a brief, write it down somewhere else, 
outside your brief file. Keep the brief itself aimed at the small, specific version you’ll 
actually build and use this week.
Watch out: A brief with ten “must have” features is not a brief for a first version. It is a 
wish list. If your smallest useful version has more than three or four items, look for the 
ones you could postpone without the result becoming useless.
Real-world example: A student wanted to build a study-timer tool but kept adding ideas: 
statistics, sounds, themes, and reminders. Writing a one-page brief forced a choice: 
the first version would only start a timer, count down, and alert her when it finished. 
Everything else became a clearly labeled non-goal, ready for a future version once the 
first one actually worked.

Chapter 1.6 Turn an Idea into a Build Brief36
Write acceptance criteria and non-goals
Acceptance criteria are specific, checkable statements that tell you whether the result actually works. 
“The tool renames files correctly” is vague. “Given a folder of .jpg files, the tool renames each one to 
YYYY-MM-DD-original-name.jpg based on the date it was taken” is more detailed and something you 
can actually test.
Non-goals are things you are deliberately not building yet, written down so you and Claude Code both 
remember they were a choice, not an oversight. Non-goals prevent a small project from quietly growing 
into a big one before you have proven the small version works. A lack of non-goals can lead to Claude 
going wild and creating a mess of functionality that you don’t want.
A one-page brief usually has four short parts: the user and problem, the smallest useful version, two 
or three acceptance criteria, and two or three non-goals:
Figure 1.6B: A one-page brief needs only four short sections to give Claude Code, and you, something 
clear to check against
Understand Markdown, the format behind BRIEF.md
When you save your brief as BRIEF.md, you are using a simple text format called Markdown. Markdown 
lets you add headings, bold words, and lists to a plain text file with ordinary keyboard characters, instead 
of clicking buttons in a word processor. The .md at the end of the file name tells VS Code, and most 
other programs, that the file uses Markdown.
Good practice: Write acceptance criteria you could hand to someone else and have them 
check your result without asking you what you meant. If a criterion needs you to explain 
it further, it is not specific enough yet.

Chapter 1.6 Turn an Idea into a Build Brief 37
Markdown was designed to stay readable even before it’s formatted. A line that starts with a pound sign 
becomes a heading. A line that starts with a dash becomes a list item. You don’t need special software 
to open or edit a Markdown file. Any plain text editor works. VS Code adds something more useful: a 
preview that shows how the formatting will look, covered later in this chapter.
Claude Code reads Markdown files easily, which is one reason briefs, notes, and instructions in this 
book are usually saved as .md files rather than as Word documents or plain .txt files.
Format text with Markdown syntax
A one-page brief needs only a handful of Markdown symbols. Learn these and you can format almost 
any file in this book:
Document 
element
Markdown syntax and when to use it
Headings Use a pound sign (#) at the start of a line for a heading. One pound sign makes the 
largest heading, usually the title of the document. Two pound signs (##) make a smaller 
heading, useful for the four sections of a brief: user and problem, smallest useful version, 
acceptance criteria, and non-goals. You can use up to six pound signs for heading levels 1 
to 6.
Emphasis Use a single asterisk around a word or phrase to make it italicized, written as *italic 
text*. Use two asterisks around a word or phrase to make it bold, written as **bold 
text**. Bold works well for a label you want to stand out, such as **Acceptance 
criteria**.
Bullets Use a dash and a space or an asterisk and a space at the start of a line for a bullet list item, 
such as one of your acceptance criteria:
- Renames each .jpg file to include the date it was taken
- Leaves the file extension unchanged
Numbered steps Use a number, a period, and a space for a numbered list when the order matters, such as 
steps someone should follow to test your tool.
1. First step.
2. Second step.
Vertical spacing Leave a blank line between a heading and the text that follows it, and between one 
paragraph and the next. Markdown uses blank lines to tell where one block of text ends 
and another begins. Without that blank line, a list or a paragraph may not display the 
way you expect.
Code Use a single backtick around a word or phrase to make it monospace, written as 
`monospace`. This is good for code fragments and filesystem names. For a block of code 
or terminal output, surround the block with triple-backticks with a language code to 
apply color syntax highlighting in preview:
```html
<title>This is the title of this webpage.</title>
```

Chapter 1.6 Turn an Idea into a Build Brief38
Tables Lay out data by defining vertical-bar-separated column values and three-dashed rows:
Fruit|Price
---|---
Apples|US$2.99
Bananas|US$3.99
Table 1.6A: Styling common document elements using Markdown syntax
Here’s a short brief written in Markdown, showing headings, bold text, and bullet lists together:
# Photo Renamer
## User and problem
Someone who imports **hundreds** of vacation photos and can never find
a specific one later.
## Smallest useful version
Rename each photo to include the date it was taken.
## Acceptance criteria
- Given a folder of `.jpg` files, renames each one to `YYYY-MM-DD-original-name.jpg` 
based on the date it was taken
- Leaves files that already match this pattern *unchanged*
## Non-goals
- Sorting photos into folders
- Handling file types other than `.jpg`
Create BRIEF.md in VS Code
You can create your brief directly in VS Code, the same editor you use to work with Claude Code:
1. In VS Code, open the Explorer panel on the left, showing the files in your project folder.
2. Right-click an empty area of the Explorer panel and choose New File.
3. Type BRIEF.md as the file name, including the .md ending, and press Enter.
4. Type your brief into the new file, using the headings, bold text, and bullet lists from the previous 
section.
5. Save the file with Ctrl+S on Windows or Cmd+S on a Mac.
Good practice: Keep a blank line above and below every heading and every list. This one 
habit prevents most Markdown formatting problems.

Chapter 1.6 Turn an Idea into a Build Brief 39
You should now see BRIEF.md listed in the Explorer panel, with your text saved inside it.
Preview your Markdown file in VS Code
Before you hand your brief to Claude Code, it helps to see how the formatting will actually look, not 
just the raw text with its pound signs and asterisks:
1. Open BRIEF.md in VS Code if it isn’t already open.
2. Click the preview icon in the top-right corner of the editor tab. It looks like a small page with a 
magnifying glass.
3. VS Code opens a second pane showing your brief with real headings, bold text, and bullet points, 
updated as you type in the file on the left.
Figure 1.6C: VS Code showing a preview of BRIEF.md
If you don’t see the preview icon, you can open the same view with Ctrl+Shift+V on Windows or 
Cmd+Shift+V on a Mac.
With Markdown syntax and a working preview, you can write a BRIEF.md that looks as clear to Claude 
Code as it does to you. The next section puts this into practice with your own idea.
Good practice: In VS Code, ensure that File | Auto Save is selected to automatically save 
changes to files.
Watch out: A missing blank line above a list is the most common reason a Markdown 
file doesn’t preview the way you expect. If a section looks wrong in the preview, check 
for a blank line between the heading and the list below it.

Chapter 1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits40
Try it now
Turn one of your own ideas into a complete one-page brief:
1. Choose one small idea, real or imaginary, for a tool, website, or app.
2. Write one or two sentences naming the user and their problem.
3. Write one or two sentences describing the smallest useful version.
4. Write two or three acceptance criteria you could actually check.
5. Write two or three non-goals for this first version.
6. Save this as a file named BRIEF.md in a project folder, or keep it in your notes for now.
Check the result
 Does your brief name a specific user and a specific problem, not just a feature?
 Could someone else check your acceptance criteria without asking what you meant?
 Have you written down at least two things you are deliberately not building yet?
 Would you feel comfortable handing this brief to Claude Code as a starting point?
With a brief written, you have a clear target and a way to check the result against it later. The next 
chapter sharpens how you actually ask for that result, turning a rough request into a prompt with the 
context, task, constraints, and checks Claude Code needs.
Chapter 1.7 Give Claude Instructions It Can Use, Then Plan 
Before It Edits
In this chapter, you will learn a simple structure for writing prompts, so your requests to Claude Code 
are easier to act on and easier to check. You will also practice asking Claude Code to inspect a project 
and propose a plan before it changes anything, splitting a larger task into small, safe steps you can 
review before a single file changes.
You do not need a project open for the first half of this chapter, though it helps to have one nearby to 
try these prompts for real. For the second half, you need a project folder open, ideally one with a few 
files in it already, such as the one from Chapter 1.4. By the end of this chapter, you should be able to 
spot the difference between a weak prompt and a strong one, and feel comfortable asking for a plan 
first on any task that touches more than one small file.
What to ask next: Once you have a draft brief, ask Claude Code to pressure-test it before 
you build anything:
Read this brief and tell me if any part is vague, missing, or likely to 
cause confusion once I ask you to build it.
Learn more online: Writing good acceptance criteria is a skill borrowed from professional 
software teams. If you want to go deeper than this chapter covers, search for “user story 
acceptance criteria” from a reputable software development source for further examples. 
For example, What is acceptance criteria? Examples and best practices (Atlassian): https://
www.atlassian.com/work-management/project-management/acceptance-criteria.

Chapter 1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits 41
Supply context, task, constraints, and checks
A prompt that gets a useful result usually has four parts, even when they are only a sentence each:
• Context: What Claude Code needs to know before it starts, such as which file or folder you mean, 
or what already exists.
• Task: Exactly what you want done, in specific, concrete terms.
• Constraints: What to avoid or keep unchanged, such as “don’t add any new packages” or “keep 
the existing colors.”
• Checks: How you or Claude Code will know the result is right, such as “the page should still open 
without errors.”
You do not need to label these four parts every time you write a prompt. Once you know they exist, 
you will naturally include them, the same way a clear email covers who, what, and by when without 
formal headings.
Figure 1.7A: A strong prompt specifies its context, task, constraints, and checks, even in a single 
sentence
Ask for explanations at your level
Claude Code adjusts how it explains things when you tell it what you already know. If a reply uses a 
term you do not recognize, say so instead of guessing or skipping past it.
Try phrases such as “explain that in plain language, I haven’t used this term before,” or “I understand 
HTML but not JavaScript yet, can you explain this part with that in mind.” Asking this way is not a sign 
you are behind. It is how you keep control of a project you are directing, rather than just approving 
whatever appears.
Watch out: Packing several unrelated changes into one prompt, such as a new color 
scheme, a new feature, and a bug fix all at once, makes it hard to review the result and 
hard to undo just one part if something goes wrong. Keep requests focused on one 
outcome at a time.