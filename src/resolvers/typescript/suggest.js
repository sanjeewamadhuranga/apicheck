/**
 * Suggestion engine. Given a missing symbol and the set of real export names,
 * return the nearest one — or null if nothing is convincingly close.
 *
 * Pure Levenshtein with a tight threshold misses the two MOST common LLM
 * hallucination patterns, so we score on three signals and take the best:
 *
 *   1. Edit distance       — typos and small mutations (useEfect -> useEffect)
 *   2. Substring containment — partial/expanded names
 *                              (useSyncStore -> useSyncExternalStore)
 *   3. Token-set overlap   — reordered words, camelCase/snake_case
 *                              (deepClone -> cloneDeep)
 *
 * Tuning note: a bad suggestion is worse than none — it erodes trust. When in
 * doubt, return null. Every change here should be backed by a fixture test.
 */

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/** Split an identifier into lowercase word tokens (camelCase + snake/kebab). */
export function tokenize(id) {
  return id
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-]/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** Jaccard overlap of two token sets, 0..1. */
function tokenOverlap(a, b) {
  const sa = new Set(tokenize(a));
  const sb = new Set(tokenize(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const union = sa.size + sb.size - inter;
  return inter / union;
}

/**
 * Similarity score in 0..1 (higher = closer). Combines the three signals,
 * taking the strongest. Normalized so thresholds are length-independent.
 * @param {string} sym
 * @param {string} cand
 * @returns {number}
 */
export function similarity(sym, cand) {
  const a = sym.toLowerCase();
  const b = cand.toLowerCase();
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const editSim = 1 - levenshtein(a, b) / maxLen;

  // Substring containment: one name fully contains the other (partial/expanded).
  let subSim = 0;
  if (a.includes(b) || b.includes(a)) {
    subSim = Math.min(a.length, b.length) / maxLen;
  }

  const tokSim = tokenOverlap(sym, cand);

  return Math.max(editSim, subSim, tokSim);
}

/**
 * Nearest real name to `symbol`, or null if none clears the bar.
 * Bar: similarity >= 0.6 AND it must beat the runner-up by a clear margin so we
 * don't confidently pick between two near-equal candidates.
 * @param {string} symbol
 * @param {Set<string>|string[]} candidates
 * @returns {string|null}
 */
export function nearest(symbol, candidates) {
  const list = Array.isArray(candidates) ? candidates : [...candidates];
  let best = null, bestScore = -1, second = -1;
  for (const cand of list) {
    const s = similarity(symbol, cand);
    if (s > bestScore) {
      second = bestScore;
      bestScore = s;
      best = cand;
    } else if (s > second) {
      second = s;
    }
  }
  const MIN = 0.6;
  const MARGIN = 0.05;
  if (bestScore >= MIN && bestScore - second >= MARGIN) return best;
  if (bestScore >= 0.85) return best;
  return null;
}
