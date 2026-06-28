# apicheck — build spec

A static analyzer that catches **hallucinated API calls** in AI-generated code before they run. It resolves every imported symbol and method call against the **real, installed package versions** in the project, and flags any that don't exist.

This document is the build brief. Hand it to Claude Code and work through it phase by phase. It is intentionally opinionated about architecture so the agent doesn't drift.

---

## The problem this solves

AI agents routinely emit code that calls APIs that don't exist: methods invented wholesale (`_.groupByKey`), real methods under the wrong name (`useSyncStore` instead of `useSyncExternalStore`), or APIs from a different major version than the one installed. A human can't eyeball this reliably across dozens of dependencies. apicheck verifies each call against ground truth — the actual symbols exported by the packages in `node_modules` / the installed Python environment.

## v1 scope (do NOT exceed this)

**Detection target for v1: missing exports and methods only.** The pure-hallucination case. A call is either resolvable against the installed package or it is not.

Explicitly OUT of scope for v1 (these are v2, built on the same resolver):
- Wrong-version detection (API exists in another version)
- Deprecation warnings
- Type-level argument checking (wrong arg count/types)

Why this scope: it's binary, verifiable, and near-zero false positives. False positives kill linter adoption faster than anything. Earn trust first, then expand.

## Design principles

1. **Zero false positives is the prime directive.** When the resolver is *unsure* whether a symbol exists (dynamic re-exports, namespace gymnastics, missing types), it must report `unknown`, never `missing`. Only flag a call when you can prove the symbol is absent.
2. **Ground truth comes from installed packages**, never from a hardcoded list or the model's memory. Read `node_modules` and the Python environment.
3. **Shared pipeline, pluggable resolvers.** Same stages for every language; only resolution is language-specific.
4. **Three surfaces, one core.** CLI, pre-commit hook, and GitHub Action all call the same engine.

---

## Architecture

```
                  ┌─────────────┐
   source files → │   parser    │  (language-specific: extract calls + imports)
                  └──────┬──────┘
                         ▼
                  ┌─────────────┐
                  │  resolver   │  (language-specific: does this symbol exist
                  └──────┬──────┘   in the installed package version?)
                         ▼
                  ┌─────────────┐
                  │  reporter   │  (shared: verified / missing / unknown + JSON/pretty)
                  └─────────────┘
```

### Shared report schema (language-agnostic — freeze this early)

Every resolver emits a list of `Finding` objects in this exact shape so the CLI/Action/hook are language-blind:

```jsonc
{
  "file": "src/agent-output.ts",
  "line": 12,
  "col": 9,
  "symbol": "useSyncStore",          // the called/imported name
  "source": "react",                 // the package it was attributed to
  "resolvedVersion": "18.3.1",       // version actually installed
  "status": "missing",               // "verified" | "missing" | "unknown"
  "reason": "Not an export of react@18.3.1",
  "suggestion": "useSyncExternalStore", // nearest real symbol, or null
  "confidence": "high"               // "high" | "low" — gates exit code
}
```

Exit code policy: nonzero **only** for `status: "missing"` with `confidence: "high"`. Everything else is informational. This is what keeps it CI-safe.

---

## Ecosystem 1 — TypeScript / JavaScript (build this first)

This is the higher-leverage ecosystem and the harder resolver, so it sets the architecture.

### Parsing
Use the TypeScript compiler API (`typescript` package) to get a real AST — not regex. Walk for:
- `ImportDeclaration` — record each imported name and its module specifier.
- `PropertyAccessExpression` on a known imported namespace (e.g. `_.chunk`, `stripe.charges.create`).
- `CallExpression` whose callee traces back to an import.

### Resolution (the core trick)
For a symbol `S` imported from package `P`:

1. Locate `P` in `node_modules`, read its `package.json`, capture the installed `version`.
2. Find the type surface, in priority order:
   a. Bundled types: `package.json` `"types"`/`"typings"` field → a `.d.ts`.
   b. `@types/P` in `node_modules/@types/`.
   c. If neither exists → resolution is **`unknown`** (never `missing`). No types = can't prove absence.
3. Load the `.d.ts` via the TS compiler, get the module's exported symbol table (`checker.getExportsOfModule`).
4. For a plain import: is `S` in the export table? Yes → `verified`. No → `missing`.
5. For a member expression `ns.a.b`: walk the type of `ns`, then look up property `a`, then `b`, using `checker.getTypeAtLocation` / `getPropertyOfType`. Missing at any hop → `missing` at that hop.

### Suggestion engine
When `missing`, compute nearest real symbol by Levenshtein distance over the actual export table (threshold ~2–3 edits, or ≤30% of length). `useSyncStore` → `useSyncExternalStore`. If nothing is close, `suggestion: null`.

### ⚠️ THE #1 RESOLVER BUG — read this before writing the resolver

