/**
 * The frozen, language-agnostic report schema.
 * Every resolver (TS, Python, future languages) MUST emit Findings in this shape.
 * Freeze this early — the CLI, GitHub Action, and pre-commit hook all depend on it.
 */

/** @typedef {"verified" | "missing" | "unknown"} Status */
/** @typedef {"high" | "low"} Confidence */

/**
 * @typedef {Object} Finding
 * @property {string} file              Relative path to the source file.
 * @property {number} line              1-based line of the call/import.
 * @property {number} col               1-based column.
 * @property {string} symbol            The called or imported name.
 * @property {string} source            The package the symbol was attributed to.
 * @property {string|null} resolvedVersion  Installed version of `source`, or null if not found.
 * @property {Status} status            verified | missing | unknown.
 * @property {string} reason            Human-readable explanation.
 * @property {string|null} suggestion   Nearest real symbol, or null.
 * @property {Confidence} confidence    Gates the exit code. Only high+missing fails CI.
 */

export const STATUS = Object.freeze({
  VERIFIED: "verified",
  MISSING: "missing",
  UNKNOWN: "unknown",
});

export const CONFIDENCE = Object.freeze({
  HIGH: "high",
  LOW: "low",
});

/**
 * A finding fails CI only when we can *prove* the symbol is absent.
 * This is the zero-false-positive contract. Do not loosen it.
 * @param {Finding} f
 * @returns {boolean}
 */
export function isFailing(f) {
  return f.status === STATUS.MISSING && f.confidence === CONFIDENCE.HIGH;
}

/**
 * Helper to construct a finding with sane defaults.
 * @param {Partial<Finding> & {file:string,line:number,symbol:string,source:string}} p
 * @returns {Finding}
 */
export function makeFinding(p) {
  return {
    file: p.file,
    line: p.line,
    col: p.col ?? 1,
    symbol: p.symbol,
    source: p.source,
    resolvedVersion: p.resolvedVersion ?? null,
    status: p.status ?? STATUS.UNKNOWN,
    reason: p.reason ?? "",
    suggestion: p.suggestion ?? null,
    confidence: p.confidence ?? CONFIDENCE.LOW,
  };
}
