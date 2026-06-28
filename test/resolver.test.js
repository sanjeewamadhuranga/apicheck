import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeFile } from "../src/resolvers/typescript/index.js";
import { summarize } from "../src/core/reporter.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, "fixtures", "ts", name);

function byStatus(findings, status) {
  return findings.filter((f) => f.status === status);
}
function find(findings, symbol) {
  return findings.find((f) => f.symbol === symbol);
}

// ─── THE SACRED GUARD: zero false positives on valid CommonJS `export =` ──────

test("valid-lodash produces ZERO missing findings (export= guard)", () => {
  const findings = analyzeFile(fixture("valid-lodash.ts"));
  const missing = byStatus(findings, "missing");
  assert.equal(
    missing.length,
    0,
    `false positive(s): ${missing.map((f) => f.symbol).join(", ")}`
  );
  // and we actually verified real members (not just punted to unknown)
  assert.ok(byStatus(findings, "verified").length > 0, "expected verified exports");
});

test("valid-react produces ZERO missing findings (export= guard)", () => {
  const findings = analyzeFile(fixture("valid-react.ts"));
  const missing = byStatus(findings, "missing");
  assert.equal(
    missing.length,
    0,
    `false positive(s): ${missing.map((f) => f.symbol).join(", ")}`
  );
  assert.ok(byStatus(findings, "verified").length > 0, "expected verified exports");
});

// ─── True positives: hallucinations are flagged, with good suggestions ────────

test("hallucinated.ts flags the three canonical patterns", () => {
  const findings = analyzeFile(fixture("hallucinated.ts"));

  const useSyncStore = find(findings, "useSyncStore");
  assert.equal(useSyncStore?.status, "missing");
  assert.equal(useSyncStore?.confidence, "high");
  assert.equal(useSyncStore?.suggestion, "useSyncExternalStore", "partial-name suggestion");

  const deepClone = find(findings, "deepClone");
  assert.equal(deepClone?.status, "missing");
  assert.equal(deepClone?.suggestion, "cloneDeep", "reordered-token suggestion");

  const groupByKey = find(findings, "groupByKey");
  assert.equal(groupByKey?.status, "missing");

  // the one real symbol in the file is not flagged
  assert.equal(find(findings, "useState")?.status, "verified");
});

// ─── Exit-code contract: missing+high is the only failing combination ─────────

test("summary counts missing findings for the failing gate", () => {
  const findings = analyzeFile(fixture("hallucinated.ts"));
  const s = summarize(findings);
  assert.ok(s.missing >= 3, `expected >=3 missing, got ${s.missing}`);
  assert.ok(s.failing >= 3, `expected >=3 failing (high+missing), got ${s.failing}`);
});
