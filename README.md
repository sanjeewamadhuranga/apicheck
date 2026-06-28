# apicheck

**AI writes code that calls APIs that don't exist. apicheck catches it before you do.**

LLM coding agents routinely hallucinate API calls — methods that were never real (`_.groupByKey`), real methods under the wrong name (`useSyncStore` instead of `useSyncExternalStore`), or APIs from a different major version than the one you have installed. apicheck statically verifies every imported symbol and method call against the **real, installed package versions** in your project, and flags the ones that don't exist.

Works for TypeScript/JavaScript and Python. Runs as a CLI, a pre-commit hook, or a GitHub Action.

## The promise: zero false positives

A linter that cries wolf gets uninstalled. apicheck only flags a call when it can *prove* the symbol is absent from the installed package. When it can't be sure — no type definitions, dynamic exports, a package that isn't installed — it reports `unknown`, never `missing`, and never fails your build. Only provable hallucinations break CI.

## Quickstart

```bash
npx apicheck src/**/*.ts
```

```
src/checkout.ts
  12:9  missing  useSyncStore  (react@18.3.1)
        Not an export of react@18.3.1.
        did you mean useSyncExternalStore?

42 calls · 40 verified · 1 missing · 1 unknown
```

Exit code is nonzero only when a provable hallucination is found, so it drops straight into CI.

## How it works

```
source → parse (AST) → resolve against installed packages → report
```

For TypeScript it reads the real `.d.ts` export tables from `node_modules`. For Python it inspects the installed environment. No hardcoded API lists, no model guessing — ground truth only.

## Status

v1 detects **missing exports and methods** (the pure-hallucination case). Wrong-version and deprecation detection are on the roadmap and build on the same resolver.

## Contributing

The highest-value contributions are new package-resolution edge cases and fixtures — especially packages with unusual export shapes. See `SPEC.md` for the architecture and `CONTRIBUTING.md` for the workflow. Every PR must keep the lodash false-positive fixture green.

## License

MIT
