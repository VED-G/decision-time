import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { isValidWeights, scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { renderTemplate } from "../web/engine/templates.js";
import { validateExplanation } from "../web/engine/validator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const timeline = buildMatchTimeline(match);

test("timeline extracts ~10 bowling decisions and 3 demo-scripted field shuffles", () => {
  const bowlingDecisions = timeline.decisions.filter((d) => d.decisionType === "bowling_change");
  const shuffles = timeline.decisions.filter((d) => d.decisionType === "field_shuffle");
  assert.ok(bowlingDecisions.length >= 8 && bowlingDecisions.length <= 14, `Expected ~10 decisions, got ${bowlingDecisions.length}`);
  assert.equal(shuffles.length, 3);
  for (const sh of shuffles) {
    assert.equal(sh.source, "demo-scripted");
  }
});

test("golden decision: Over 1 opening pace spell -> phase", () => {
  const d1 = timeline.decisions.find((d) => d.id === "bowl-over-1");
  const res = scoreReasons(d1, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
  assert.equal(res.alternatives.length, 2);
  assert.equal(res.weightsSource, "demo assumptions");
});

test("golden decision: Over 5 spin after 14-run over -> recent_boundaries", () => {
  const d5 = timeline.decisions.find((d) => d.id === "bowl-over-5");
  const res = scoreReasons(d5, fallbackWeights);
  assert.equal(res.topReason.id, "recent_boundaries");
  const altIds = res.alternatives.map((a) => a.id);
  assert.ok(altIds.includes("quota"));
});

test("golden decision: Over 12 off-spin vs LHB Samarth Rao -> phase with matchup alternative", () => {
  const d12 = timeline.decisions.find((d) => d.id === "bowl-over-12");
  const res = scoreReasons(d12, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
  const altIds = res.alternatives.map((a) => a.id);
  assert.ok(altIds.includes("matchup"));
});

test("golden decision: Over 11 leg-spin vs set LHB after 15-run over -> phase with recent_boundaries/matchup/set_batter", () => {
  const d11 = timeline.decisions.find((d) => d.id === "bowl-over-11");
  const res = scoreReasons(d11, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
  assert.ok(res.confidence > 0.3);
});

test("golden decision: Over 16 death pace -> phase", () => {
  const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
  const res = scoreReasons(d16, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
});

test("golden decision: Over 20 after two pacers hit 4-over quota -> phase or quota in top 2", () => {
  const d20 = timeline.decisions.find((d) => d.id === "bowl-over-20");
  const res = scoreReasons(d20, fallbackWeights);
  const topTwoIds = [res.topReason.id, res.alternatives[0].id];
  assert.ok(topTwoIds.includes("phase"));
  assert.ok(topTwoIds.includes("quota"));
});

test("invalid weights fall back cleanly to fallbackWeights", () => {
  assert.equal(isValidWeights(null), false);
  assert.equal(isValidWeights({ modelB: { intercept: "bad" } }), false);
  const d1 = timeline.decisions.find((d) => d.id === "bowl-over-1");
  const res = scoreReasons(d1, { broken: true }, fallbackWeights);
  assert.equal(res.weightsSource, "demo assumptions");
  assert.equal(res.fitted, false);
});

test("fitted Tier 2 coefficients.json loads validly and reports fittedOnBalls", () => {
  const coeffPath = path.join(ROOT, "web/data/coefficients.json");
  const fitted = JSON.parse(fs.readFileSync(coeffPath, "utf8"));
  assert.equal(isValidWeights(fitted), true);
  const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
  const res = scoreReasons(d16, fitted, fallbackWeights);
  assert.equal(res.fitted, true);
  assert.match(res.weightsSource, /^fitted on .+ balls$/);
  assert.equal(res.topReason.id, "phase");
});

test("all hand-written templates across all decisions x levels x languages pass validator", () => {
  const bowlingDecisions = timeline.decisions.filter((d) => d.decisionType === "bowling_change");
  for (const d of bowlingDecisions) {
    const res = scoreReasons(d, fallbackWeights);
    const facts = buildFacts(d, res, timeline.matchMeta);
    for (const level of ["newbie", "regular", "nerd"]) {
      for (const lang of ["en", "hinglish"]) {
        const text = renderTemplate(facts, level, lang);
        const verdict = validateExplanation(text, facts);
        assert.equal(verdict.ok, true, `Template failed for ${d.id} ${level}/${lang}: ${verdict.reason} -> ${text}`);
      }
    }
  }
});
