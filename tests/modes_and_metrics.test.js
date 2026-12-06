import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import {
  VIEW_MODES,
  createInitialViewState,
  findActiveDecision,
  getHonestMetricSummary,
  getNextDecisionBallIndex,
  switchViewMode,
} from "../web/engine/ui_controller.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const metrics = JSON.parse(fs.readFileSync(path.join(ROOT, "metrics.json"), "utf8"));
const timeline = buildMatchTimeline(match);

test("default viewing mode is Key moments and starts on first real mid-innings change", () => {
  const initState = createInitialViewState(timeline);
  assert.equal(initState.mode, VIEW_MODES.KEY_MOMENTS);
  const firstSnap = timeline.ballSnapshots[initState.ballIndex];
  const decision = findActiveDecision(timeline, firstSnap, initState.mode);
  assert.equal(decision.decisionType, "bowling_change");
  assert.ok(decision.over >= 3);
  assert.equal(decision.keyMomentIndex, 1);
  assert.equal(decision.keyMomentTotal, timeline.keyMoments.length);
});

test("Full match over-1 selection is Opening spell with no ranking or LLM call", () => {
  const ball1 = timeline.ballSnapshots[0];
  const d1 = findActiveDecision(timeline, ball1, VIEW_MODES.FULL_MATCH);
  assert.equal(d1.decisionType, "opening_spell");
  assert.equal(d1.over, 1);
  assert.match(d1.note, /no bowling-change choice to explain/i);
});

test("Next decision in Key moments jumps only between genuine mid-innings bowling changes", () => {
  let idx = createInitialViewState(timeline).ballIndex;
  const seenOvers = [timeline.ballSnapshots[idx].over];
  for (let i = 0; i < timeline.keyMoments.length - 1; i++) {
    idx = getNextDecisionBallIndex(timeline, idx, VIEW_MODES.KEY_MOMENTS);
    seenOvers.push(timeline.ballSnapshots[idx].over);
  }
  assert.equal(seenOvers.length, timeline.keyMoments.length);
  assert.ok(seenOvers.every((ov) => ov >= 3));
});

test("switching viewing modes does not reset current ballIndex", () => {
  const s1 = { mode: VIEW_MODES.KEY_MOMENTS, ballIndex: 35 };
  const s2 = switchViewMode(s1, VIEW_MODES.FULL_MATCH);
  assert.equal(s2.mode, VIEW_MODES.FULL_MATCH);
  assert.equal(s2.ballIndex, 35);
  const s3 = switchViewMode(s2, VIEW_MODES.KEY_MOMENTS);
  assert.equal(s3.mode, VIEW_MODES.KEY_MOMENTS);
  assert.equal(s3.ballIndex, 35);
});

test("honest metric wording triggers when relative improvement is under 1%", () => {
  const summary = getHonestMetricSummary(metrics);
  assert.equal(summary.hasMetrics, true);
  assert.ok(summary.relativeImprovementPct < 1.0);
  assert.equal(
    summary.headline,
    "Phase explains almost all of this choice. Other factors added little on held-out data."
  );
});
