/**
 * TypeScript / JavaScript resolver.
 *
 * The heart of apicheck. Given a source file, it:
 *   1. parses imports + member/call expressions via the TS compiler API,
 *   2. locates each imported package in node_modules and reads its version,
 *   3. loads the package's .d.ts export table,
 *   4. checks whether each used symbol actually exists,
 *   5. emits Findings — flagging `missing` ONLY when absence is provable.
 *
 * Prime directive: zero false positives. When unsure → `unknown`, never `missing`.
 *
 * This file is a working skeleton with the hard parts (compiler setup, export-table
 * extraction, member walk) sketched in. Claude Code should flesh out the TODOs,
 * add the member-expression walk, and back it with the fixture tests in SPEC.md.
 */

import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { STATUS, CONFIDENCE, makeFinding } from "../../core/finding.js";
import { nearest } from "./suggest.js";

/**
 * Resolve a package directory inside node_modules, walking up from the file.
 * @param {string} pkg
 * @param {string} fromDir
 * @returns {{dir:string, version:string|null}|null}
 */
export function locatePackage(pkg, fromDir) {
  let dir = fromDir;
  while (true) {
    const candidate = path.join(dir, "node_modules", pkg);
    if (fs.existsSync(candidate)) {
      let version = null;
      try {
        const pj = JSON.parse(
          fs.readFileSync(path.join(candidate, "package.json"), "utf8")
        );
        version = pj.version ?? null;
      } catch {}
      return { dir: candidate, version };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Find the .d.ts entry for a package, in priority order:
 *   1. bundled "types"/"typings" in its package.json
 *   2. @types/<pkg>
 * Returns null if neither exists → caller must treat resolution as `unknown`.
 * @param {string} pkg
 * @param {string} pkgDir
 * @param {string} fromDir
 * @returns {string|null} absolute path to a .d.ts, or null
 */
export function locateTypes(pkg, pkgDir, fromDir) {
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    const typesField = pj.types || pj.typings;
    if (typesField) {
      const p = path.join(pkgDir, typesField);
      if (fs.existsSync(p)) return p;
    }
  } catch {}
  // @types fallback. Scoped packages map e.g. @foo/bar -> @types/foo__bar.
  const typesPkg = pkg.startsWith("@") ? pkg.slice(1).replace("/", "__") : pkg;
  const atTypes = locatePackage(path.join("@types", typesPkg), fromDir);
  if (atTypes) {
    const dts = path.join(atTypes.dir, "index.d.ts");
    if (fs.existsSync(dts)) return dts;
  }
  return null;
}

/**
 * Build a TS program for a single .d.ts and return the type checker + the
 * module symbol so callers can read its exports.
 * @param {string} dtsPath
 * @returns {{checker:ts.TypeChecker, moduleSymbol:ts.Symbol|undefined}}
 */
export function loadModuleSymbol(dtsPath) {
  const program = ts.createProgram([dtsPath], {
    noEmit: true,
    skipLibCheck: true,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowJs: true,
  });
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(dtsPath);
  const moduleSymbol = sf ? checker.getSymbolAtLocation(sf) : undefined;
  return { checker, moduleSymbol };
}

/** Follow an alias symbol to its target (e.g. the `_` behind `export = _`). */
function resolveAlias(checker, sym) {
  if (sym.flags & ts.SymbolFlags.Alias) {
    try {
      return checker.getAliasedSymbol(sym);
    } catch {
      /* not resolvable as alias */
    }
  }
  return sym;
}

/**
 * Resolve the type a symbol denotes and add every property name of that type
 * to `names`. Used for the CommonJS `export =` surface: the assignment points
 * at a value (e.g. `const _: LoDashStatic`) whose *type* carries the real API.
 * @param {ts.TypeChecker} checker
 * @param {ts.Symbol} sym
 * @param {Set<string>} names
 */
function addTypeMembers(checker, sym, names) {
  const resolved = resolveAlias(checker, sym);
  const decl = (resolved.declarations && resolved.declarations[0]) || (sym.declarations && sym.declarations[0]);

  let type;
  if (decl) {
    try {
      type = checker.getTypeOfSymbolAtLocation(resolved, decl);
    } catch {
      /* fall through */
    }
  }
  // Interface/namespace symbols carry a declared type rather than a value type.
  if (!type) {
    try {
      type = checker.getDeclaredTypeOfSymbol(resolved);
    } catch {
      /* give up on this symbol */
    }
  }
  if (type) {
    for (const p of checker.getPropertiesOfType(type)) names.add(p.getName());
  }
}

/**
 * The set of exported names for a module — the ground-truth API surface.
 *
 * Handles all three module shapes the SPEC calls out:
 *   1. ES modules (`export const`/`function`, re-exports) → getExportsOfModule.
 *   2. CommonJS `export =` (lodash, express, much of npm, @types/react) →
 *      resolve the export-assignment symbol's *type* and enumerate its
 *      properties. getExportsOfModule alone returns only the namespace types
 *      (e.g. LoDashStatic) and NOT the callable members (chunk, map, ...),
 *      which is the catastrophic-false-positive trap from the SPEC.
 *   3. UMD globals / anything unresolvable → if we cannot build a non-empty
 *      surface, return null so the caller reports `unknown`, never `missing`.
 *
 * Gate: a valid lodash import must yield ZERO missing findings.
 *
 * @param {ts.TypeChecker} checker
 * @param {ts.Symbol} moduleSymbol
 * @returns {Set<string>|null} the export surface, or null if it can't be proven
 */
export function exportNames(checker, moduleSymbol) {
  const names = new Set();

  // 1. ES module / namespace exports. Follows `export *` and re-export chains.
  let moduleExports = [];
  try {
    moduleExports = checker.getExportsOfModule(moduleSymbol);
  } catch {
    /* non-module symbol */
  }
  for (const s of moduleExports) {
    const n = s.getName();
    if (n === "export=" || n === ts.InternalSymbolName.ExportEquals) continue;
    names.add(n);
  }

  // 2. CommonJS `export =`. The assignment symbol lives in the module's
  //    exports table (and is sometimes also returned by getExportsOfModule).
  const exportEquals =
    moduleSymbol.exports?.get(ts.InternalSymbolName.ExportEquals) ||
    moduleExports.find((s) => s.getName() === "export=");
  if (exportEquals) {
    addTypeMembers(checker, exportEquals, names);
    // A namespace can be merged onto the export-equals value (the lodash `_`
    // namespace). Pick up its own exported members too.
    const resolved = resolveAlias(checker, exportEquals);
    resolved.exports?.forEach((_v, key) => {
      const k = String(key);
      if (k !== "export=" && !k.startsWith("__")) names.add(k);
    });
  }

  // Couldn't prove any surface → unknown, never missing. Protects the
  // zero-false-positive contract for opaque/UMD/typeless modules.
  if (names.size === 0) return null;
  return names;
}

/**
 * Parse a source file and collect imports + the symbols actually used.
 * Returns enough to drive resolution. Member-expression walking
 * (ns.a.b) is stubbed — Claude Code: extend `uses` with member chains.
 * @param {string} filePath
 * @returns {{imports: Map<string,{names:string[], namespace:string|null, default:string|null, line:number, col:number}>, uses: Array<{symbol:string, source:string, line:number, col:number}>}}
 */
export function parseFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);

  /** @type {Map<string, any>} */
  const imports = new Map();
  const uses = [];
  // Map local name -> source package, so we can attribute uses.
  const localToSource = new Map();
  // Locals that ARE the module object (namespace/default import). Only these
  // are safe to flat-check member access against the export surface: `ns.member`
  // resolves to a top-level export. Named-import locals are NOT included — a
  // named binding's members (`z.string` from `import { z }`) walk into a value's
  // type, not the module surface, so flat-checking them would be a false positive.
  const memberRoots = new Map();

  /** @param {ts.Node} node */
  function visit(node) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const source = node.moduleSpecifier.text;
      // skip relative/local imports — only third-party packages are checked
      if (!source.startsWith(".") && !source.startsWith("/")) {
        const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        const entry = { names: [], namespace: null, default: null, line: line + 1, col: character + 1 };
        const clause = node.importClause;
        if (clause) {
          if (clause.name) {
            entry.default = clause.name.text;
            localToSource.set(clause.name.text, source);
            memberRoots.set(clause.name.text, source);
          }
          const nb = clause.namedBindings;
          if (nb && ts.isNamespaceImport(nb)) {
            entry.namespace = nb.name.text;
            localToSource.set(nb.name.text, source);
            memberRoots.set(nb.name.text, source);
          } else if (nb && ts.isNamedImports(nb)) {
            for (const el of nb.elements) {
              const imported = (el.propertyName ?? el.name).text;
              entry.names.push(imported);
              localToSource.set(el.name.text, source);
              // a named import IS a use of that symbol — record it
              const pos = sf.getLineAndCharacterOfPosition(el.getStart(sf));
              uses.push({ symbol: imported, source, line: pos.line + 1, col: pos.character + 1 });
            }
          }
        }
        imports.set(source, entry);
      }
    }
    // Member access on an imported namespace/default binding — e.g. `_.chunk`,
    // `stripe.charges`. We check the FIRST hop against the package's export
    // surface (the directly-resolvable, false-positive-safe level). Deeper hops
    // (`stripe.charges.create`) need a per-hop type walk and are deferred to a
    // later phase; treating them flatly here would risk false positives.
    else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      memberRoots.has(node.expression.text)
    ) {
      const source = memberRoots.get(node.expression.text);
      const member = node.name.text;
      const pos = sf.getLineAndCharacterOfPosition(node.name.getStart(sf));
      uses.push({ symbol: member, source, line: pos.line + 1, col: pos.character + 1 });
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return { imports, uses, localToSource };
}

