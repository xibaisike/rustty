#!/usr/bin/env node
/**
 * Derives the declared MainThread method table from the pinned runtime's
 * extension-host bundles: for every MainThread proxy identifier, the $methods
 * the bundles call on it, and whether a call site uses the result (the method
 * returns a value) or discards it (the method is void).
 *
 * Usage:
 *   node scripts/extract-main-thread-methods.mjs [--write] <bundle>...
 *
 * With --write the table is written to src/services/main-thread-methods.ts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const OUTPUT = fileURLToPath(
  new URL("../src/services/main-thread-methods.ts", import.meta.url),
);

const serviceOf = (node) => {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    callee.name.text !== "getProxy"
  ) {
    return undefined;
  }
  const argument = node.arguments[0];
  if (!argument || !ts.isPropertyAccessExpression(argument)) return undefined;
  return argument.name.text;
};

/** MainContext keys are not always the identifier they create. */
function collectIdentifierNames(source) {
  const names = new Map();
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      (node.name.text === "MainContext" ||
        node.name.text === "ExtHostContext") &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const property of node.initializer.properties) {
        if (
          !ts.isPropertyAssignment(property) ||
          !ts.isIdentifier(property.name) ||
          !ts.isCallExpression(property.initializer) ||
          !ts.isStringLiteral(property.initializer.arguments[0])
        ) {
          continue;
        }
        names.set(property.name.text, property.initializer.arguments[0].text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/** Every name a class node can be constructed under, aliases included. */
function collectClassNodes(source) {
  const nodes = new Map();
  const aliases = [];
  const visit = (node) => {
    if (ts.isClassDeclaration(node) && node.name) {
      nodes.set(node.name.text, node);
    }
    if (ts.isClassExpression(node)) {
      const parent = node.parent;
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        nodes.set(parent.name.text, node);
      } else if (
        ts.isBinaryExpression(parent) &&
        ts.isIdentifier(parent.left)
      ) {
        nodes.set(parent.left.text, node);
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isIdentifier(node.initializer)
    ) {
      aliases.push([node.name.text, node.initializer.text]);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      ts.isIdentifier(node.right)
    ) {
      aliases.push([node.left.text, node.right.text]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (let pass = 0; pass < 4; pass += 1) {
    for (const [alias, target] of aliases) {
      const resolved = nodes.get(target);
      if (resolved && !nodes.has(alias)) nodes.set(alias, resolved);
    }
  }
  return nodes;
}

/** The name of the class a class node extends, if it extends a named one. */
function heritageOf(node) {
  for (const clause of node.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    const type = clause.types[0];
    if (
      type &&
      ts.isExpressionWithTypeArguments(type) &&
      ts.isIdentifier(type.expression)
    ) {
      return type.expression.text;
    }
  }
  return undefined;
}

const constructorOf = (node) =>
  node.members.find(
    (member) => ts.isConstructorDeclaration(member) && member.body,
  );

/** The class whose constructor a `new` expression's arguments reach first. */
function constructorOwner(node, classNodes) {
  const seen = new Set();
  for (let current = node; current && !seen.has(current); ) {
    seen.add(current);
    if (constructorOf(current)) return current;
    const base = heritageOf(current);
    current = base ? classNodes.get(base) : undefined;
  }
  return node;
}

/**
 * Whether a call site throws the result away: a statement, or a statement
 * that awaits the call. Anything else — including a callback whose result its
 * caller may await — counts as using the result.
 */
const discardsResult = (call) => {
  const parent = call.parent;
  if (ts.isExpressionStatement(parent)) return true;
  if (ts.isAwaitExpression(parent)) {
    return ts.isExpressionStatement(parent.parent);
  }
  return false;
};

/**
 * One pass over a bundle. `constructed` maps a class node to the services its
 * constructor parameters receive, and grows as proxies passed along from one
 * class to the next are resolved; repeating the pass reaches a fixpoint.
 */
function scan(source, constructed, classNodes, identifierNames) {
  const results = new Map();
  const record = (service, method, bare) => {
    const name = identifierNames.get(service) ?? service;
    let methods = results.get(name);
    if (!methods) results.set(name, (methods = new Map()));
    const entry = methods.get(method) ?? { uses: 0, bare: 0 };
    entry.uses += 1;
    if (bare) entry.bare += 1;
    methods.set(method, entry);
  };

  const resolve = (node, locals, classProps) => {
    const direct = serviceOf(node);
    if (direct) return direct;
    if (ts.isIdentifier(node)) return locals.get(node.text);
    if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      return classProps.get(node.name.text);
    }
    // `const that = this` keeps a class's proxies reachable under a new name.
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      locals.get(node.expression.text) === "this"
    ) {
      return classProps.get(node.name.text);
    }
    return undefined;
  };

  /**
   * A class's `this.<prop>` proxies, base classes first: a subclass reaches
   * the proxies its base's constructor assigned, and the services a `super(…)`
   * call hands that constructor are what the base's parameters receive.
   */
  const collectProps = (node, locals, props, seen) => {
    if (seen.has(node)) return locals;
    seen.add(node);
    const scoped = new Map(locals);
    const ctor = constructorOf(node);
    const parameters = constructed.get(node);
    if (ctor && ts.isConstructorDeclaration(ctor)) {
      ctor.parameters.forEach((parameter, index) => {
        const service = parameters?.get(index);
        if (service && ts.isIdentifier(parameter.name)) {
          scoped.set(parameter.name.text, service);
        }
      });
    }

    const baseName = heritageOf(node);
    const baseNode = baseName ? classNodes.get(baseName) : undefined;
    if (baseNode) {
      if (ctor) {
        const visitSuper = (inner) => {
          if (
            ts.isCallExpression(inner) &&
            inner.expression.kind === ts.SyntaxKind.SuperKeyword
          ) {
            inner.arguments?.forEach((argument, index) => {
              const service = resolve(argument, scoped, props);
              if (!service) return;
              let inherited = constructed.get(baseNode);
              if (!inherited)
                constructed.set(baseNode, (inherited = new Map()));
              inherited.set(index, service);
            });
          }
          ts.forEachChild(inner, visitSuper);
        };
        visitSuper(ctor);
      }
      collectProps(baseNode, locals, props, seen);
    }

    const visitMembers = (member) => {
      if (
        ts.isBinaryExpression(member) &&
        member.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(member.left) &&
        member.left.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        const service = resolve(member.right, scoped, props);
        if (service) props.set(member.left.name.text, service);
      }
      ts.forEachChild(member, visitMembers);
    };
    visitMembers(node);
    return scoped;
  };

  const walk = (node, locals, classProps) => {
    let nextLocals = locals;
    let nextClassProps = classProps;

    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const target = classNodes.get(node.expression.text);
      const owner = target ? constructorOwner(target, classNodes) : undefined;
      node.arguments?.forEach((argument, index) => {
        const service = resolve(argument, nextLocals, nextClassProps);
        if (!target || !service) return;
        for (const receiver of owner && owner !== target
          ? [target, owner]
          : [target]) {
          let parameters = constructed.get(receiver);
          if (!parameters) constructed.set(receiver, (parameters = new Map()));
          parameters.set(index, service);
        }
      });
    }

    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const props = new Map(classProps);
      nextLocals = collectProps(node, locals, props, new Set());
      nextClassProps = props;
    }

    if (ts.isFunctionLike(node)) {
      const scoped = new Map(locals);
      const collect = (inner) => {
        if (ts.isVariableDeclaration(inner) && inner.initializer) {
          if (
            ts.isIdentifier(inner.name) &&
            inner.initializer.kind === ts.SyntaxKind.ThisKeyword
          ) {
            scoped.set(inner.name.text, "this");
          } else if (ts.isIdentifier(inner.name)) {
            const service = resolve(inner.initializer, scoped, nextClassProps);
            if (service) scoped.set(inner.name.text, service);
          } else if (
            ts.isObjectBindingPattern(inner.name) &&
            inner.initializer.kind === ts.SyntaxKind.ThisKeyword
          ) {
            for (const element of inner.name.elements) {
              if (!ts.isIdentifier(element.name)) continue;
              const service = nextClassProps.get(element.name.text);
              if (service) scoped.set(element.name.text, service);
            }
          }
        }
        if (
          ts.isBinaryExpression(inner) &&
          inner.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isIdentifier(inner.left)
        ) {
          const service = resolve(inner.right, scoped, nextClassProps);
          if (service) scoped.set(inner.left.text, service);
        }
        ts.forEachChild(inner, collect);
      };
      collect(node);
      nextLocals = scoped;
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text.startsWith("$")
      ) {
        const service = resolve(callee.expression, nextLocals, nextClassProps);
        if (service?.startsWith("MainThread")) {
          record(service, callee.name.text, discardsResult(node));
        }
      }
    }

    ts.forEachChild(node, (child) => walk(child, nextLocals, nextClassProps));
  };
  walk(source, new Map(), new Map());
  return results;
}

