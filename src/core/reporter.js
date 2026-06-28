/**
 * Shared reporter. Consumes Findings (see finding.js) and renders them.
 * Language-blind by design — both the TS and Python resolvers feed this.
 */

import { STATUS, isFailing } from "./finding.js";

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  bold: "\x1b[1m",
};

function c(color, s, useColor) {
  return useColor ? `${COLORS[color]}${s}${COLORS.reset}` : s;
}

/**
 * @param {import("./finding.js").Finding[]} findings
 * @returns {{total:number, verified:number, missing:number, unknown:number, failing:number}}
 */
export function summarize(findings) {
  const s = { total: findings.length, verified: 0, missing: 0, unknown: 0, failing: 0 };
  for (const f of findings) {
    if (f.status === STATUS.VERIFIED) s.verified++;
    else if (f.status === STATUS.MISSING) s.missing++;
    else s.unknown++;
    if (isFailing(f)) s.failing++;
  }
  return s;
}

/**
 * Pretty, grouped-by-file output for humans.
 * @param {import("./finding.js").Finding[]} findings
 * @param {{color?:boolean, quiet?:boolean}} [opts]
 * @returns {string}
 */
export function renderPretty(findings, opts = {}) {
  const useColor = opts.color ?? true;
  const out = [];
  const flagged = opts.quiet
    ? findings.filter((f) => f.status === STATUS.MISSING)
    : findings.filter((f) => f.status !== STATUS.VERIFIED);

  const byFile = new Map();
  for (const f of flagged) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }

  for (const [file, items] of byFile) {
    out.push(c("bold", file, useColor));
    for (const f of items) {
      const loc = c("dim", `${f.line}:${f.col}`, useColor);
      const isMissing = f.status === STATUS.MISSING;
      const tag = isMissing
        ? c("red", "missing", useColor)
        : c("yellow", "unknown", useColor);
      const sym = c(isMissing ? "red" : "yellow", f.symbol, useColor);
      out.push(`  ${loc}  ${tag}  ${sym}  ${c("dim", `(${f.source}@${f.resolvedVersion ?? "?"})`, useColor)}`);
      out.push(`        ${f.reason}`);
      if (f.suggestion) {
        out.push(`        ${c("dim", "did you mean", useColor)} ${c("green", f.suggestion, useColor)}?`);
      }
    }
    out.push("");
  }

  const s = summarize(findings);
  out.push(
    `${s.total} calls · ${c("green", `${s.verified} verified`, useColor)} · ` +
      `${c("red", `${s.missing} missing`, useColor)} · ` +
      `${c("yellow", `${s.unknown} unknown`, useColor)}`
  );
  return out.join("\n");
}

/**
 * GitHub Actions workflow-command annotations.
 * Emitting these makes findings show inline on the PR diff.
 * @param {import("./finding.js").Finding[]} findings
 * @returns {string}
 */
export function renderGithubAnnotations(findings) {
  return findings
    .filter((f) => f.status === STATUS.MISSING)
    .map(
      (f) =>
        `::error file=${f.file},line=${f.line},col=${f.col}::` +
        `${f.symbol} is not an export of ${f.source}@${f.resolvedVersion ?? "?"}. ${f.reason}` +
        (f.suggestion ? ` Did you mean ${f.suggestion}?` : "")
    )
    .join("\n");
}

/**
 * @param {import("./finding.js").Finding[]} findings
 * @returns {string}
 */
export function renderJson(findings) {
  return JSON.stringify({ findings, summary: summarize(findings) }, null, 2);
}
