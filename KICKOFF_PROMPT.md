# Kickoff prompt for Claude Code

Paste this into Claude Code once you've put this folder's contents into a fresh git repo.

---

I'm building an open-source tool called **apicheck** — a static analyzer that catches hallucinated API calls in AI-generated code by resolving every symbol against the real installed package versions. Read `SPEC.md` in full first; it's the authoritative build brief. The `starter/` folder has working, tested scaffold code (the Finding schema, reporter, suggestion engine, and a partial TS resolver) — move it into the real project layout and build on it, don't start from scratch.

Critical constraints, in priority order:

1. **Zero false positives is the prime directive.** Read the "#1 RESOLVER BUG" section in SPEC.md — the `export =` / CommonJS case is already diagnosed and WILL produce catastrophic false positives if you implement `exportNames` naively. Handle it first. Gate: a valid `lodash` import file must produce zero `missing` findings.

2. **v1 scope is missing-exports-only.** Do not build wrong-version or deprecation detection yet. They're v2 and reuse the same resolver.

3. **Work in phases** (SPEC.md lists them). After each phase, write fixture tests and run them. The valid-imports fixture (zero findings) is sacred — treat any false positive as a release blocker.

Start by: confirming the repo layout, moving the starter code into place, adding `"type": "module"` to package.json, then implementing Phase 0 (reporter is already done — wire it up) and the `export =` fix in the TS resolver. Show me the lodash fixture passing before moving on.

The suggestion engine in `starter/resolvers/typescript/suggest.js` is already tuned and tested against the three canonical hallucination patterns (partial-name, reordered-token, typo) — don't regress it; add fixtures if you touch it.
