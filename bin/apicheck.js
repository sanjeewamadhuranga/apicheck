#!/usr/bin/env node
/**
 * apicheck CLI.
 *
 * Usage:
 *   apicheck [files/globs...]
 *   apicheck --json  (pass a quoted glob or a directory)
 *   apicheck --fail-on=none      (report but never exit nonzero)
 *
 * Exit code is nonzero ONLY for provable `missing` findings (high confidence).
 * That is the CI-safe contract: unknowns never break a build.
 */

import fs from "node:fs";
import path from "node:path";
import { analyzeFile } from "../src/resolvers/typescript/index.js";
import { renderPretty, renderJson, renderGithubAnnotations, summarize } from "../src/core/reporter.js";
import { isFailing } from "../src/core/finding.js";

// NOTE: Python files dispatch to the Python resolver (Phase 5). For now, .py
// files are routed to a stub that returns []. Claude Code: wire src/resolvers/python.

const args = process.argv.slice(2);
const opts = { json: false, quiet: false, github: false, failOn: "missing", files: [] };

for (const a of args) {
  if (a === "--json") opts.json = true;
  else if (a === "--quiet") opts.quiet = true;
  else if (a === "--github") opts.github = true;
  else if (a.startsWith("--fail-on=")) opts.failOn = a.split("=")[1];
  else opts.files.push(a);
}

if (opts.files.length === 0) {
  console.error("usage: apicheck [--json] [--github] [--fail-on=missing|none] <files...>");
  process.exit(2);
}

const TS_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const PY_EXT = new Set([".py"]);

/** Naive file expansion. Claude Code: swap in a real glob (e.g. fast-glob/tinyglobby). */
function expand(patterns) {
  const out = [];
  for (const p of patterns) {
    try {
      const stat = fs.statSync(p);
      if (stat.isDirectory()) {
        for (const f of fs.readdirSync(p)) out.push(path.join(p, f));
      } else {
        out.push(p);
      }
    } catch {
      // ignore missing paths for now
    }
  }
  return out;
}

const allFindings = [];
for (const file of expand(opts.files)) {
  const ext = path.extname(file);
  if (TS_EXT.has(ext)) {
    allFindings.push(...analyzeFile(file));
  } else if (PY_EXT.has(ext)) {
    // TODO (Phase 5): const { analyzePythonFile } = await import("../src/resolvers/python/index.js");
    // allFindings.push(...analyzePythonFile(file));
  }
}

if (opts.json) {
  console.log(renderJson(allFindings));
} else if (opts.github) {
  const ann = renderGithubAnnotations(allFindings);
  if (ann) console.log(ann);
} else {
  console.log(renderPretty(allFindings, { quiet: opts.quiet, color: process.stdout.isTTY }));
}

const failing = allFindings.some(isFailing);
process.exit(opts.failOn === "none" ? 0 : failing ? 1 : 0);
