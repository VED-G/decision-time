import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { evaluateOverDecision } from "../web/engine/sim.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const coeff = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
const timeline = buildMatchTimeline(match);

test("Tier 3 Monte Carlo simulation is strictly deterministic for a given seed", () => {
  const over5 = timeline.overSummaries.find((o) => o.over === 5);
  const r1 = evaluateOverDecision(over5, coeff, 2026);
  const r2 = evaluateOverDecision(over5, coeff, 2026);
  assert.deepEqual(r1, r2);
  assert.equal(r1.runs, 2000);
  assert.equal(r1.actualBowlerType, "spin");
  assert.equal(r1.altBowlerType, "pace");
});

test("Tier 3 returns ordered ranges, valid percentile, and avoids pass/fail verdict", () => {
  const over10 = timeline.overSummaries.find((o) => o.over === 10);
  const r = evaluateOverDecision(over10, coeff, 4242);
  assert.ok(r.altRunsMin <= r.altRunsP10);
  assert.ok(r.altRunsP10 <= r.altRunsMedian);
  assert.ok(r.altRunsMedian <= r.altRunsP90);
  assert.ok(r.altRunsP90 <= r.altRunsMax);
  assert.ok(r.actualRunsPercentile >= 0 && r.actualRunsPercentile <= 100);
  assert.match(r.summaryText, /One over is a small sample/i);
  assert.doesNotMatch(r.summaryText, /\b(good decision|bad decision|passed|failed)\b/i);
});
