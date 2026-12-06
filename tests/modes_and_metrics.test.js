import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { scoreReasons, evaluateDomainRules } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { validateExplanation, GENDERED_PRONOUN_REGEX } from "../web/engine/validator.js";
import { renderFieldShuffleText, renderTemplate } from "../web/engine/templates.js";
import { evaluateOverDecision, renderOutcomeCardView } from "../web/engine/sim.js";
import { getReasonLabel } from "../web/engine/config.js";
import {
  VIEW_MODES,
  buildLandingPreview,
  createInitialViewState,
  findActiveDecision,
  getDemoCardStrings,
  getDisplaySnapshot,
  getHonestMetricSummary,
  getNextDecisionBallIndex,
  resolveRouteFromHash,
  stepNextBall,
  stepNextDecision,
  switchViewMode,
} from "../web/engine/ui_controller.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const metrics = JSON.parse(fs.readFileSync(path.join(ROOT, "metrics.json"), "utf8"));
const fitted = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
const fallback = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const pregenerated = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/pregenerated.json"), "utf8"));
const timeline = buildMatchTimeline(match);

test("landing route is default, #demo opens demo screen, and #how opens how screen", () => {
  assert.equal(resolveRouteFromHash(""), "landing");
  assert.equal(resolveRouteFromHash("#"), "landing");
  assert.equal(resolveRouteFromHash("#demo"), "demo");
  assert.equal(resolveRouteFromHash("#how"), "how");
  // Simulating browser back button from #demo to "" returns to landing
  assert.equal(resolveRouteFromHash(""), "landing");
});

test("landing preview card reads from web/data/pregenerated.json and passes validator", () => {
  const preview = buildLandingPreview(pregenerated, timeline, fitted, fallback);
  assert.ok(preview);
  assert.equal(preview.decisionId, "bowl-over-5");
  const expectedEntry = pregenerated.entries["bowl-over-5::regular::en"];
  assert.equal(preview.text, expectedEntry.text);
  assert.equal(preview.sourceLabel, "pre-generated (Groq)");

  const d5 = timeline.keyMoments[0];
  const facts5 = buildFacts(d5, scoreReasons(d5, fitted, fallback, { level: "regular", language: "en" }), timeline.matchMeta);
  const v = validateExplanation({ text: preview.text, reasons_used: expectedEntry?.reasonsUsed }, facts5, {
    level: "regular",
  });
  assert.equal(v.ok, true);
  assert.doesNotMatch(preview.text, GENDERED_PRONOUN_REGEX);
});

test("default viewing mode is Key moments, starts on Decision 1 at pre-over point, and strip matches card facts", () => {
  const initState = createInitialViewState(timeline);
  assert.equal(initState.mode, VIEW_MODES.KEY_MOMENTS);
  assert.equal(initState.atDecisionPoint, true);

  const snap = getDisplaySnapshot(timeline, initState);
  const decision = findActiveDecision(timeline, snap, initState.mode);
  assert.equal(decision.decisionType, "bowling_change");
  assert.ok(decision.over >= 3);
  assert.equal(decision.keyMomentIndex, 1);
  assert.equal(decision.keyMomentTotal, timeline.keyMoments.length);

  const facts = buildFacts(decision, scoreReasons(decision, fitted, fallback), timeline.matchMeta);
  assert.equal(snap.scoreRuns, facts.scoreRuns);
  assert.equal(snap.wicketsDown, facts.wicketsDown);
  assert.equal(snap.ballsRemaining, facts.ballsRemaining);
  assert.equal(snap.runsRequired, facts.runsRequired);
  assert.equal(snap.strikerStats.runs, facts.strikerRuns);
  assert.equal(snap.strikerStats.balls, facts.strikerBalls);

  // Next ball bowls ball 1 of that over; Next decision jumps to Decision 2 at its pre-over point
  const afterBall1 = stepNextBall(timeline, initState);
  assert.equal(afterBall1.atDecisionPoint, false);
  const nextDec = stepNextDecision(timeline, afterBall1);
  assert.equal(nextDec.atDecisionPoint, true);
  assert.ok(nextDec.ballIndex > initState.ballIndex);
});

test("Full match over-1 selection is Opening spell with no ranking or LLM call", () => {
  const fullInit = createInitialViewState(timeline, VIEW_MODES.FULL_MATCH);
  const ball1 = getDisplaySnapshot(timeline, fullInit);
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
  assert.deepEqual(
    seenOvers,
    timeline.keyMoments.map((d) => d.over)
  );
  assert.ok(seenOvers.every((ov) => ov >= 3));
});

