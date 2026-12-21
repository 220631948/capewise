/**
 * ============================================================
 * FILE: scripts/qa/verify-permitwise-mount-parity.mjs
 * PURPOSE:
 *   Assert that every Express mount of a PermitWise statutory handler passes
 *   each dependency its own handler declares. It exists because
 *   POST /api/permitwise/parcels/:sg26/opportunity-eval shipped without
 *   `parcelsStore` while its two sibling mounts passed it, leaving the
 *   store-backed resolution branch unreachable over HTTP. 19 unit tests stayed
 *   green because they inject the store themselves and call the handler
 *   directly, so no executable check could see the omission.
 * RESPONSIBILITIES:
 *   - Enumerate /api/permitwise/* route registrations in server.ts
 *   - Resolve each handler's `deps` parameter type from the module it is imported from
 *   - Fail when a handler declares a dep key that a sibling mount passes but this mount omits
 *   - Report INCONCLUSIVE and exit non-zero when anything cannot be resolved statically
 *   - Prove itself capable of failing via --self-test (a guard never seen to fail proves nothing)
 * ARCHITECTURE ROLE:
 *   Static governance gate over the Express surface. Complements, never replaces,
 *   behavioural handler tests. Reported status is a source-shape invariant, not
 *   evidence of runtime or deployed behavior.
 * KEY ELEMENTS:
 *   - main(), analyzeMounts(), collectDepsKeys(), selfTest()
 * DEPENDENCIES:
 *   - typescript (existing repo dependency; same approach as
 *     scripts/qa/verify-user-facing-governance-leaks.mjs)
 *   - Reads server.ts and the permitwise service modules; writes nothing.
 * DATA FLOW:
 *   Input: server.ts + imported handler modules as TypeScript source text.
 *   Output: one line per mount, a summary, exit 0 PASS / 1 FAIL / 2 INCONCLUSIVE.
 * CHANGE NOTES:
 *   - 2026-10-27: created. The expectation is DERIVED from siblings and the handler's
 *     own declared deps, never hardcoded to `parcelsStore`, so the guard also catches
 *     the next dependency a mount forgets to pass.
 *   - A non-literal deps argument yields INCONCLUSIVE rather than a silent pass: an
 *     analyzer that cannot see the dependencies must not report success.
 * AI AGENT NOTES:
 *   - Do not add a mount to an exclude list to get green. Fix the mount or the handler.
 *   - This is a source-shape check. It cannot prove the endpoint works when deployed.
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER_FILE = 'server.ts';
const ROUTE_PREFIX = '/api/permitwise/';

function parse(relPath, text) {
  return ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** Map imported handler symbol names to the module file they come from. */
function buildImportMap(sourceFile) {
  const map = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const specifier = statement.moduleSpecifier.text;
    for (const element of bindings.elements) {
      map.set(element.name.text, specifier);
    }
  }
  return map;
}

/** Collect the keys of an object literal argument. */
function objectLiteralKeys(node) {
  if (!node || !ts.isObjectLiteralExpression(node)) return null;
  const keys = [];
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
      keys.push(property.name.text);
    } else if (ts.isShorthandPropertyAssignment(property)) {
      keys.push(property.name.text);
    } else if (property.kind === ts.SyntaxKind.SpreadAssignment) {
      // Spread makes the key set statically unknown — the caller must treat it as inconclusive.
      return { keys, spread: true };
    }
  }
  return { keys, spread: false };
}

/** Collect member names from a type literal or an interface/type alias declared in the module. */
function membersOfLiteral(literal) {
  const keys = [];
  for (const member of literal.members) {
    if (
      (ts.isPropertySignature(member) || ts.isParameter(member)) &&
      ts.isIdentifier(member.name)
    ) {
      keys.push(member.name.text);
    }
  }
  return keys;
}

function findNamedType(moduleSource, name) {
  let result = null;
  const visit = (node) => {
    if (result) return;
    if (ts.isInterfaceDeclaration(node) && node.name?.text === name) {
      result = membersOfLiteral(node);
      return;
    }
    if (ts.isTypeAliasDeclaration(node) && node.name?.text === name) {
      if (ts.isTypeLiteralNode(node.type)) result = membersOfLiteral(node.type);
      else result = { error: `type alias "${name}" is not an object literal` };
      return;
    }
    node.forEachChild(visit);
  };
  visit(moduleSource);
  return result;
}

/**
 * Find the deps parameter of a handler function and list the keys it declares.
 * deps is the third parameter (req, res, deps); it may be an inline type literal or a
 * named interface / type alias declared in the same module.
 */
