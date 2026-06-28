# apicheck

**Catches hallucinated API calls in AI-generated code by validating them against real, installed package versions.**

## Status: In Development

🚀 **What works now:** Core TypeScript resolver (CommonJS + ES modules), CLI, suggestion engine. Verified against lodash and React.

🚧 **Coming this week:** Deeper member chains (`stripe.charges.create`), Python resolver, pre-commit hook, GitHub Action.

## Quick test

```bash
npm install @yourname/apicheck
npx apicheck examples/hallucinated.ts
```

Output catches `useSyncStore` (suggests `useSyncExternalStore`), `deepClone` (suggests `cloneDeep`), and pure inventions.

## Why this exists

LLM coding agents routinely emit code that calls APIs that don't exist. apicheck verifies every call against ground truth — the actual symbols exported by the packages in your `node_modules`. Zero false positives. Runs in CI.

## Architecture

See `SPEC.md` for the full build brief.

## Contributing

Early-stage feedback welcome. The highest-value contributions are edge cases in package resolution and fixture tests for unusual export shapes.

## License

MIT