test("switching viewing modes does not reset current ballIndex", () => {
  const s1 = { mode: VIEW_MODES.KEY_MOMENTS, ballIndex: 35, atDecisionPoint: false };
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

test("no bowler in demo_match.json exceeds the 4-over T20 limit", () => {
  const seenOversByBowler = new Map();
  for (const ev of match.events || []) {
    if (!seenOversByBowler.has(ev.bowler)) seenOversByBowler.set(ev.bowler, new Set());
    seenOversByBowler.get(ev.bowler).add(ev.over);
  }
  assert.ok(seenOversByBowler.size >= 5);
  for (const [bowler, oversSet] of seenOversByBowler.entries()) {
    assert.ok(oversSet.size <= 4, `${bowler} bowled ${oversSet.size} overs (>4 limit)`);
  }
});

test("every scripted field-shuffle text is hedged in both English and Hinglish", () => {
  const shuffles = timeline.decisions.filter((d) => d.decisionType === "field_shuffle");
  assert.equal(shuffles.length, 3);
  for (const sh of shuffles) {
    assert.equal(sh.source, "demo-scripted");
    const enText = renderFieldShuffleText(sh, "en");
    const hiText = renderFieldShuffleText(sh, "hinglish");
    assert.match(enText, /\b(likely|probably)\b/i, `Missing English hedge in shuffle ${sh.id}: ${enText}`);
    assert.match(hiText, /\b(shayad|lagta hai|ho sakta)\b/i, `Missing Hinglish hedge in shuffle ${sh.id}: ${hiText}`);
  }
});

test("language=hinglish cards omit Step-1 English-only UI phrases while preserving intentional technical tags", () => {
  const disallowedEnglishUiPhrases = [
    "How much this factor mattered",
    "Other possible factor",
    "Mostly this one factor",
    "This is not the chance the captain thought this",
    "A typical choice here",
    "No factor strongly",
    "brings on",
    "Opening spell — no bowling-change",
    "Injects a fake stat",
    "Simulated rogue LLM output",
    "Validator verdict",
    "Safe template shown instead",
    "A dry, slowing pitch is assumed",
    "Heavy dew makes spin harder to grip",
    "Heavy dew usually makes spin harder",
    "Breezy conditions can offer",
    "Did it work?",
    "One over is a small sample",
    "End of Over",
    "conceded",
    "simulated overs",
    "Actual over",
  ];

  const ui = getDemoCardStrings("hinglish");
  const over5 = timeline.overSummaries.find((o) => o.over === 5);
  const sim5 = evaluateOverDecision(over5, fitted, 2026 + over5.over);

  for (const level of ["newbie", "regular", "nerd"]) {
    for (const d of timeline.keyMoments) {
      const rr = scoreReasons(d, fitted, fallback, { level, language: "hinglish" });
      const facts = buildFacts(d, rr, timeline.matchMeta);
      const rules = evaluateDomainRules(d, "hinglish");
      for (const r of rules) {
        assert.equal(r.sourceTag, "assumption, not fitted");
      }
      const outcome = renderOutcomeCardView(over5, sim5, level, "hinglish");
      const allPieces = [
        ui.decisionCounter(d.keyMomentIndex, d.keyMomentTotal),
        ui.decisionHeadline(true, d.over, timeline.matchMeta.captain, d.bowler, d.bowlerStyleLabel),
        ui.openingSpellHeadline(1, "Rohan Deshmukh", "right-arm fast"),
        ui.openingSpellBody,
        ui.whyTitle,
        ui.notIntentionNote,
        ui.altHeading,
        ui.mostlySingleNote,
        ui.typicalChoiceLabel,
        ui.typicalChoiceSub,
        ui.breakItHint,
        ui.breakItPoisonLabel,
        ui.breakItVerdictLabel,
        ui.breakItSafeLabel,
        rr.topReason ? getReasonLabel(rr.topReason.id, level, "hinglish", { setBatterTrigger: facts.setBatterTrigger }) : ui.typicalChoiceLabel,
        renderTemplate(facts, level, "hinglish"),
        ...rules.map((r) => `${r.label}: ${r.text}`),
        outcome.badge,
        outcome.smallSampleNote,
        outcome.headline,
        outcome.body,
        ...outcome.tiles.flatMap((t) => [t.label, t.value]),
      ].join("\n");

      for (const phrase of disallowedEnglishUiPhrases) {
        assert.equal(
          allPieces.includes(phrase),
          false,
          `Found English-only UI phrase '${phrase}' in Hinglish card output (${level}, ${d.id})`
        );
      }
      assert.doesNotMatch(allPieces, /\bDecision \d+ of \d+\b/);
    }
  }
});