function extract(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  const classNodes = collectClassNodes(source);
  const identifierNames = collectIdentifierNames(source);
  let constructed = new Map();
  let results = new Map();
  for (let pass = 0; pass < 6; pass += 1) {
    const next = new Map(constructed);
    results = scan(source, next, classNodes, identifierNames);
    const grown = [...next].some(
      ([node, parameters]) =>
        (constructed.get(node)?.size ?? 0) < parameters.size,
    );
    constructed = next;
    if (!grown) break;
  }
  return results;
}

function merge(target, results) {
  for (const [service, methods] of results) {
    let merged = target.get(service);
    if (!merged) target.set(service, (merged = new Map()));
    for (const [method, entry] of methods) {
      const current = merged.get(method) ?? { uses: 0, bare: 0 };
      current.uses += entry.uses;
      current.bare += entry.bare;
      merged.set(method, current);
    }
  }
}

const args = process.argv.slice(2);
const write = args.includes("--write");
const bundles = args.filter((argument) => argument !== "--write");
if (bundles.length === 0) {
  console.error("usage: extract-main-thread-methods.mjs [--write] <bundle>...");
  process.exit(1);
}

const table = new Map();
for (const bundle of bundles) merge(table, extract(bundle));

const lines = [
  "// Generated by scripts/extract-main-thread-methods.mjs from the pinned",
  "// runtime's extension-host bundles. A method is declared value-returning",
  "// when any call site in those bundles uses its result.",
  "export const MAIN_THREAD_METHODS: Readonly<",
  '  Record<string, Readonly<Record<string, "value" | "void">>>',
  "> = {",
];
for (const [service, methods] of [...table].sort()) {
  lines.push(`  ${service}: {`);
  for (const [method, entry] of [...methods].sort()) {
    const kind = entry.bare === entry.uses ? "void" : "value";
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(method)
      ? method
      : JSON.stringify(method);
    lines.push(`    ${key}: "${kind}",`);
  }
  lines.push("  },");
}
lines.push("};", "");

const output = lines.join("\n");
if (write) {
  writeFileSync(OUTPUT, output);
  console.log(`wrote ${OUTPUT} (${table.size} services)`);
} else {
  process.stdout.write(output);
}