/**
 * Top-level: analyze one file, return Findings.
 * @param {string} filePath
 * @returns {import("../../core/finding.js").Finding[]}
 */
export function analyzeFile(filePath) {
  const fromDir = path.dirname(path.resolve(filePath));
  const { uses } = parseFile(filePath);
  /** @type {import("../../core/finding.js").Finding[]} */
  const findings = [];

  // Cache per-package resolution so we don't reload .d.ts per symbol.
  const cache = new Map();

  for (const use of uses) {
    if (!cache.has(use.source)) {
      const loc = locatePackage(use.source, fromDir);
      if (!loc) {
        cache.set(use.source, { status: "no-package", version: null });
      } else {
        const dts = locateTypes(use.source, loc.dir, fromDir);
        if (!dts) {
          cache.set(use.source, { status: "no-types", version: loc.version });
        } else {
          const { checker, moduleSymbol } = loadModuleSymbol(dts);
          const names = moduleSymbol ? exportNames(checker, moduleSymbol) : null;
          cache.set(use.source, { status: names ? "ok" : "no-types", version: loc.version, names });
        }
      }
    }
    const r = cache.get(use.source);

    if (r.status === "no-package") {
      // Package not installed — we can't prove the symbol is missing.
      findings.push(makeFinding({
        file: filePath, line: use.line, col: use.col, symbol: use.symbol, source: use.source,
        resolvedVersion: null, status: STATUS.UNKNOWN, confidence: CONFIDENCE.LOW,
        reason: `Package ${use.source} is not installed; cannot verify.`,
      }));
    } else if (r.status === "no-types") {
      // No type surface → cannot prove absence. UNKNOWN, never MISSING.
      findings.push(makeFinding({
        file: filePath, line: use.line, col: use.col, symbol: use.symbol, source: use.source,
        resolvedVersion: r.version, status: STATUS.UNKNOWN, confidence: CONFIDENCE.LOW,
        reason: `No type definitions for ${use.source}@${r.version}; cannot verify.`,
      }));
    } else {
      const exists = r.names.has(use.symbol);
      if (exists) {
        findings.push(makeFinding({
          file: filePath, line: use.line, col: use.col, symbol: use.symbol, source: use.source,
          resolvedVersion: r.version, status: STATUS.VERIFIED, confidence: CONFIDENCE.HIGH,
          reason: `Verified export of ${use.source}@${r.version}.`,
        }));
      } else {
        findings.push(makeFinding({
          file: filePath, line: use.line, col: use.col, symbol: use.symbol, source: use.source,
          resolvedVersion: r.version, status: STATUS.MISSING, confidence: CONFIDENCE.HIGH,
          reason: `Not an export of ${use.source}@${r.version}.`,
          suggestion: nearest(use.symbol, r.names),
        }));
      }
    }
  }
  return findings;
}