During scaffolding this was found the hard way against real lodash: **`checker.getExportsOfModule(moduleSymbol)` does NOT return the API surface for CommonJS `export =` packages.** A huge fraction of npm ships this way (lodash, express, many `@types/*`). For lodash it returns a single `export=` symbol, so a naive resolver thinks *every* lodash function is missing → catastrophic false positives, which destroys the tool's entire value proposition.

The fix: detect the `export =` form and resolve the **type** it points to, then enumerate `checker.getPropertiesOfType(exportedType)` for the real members. Concretely, the resolver must handle three module shapes:
1. ES modules (`export const`, `export function`) → `getExportsOfModule` works directly.
2. `export =` (CommonJS) → get the export-assignment symbol, take `getTypeOfSymbolAtLocation`, then `getPropertiesOfType` / `getSignaturesOfType` for callables.
3. UMD globals → fall back to `unknown` if neither resolves cleanly.

**Test the resolver against lodash specifically as a gate.** A valid lodash file must produce ZERO missing findings before the resolver is considered correct. This is the false-positive guard fixture.

### Critical edge cases (these protect the zero-FP guarantee)
- Re-exports / barrel files: follow `export *` and `export { x } from` chains.
- CommonJS packages with no types → `unknown`.
- Namespace imports (`import * as x`) vs default vs named — handle all three.
- Dynamic `require()` → out of scope, skip silently.
- Local/relative imports (`./utils`) → skip; only check third-party packages.
- Type-only imports — still verify (a hallucinated type is still a bug).

---

## Ecosystem 2 — Python

### Parsing
Use the stdlib `ast` module. Walk for `Import`, `ImportFrom`, `Attribute`, and `Call` nodes; map attribute chains back to imported modules.

### Resolution
Resolve against the **installed environment**, not source files:
1. `importlib.util.find_spec(pkg)` to confirm the package is installed and get its location.
2. Prefer static inspection over importing arbitrary code where possible, but a controlled `importlib.import_module` in a subprocess is acceptable for v1 (document the trust boundary — only run in envs the user already trusts).
3. For symbol `S` in module `M`: check `hasattr(module, S)` / inspect `module.__all__` and `dir(module)`.
4. For `a.b.c`: resolve `a`, then `getattr` chain; missing attr → `missing` at that hop.
5. No spec found for the top-level package → `unknown` (package not installed, can't prove anything).

### Python-specific edge cases
- `__getattr__`-based lazy modules (common in large libs) → if a module defines module-level `__getattr__`, downgrade misses to `unknown` (it may resolve dynamically).
- C-extension modules where `dir()` is incomplete → `unknown` on miss.
- Standard library → resolve normally; it's just an installed package.
- Relative imports → skip.

---

## Three surfaces

1. **CLI** — `apicheck [files/globs]`. Flags: `--json`, `--quiet`, `--fail-on=missing|none`. Auto-detects language per file by extension. Pretty output groups by file, shows the offending line with the symbol underlined, the reason, and the suggestion.
2. **pre-commit hook** — ship a `.pre-commit-hooks.yaml` so users add it to `.pre-commit-config.yaml`. Runs only on staged `.ts/.tsx/.js/.jsx/.py` files.
3. **GitHub Action** — `action.yml` (composite). Runs apicheck on the diff, and posts findings as PR review comments / annotations via `::error file=...,line=...::`. Nonzero exit fails the check.

---

## Build phases (suggested order for Claude Code)

- **Phase 0** — Repo scaffold, the frozen `Finding` schema, and the reporter (pretty + JSON). Write the reporter first so every later phase has a target output.
- **Phase 1** — TS parser: extract imports + call/member expressions with line/col. Unit-test on fixtures.
- **Phase 2** — TS resolver: node_modules lookup + .d.ts export tables + member-walk. This is the heart; spend the most test effort here.
- **Phase 3** — Suggestion engine (Levenshtein over real exports).
- **Phase 4** — CLI wiring + exit codes.
- **Phase 5** — Python parser + resolver (mirror the TS structure).
- **Phase 6** — pre-commit hook + GitHub Action.
- **Phase 7** — README, contributing guide, and a `examples/` folder with deliberately-broken AI snippets as a live demo.

## Test strategy (write fixtures alongside each phase)

Build a fixtures dir with real installed packages (`react`, `lodash`, `stripe`; `requests`, `numpy`) and paired files: one all-valid, one with known hallucinations. The valid file must produce **zero** findings — that test is the false-positive guard and should be treated as sacred. Each hallucinated symbol gets an expected-output snapshot.

## License & positioning
MIT. README should lead with the irony/clarity hook ("AI writes code that calls APIs that don't exist — apicheck catches it before you do"), a 10-second asciinema-style example, and the zero-false-positives promise. That promise is the differentiator; protect it in every PR.