function declaredDepsKeys(moduleSource, handlerName) {
  let param = null;
  const visit = (node) => {
    if (param) return;
    const isHandlerDeclaration =
      (ts.isFunctionDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)) &&
      node.parameters.length >= 3;
    if (!isHandlerDeclaration) {
      node.forEachChild(visit);
      return;
    }
    const declaredName =
      (ts.isFunctionDeclaration(node) && node.name?.text) ||
      (ts.isVariableDeclaration(node.parent) && node.parent.name?.text) ||
      null;
    if (declaredName !== handlerName) {
      node.forEachChild(visit);
      return;
    }
    param = node.parameters[2];
  };
  visit(moduleSource);
  if (!param) return { error: `handler "${handlerName}" not found or has no deps parameter` };

  const typeNode = param.type;
  if (!typeNode) return { error: `deps parameter of "${handlerName}" is untyped` };

  let literal = null;
  let named = null;
  if (ts.isTypeLiteralNode(typeNode)) literal = typeNode;
  else if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    named = typeNode.typeName.text;
  } else if (typeNode.kind === ts.SyntaxKind.UnionType) {
    for (const member of typeNode.types) {
      if (ts.isTypeLiteralNode(member)) {
        literal = member;
        break;
      }
      if (ts.isTypeReferenceNode(member) && ts.isIdentifier(member.typeName)) {
        named = member.typeName.text;
        break;
      }
    }
  }
  if (named) {
    const resolved = findNamedType(moduleSource, named);
    if (!resolved)
      return { error: `deps type "${named}" of "${handlerName}" not declared in module` };
    if (resolved.error) return { error: resolved.error };
    return { keys: resolved, via: named };
  }
  if (!literal)
    return {
      error: `deps type of "${handlerName}" is neither an inline literal nor a resolvable named type`,
    };
  return { keys: membersOfLiteral(literal) };
}

/** Find every permitwise route registration and the handler call inside it. */
function analyzeMounts(serverSource, { serverText } = {}) {
  const importMap = buildImportMap(serverSource);
  const mounts = [];
  const inconclusive = [];
  const skipped = [];

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /^(get|post|put|patch|delete)$/.test(node.expression.name.text) &&
      node.arguments.length >= 2 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text.startsWith(ROUTE_PREFIX)
    ) {
      const route = `${node.expression.name.text.toUpperCase()} ${node.arguments[0].text}`;
      const handlers = [];
      const collect = (inner) => {
        if (
          ts.isCallExpression(inner) &&
          ts.isIdentifier(inner.expression) &&
          /^handle\w+Request$/.test(inner.expression.text)
        ) {
          handlers.push({ name: inner.expression.text, depsArg: inner.arguments[2] });
        }
        inner.forEachChild(collect);
      };
      collect(node);
      if (handlers.length === 0) {
        // A route with an inline body does not use the injected-deps pattern at all, so the
        // parity rule does not apply to it. Recorded as a skip, never as a silent pass.
        skipped.push(`${route}: inline handler body, no injected-deps call to compare`);
      }
      for (const handler of handlers) {
        const deps = objectLiteralKeys(handler.depsArg);
        if (!deps) {
          inconclusive.push(
            `${route} -> ${handler.name}: deps argument is not an object literal (cannot inspect keys)`
          );
          continue;
        }
        if (deps.spread) {
          inconclusive.push(
            `${route} -> ${handler.name}: deps object uses a spread (key set unknown)`
          );
          continue;
        }
        const specifier = importMap.get(handler.name);
        if (!specifier) {
          inconclusive.push(`${route} -> ${handler.name}: import origin not found`);
          continue;
        }
        const modulePath = specifier.replace(/^\.\//, '').replace(/\.ts$/, '') + '.ts';
        let moduleText;
        try {
          moduleText = readFileSync(resolve(REPO_ROOT, modulePath), 'utf8');
        } catch (error) {
          inconclusive.push(
            `${route} -> ${handler.name}: cannot read ${modulePath} (${error.code})`
          );
          continue;
        }
        const declared = declaredDepsKeys(parse(modulePath, moduleText), handler.name);
        if (declared.error) {
          inconclusive.push(`${route} -> ${handler.name}: ${declared.error}`);
          continue;
        }
        mounts.push({
          route,
          handler: handler.name,
          modulePath,
          passed: deps.keys,
          declared: declared.keys,
          via: declared.via,
        });
      }
      return;
    }
    node.forEachChild(visit);
  };
  visit(serverSource);
  return { mounts, inconclusive, skipped };
}

function evaluate(mounts) {
  // The expectation is derived, never hardcoded: a key counts as expected on a mount only
  // if that mount's own handler declares it AND at least one sibling mount passes it.
  const passedSomewhere = new Set();
  for (const mount of mounts) for (const key of mount.passed) passedSomewhere.add(key);

  const failures = [];
  const notes = [];
  for (const mount of mounts) {
    const declared = new Set(mount.declared);
    const passed = new Set(mount.passed);
    for (const key of passedSomewhere) {
      if (declared.has(key) && !passed.has(key)) {
        failures.push(
          `${mount.route} -> ${mount.handler} declares deps key "${key}", a sibling mount passes it, this mount omits it`
        );
      }
    }
    for (const key of passed) {
      if (!declared.has(key)) {
        notes.push(
          `${mount.route} -> ${mount.handler} passes "${key}" which its deps type does not declare`
        );
      }
    }
  }
  return { failures, notes };
}

function selfTest() {
  // A guard that has never been observed to fail proves nothing. Mutate real source in
  // memory and confirm the analyzer catches each mutation class.
  const original = readFileSync(resolve(REPO_ROOT, SERVER_FILE), 'utf8');
  let caught = 0;
  const checks = [];

  const omission = original.replace(/\n(\s*)parcelsStore: CADASTRE_PARCELS_STORE,\n/, '\n$1');
  if (omission !== original) {
    const result = evaluate(analyzeMounts(parse(SERVER_FILE, omission)).mounts);
    checks.push({ name: 'omitted parcelsStore is detected', ok: result.failures.length > 0 });
  } else {
    checks.push({
      name: 'omitted parcelsStore is detected',
      ok: false,
      detail: 'mutation did not apply',
    });
  }

  const nonLiteral = original.replace(
    /await handleOpportunityEvaluationRequest\(req, res, \{[\s\S]*?\}\);/,
    'await handleOpportunityEvaluationRequest(req, res, permitwiseDeps);'
  );
  if (nonLiteral !== original) {
    const { mounts, inconclusive } = analyzeMounts(parse(SERVER_FILE, nonLiteral));
    const failed = evaluate(mounts).failures;
    checks.push({
      name: 'non-literal deps yields INCONCLUSIVE rather than pass',
      ok: inconclusive.some((line) => line.includes('not an object literal')),
    });
  } else {
    checks.push({
      name: 'non-literal deps yields INCONCLUSIVE rather than pass',
      ok: false,
      detail: 'mutation did not apply',
    });
  }

  const control = analyzeMounts(parse(SERVER_FILE, original));
  checks.push({
    name: 'unmutated source yields no omission failure',
    ok: evaluate(control.mounts).failures.length === 0,
  });

  for (const check of checks) {
    console.log(
      `  self-test ${check.ok ? 'PASS' : 'FAIL'} — ${check.name}${check.detail ? ` (${check.detail})` : ''}`
    );
    if (check.ok) caught++;
  }
  console.log(`SUMMARY self-test passed=${caught} failed=${checks.length - caught}`);
  return caught === checks.length ? 0 : 1;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) return selfTest();

  const sourceText = readFileSync(resolve(REPO_ROOT, SERVER_FILE), 'utf8');
  const { mounts, inconclusive, skipped } = analyzeMounts(parse(SERVER_FILE, sourceText));

  if (mounts.length === 0) {
    console.log(
      'INCONCLUSIVE: no /api/permitwise/ mounts with an inspectable deps literal were found.'
    );
    console.log('This gate is only meaningful while those routes exist — it is not a pass.');
    return 2;
  }

  const { failures, notes } = evaluate(mounts);
  for (const mount of mounts) {
    console.log(
      `MOUNT ${mount.route} -> ${mount.handler} deps=[${mount.passed.sort().join(',')}] declares=[${mount.declared.sort().join(',')}]${mount.via ? ` (via ${mount.via})` : ''}`
    );
  }
  for (const note of notes) console.log(`  NOTE ${note}`);
  for (const line of skipped) console.log(`  SKIP ${line}`);
  for (const line of inconclusive) console.log(`  INCONCLUSIVE ${line}`);
  for (const failure of failures) console.log(`  FAIL ${failure}`);

  console.log(
    `SUMMARY mounts=${mounts.length} failures=${failures.length} inconclusive=${inconclusive.length} skipped=${skipped.length} notes=${notes.length}`
  );
  if (failures.length > 0) return 1;
  if (inconclusive.length > 0) return 2;
  console.log('PASS — every permitwise mount passes the dependencies its handler declares.');
  return 0;
}

process.exit(main());
