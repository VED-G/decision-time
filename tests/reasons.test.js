import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMatchTimeline } from "../web/engine/match_state.js";
import { isValidWeights, scoreReasons } from "../web/engine/reasons.js";
import { buildFacts } from "../web/engine/facts.js";
import { validateExplanation } from "../web/engine/validator.js";
import { renderTemplate } from "../web/engine/templates.js";
import { getReasonLabel } from "../web/engine/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const match = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/demo_match.json"), "utf8"));
const fallbackWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/fallback_weights.json"), "utf8"));
const fittedWeights = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/coefficients.json"), "utf8"));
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
  assert.equal(res.weightsSource, "demo assumptions");
});

test("golden decision: Over 5 spin after 14-run over -> recent_boundaries with quota", () => {
  const d5 = timeline.decisions.find((d) => d.id === "bowl-over-5");
  const res = scoreReasons(d5, fallbackWeights);
  assert.equal(res.topReason.id, "recent_boundaries");
  assert.ok(res.shownAlternatives.some((a) => a.id === "quota"));
});

test("golden decision: Over 12 off-spin vs LHB Samarth Rao -> phase", () => {
  const d12 = timeline.decisions.find((d) => d.id === "bowl-over-12");
  const res = scoreReasons(d12, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
});

test("golden decision: Over 11 leg-spin after 15-run over -> phase with recent_boundaries", () => {
  const d11 = timeline.decisions.find((d) => d.id === "bowl-over-11");
  const res = scoreReasons(d11, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
  assert.ok(res.modelShare > 0.3);
  assert.ok(res.shownAlternatives.some((a) => a.id === "recent_boundaries"));
});

test("golden decision: Over 16 death pace -> phase", () => {
  const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
  const res = scoreReasons(d16, fallbackWeights);
  assert.equal(res.topReason.id, "phase");
});

test("golden decision: Over 14 pace when spinner hit 4-over quota -> quota", () => {
  const d14 = timeline.decisions.find((d) => d.id === "bowl-over-14");
  const res = scoreReasons(d14, fallbackWeights);
  assert.equal(res.topReason.id, "quota");
});

test("faithful shares: negative contribution never credited, intercept never creates a reason, shares sum to 100%, deterministic", () => {
  // 1. Intercept alone (all features equal to training means) -> typicalChoiceOnly, no reasons
  const neutralState = {
    over: 5,
    phase: "powerplay",
    bowlerType: "spin",
    wicketsDown: 2.5,
    requiredRate: 9.3,
    strikerHand: "rhb",
    spinOversRemaining: 4,
    paceOversRemaining: 4,
    prevOverRuns: 10.6,
    prevOverBoundaries: 1.0,
    strikerBalls: 15.6,
    hasVenueData: false,
    hasFormData: false,
  };
  const syntheticInterceptWeights = {
    fitted: false,
    modelB: {
      intercept: 10.0,
      features: {
        phase_middle: 2.0,
        phase_death: 1.0,
        wickets_down: 0.0,
        req_rate_excess: 0.0,
        striker_lhb: 0.0,
        quota_spin_avail_diff: 0.0,
        prev_over_runs_high: 0.0,
        prev_over_boundaries: 0.0,
        set_batter_score: 0.0,
      },
      featureMeans: {
        phase_middle: 0.0,
        phase_death: 0.0,
        wickets_down: 0.25,
        req_rate_excess: 0.2,
        striker_lhb: 0.0,
        quota_spin_avail_diff: 0.0,
        prev_over_runs_high: 0.2,
        prev_over_boundaries: 0.5,
        set_batter_score: 0.2,
      },
    },
  };
  const zeroRes = scoreReasons(neutralState, syntheticInterceptWeights);
  assert.equal(zeroRes.typicalChoiceOnly, true);
  assert.equal(zeroRes.topReason, null);
  assert.equal(zeroRes.allReasons.length, 0);

  // 2. Negative weight pushing away from chosen type is never credited
  const negWeightState = { ...neutralState, strikerHand: "lhb", bowlerType: "spin" };
  const negWeights = {
    ...syntheticInterceptWeights,
    modelB: {
      ...syntheticInterceptWeights.modelB,
      features: {
        ...syntheticInterceptWeights.modelB.features,
        striker_lhb: -2.0,
        quota_spin_avail_diff: 1.5,
      },
    },
  };
  const negStateWithQuota = { ...negWeightState, spinOversRemaining: 8, paceOversRemaining: 2 };
  const negRes = scoreReasons(negStateWithQuota, negWeights);
  assert.equal(negRes.allReasons.some((r) => r.id === "matchup"), false);
  assert.equal(negRes.topReason.id, "quota");

  // 3. Real decisions: shares sum to 1.0 (100%) and deterministic
  for (const d of timeline.keyMoments) {
    const r1 = scoreReasons(d, fittedWeights, fallbackWeights);
    const r2 = scoreReasons(d, fittedWeights, fallbackWeights);
    assert.deepEqual(r1, r2);
    if (!r1.typicalChoiceOnly) {
      const totalShare = r1.allReasons.reduce((acc, item) => acc + item.share, 0);
      assert.ok(Math.abs(totalShare - 1.0) < 1e-6, `Shares sum to ${totalShare} instead of 1.0`);
    }
  }
});

test("invalid weights fall back cleanly to fallbackWeights", () => {
  assert.equal(isValidWeights(null), false);
  assert.equal(isValidWeights({ modelB: { intercept: "bad" } }), false);
  const d1 = timeline.decisions.find((d) => d.id === "bowl-over-1");
  const res = scoreReasons(d1, { broken: true }, fallbackWeights);
  assert.equal(res.weightsSource, "demo assumptions");
  assert.equal(res.fitted, false);
});

test("fitted Tier 2 coefficients.json loads validly and reports overs first and balls second", () => {
  assert.equal(isValidWeights(fittedWeights), true);
  const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
  const res = scoreReasons(d16, fittedWeights, fallbackWeights);
  assert.equal(res.fitted, true);
  assert.match(res.weightsSource, /^fitted on .+ overs \(.+ balls\)$/);
  assert.equal(res.topReason.id, "phase");
});

test("reason shares show at most 1 alternative above threshold and hide tiny reasons", () => {
  for (const d of timeline.keyMoments) {
    const res = scoreReasons(d, fittedWeights, fallbackWeights);
    assert.ok(res.shownAlternatives.length <= 1);
    if (!res.typicalChoiceOnly) {
      if (res.shownAlternatives.length === 1) {
        assert.ok(res.shownAlternatives[0].share >= res.alternativeMinShare);
        assert.equal(res.mostlySingleFactor, false);
      } else {
        assert.equal(res.mostlySingleFactor, true);
      }
    }
  }
});

test("dew, wind, and pitch domain rules are labelled assumption, not fitted and excluded from fitted shares", () => {
  const d16 = timeline.decisions.find((d) => d.id === "bowl-over-16");
  const res = scoreReasons(d16, fallbackWeights);
  assert.ok(res.domainRules.some((r) => r.id === "dew" && r.sourceTag === "assumption, not fitted"));
  assert.ok(res.domainRules.some((r) => r.id === "pitch" && r.sourceTag === "assumption, not fitted"));
  assert.equal(res.allReasons.some((r) => r.id === "dew" || r.id === "wind" || r.id === "pitch"), false);
  const facts = buildFacts(d16, res, timeline.matchMeta);
  assert.ok(facts.allowedReasonIds.includes("dew"));
  assert.ok(facts.allowedReasonIds.includes("pitch"));

  // Fresh pitch rule + no pitch condition check
  const freshState = { ...d16, conditions: { dew: "none", wind: "calm", pitch: "fresh" } };
  const freshRes = scoreReasons(freshState, fallbackWeights);
  const freshPitchRule = freshRes.domainRules.find((r) => r.id === "pitch");
  assert.ok(freshPitchRule);
  assert.match(freshPitchRule.text, /favour pace/i);

  const noPitchState = { ...d16, conditions: { dew: "none", wind: "calm" } };
  const noPitchFacts = buildFacts(noPitchState, scoreReasons(noPitchState, fallbackWeights), timeline.matchMeta);
  assert.equal(noPitchFacts.allowedReasonIds.includes("pitch"), false);
});

test("venue and set_batter plain labels follow level-specific and trigger-specific phrasing", () => {
  assert.equal(getReasonLabel("venue", "newbie", "en"), "how this ground has played for spin");
  assert.equal(getReasonLabel("venue", "regular", "en"), "how this ground has played for spin");
  assert.equal(getReasonLabel("venue", "nerd", "en"), "venue spin tendency");

  assert.equal(
    getReasonLabel("set_batter", "newbie", "en", { setBatterTrigger: "scoring_fast" }),
    "batter scoring fast"
  );
  assert.equal(
    getReasonLabel("set_batter", "newbie", "en", { setBatterTrigger: "settled" }),
    "settled batter at the crease"
  );
  assert.equal(
    getReasonLabel("set_batter", "regular", "hinglish", { setBatterTrigger: "scoring_fast" }),
    "tez scoring aur wickets"
  );
});

test("ALL 8 reasons (incl. pitch + both set_batter triggers) + typicalChoiceOnly across ALL 3 levels x 2 languages pass validator", () => {
  const d11 = timeline.decisions.find((d) => d.id === "bowl-over-11");
  const baseRes = scoreReasons(d11, fittedWeights, fallbackWeights);
  const baseFacts = buildFacts(d11, baseRes, timeline.matchMeta);

  const reasonIds = ["phase", "matchup", "quota", "recent_boundaries", "set_batter", "venue", "form", "pitch"];
  for (const rid of reasonIds) {
    const triggers = rid === "set_batter" ? ["settled", "scoring_fast"] : ["settled"];
    for (const trig of triggers) {
      const f = {
        ...baseFacts,
        typicalChoiceOnly: false,
        setBatterTrigger: trig,
        strikerBalls: trig === "scoring_fast" ? 11 : 32,
        strikerRuns: trig === "scoring_fast" ? 23 : 58,
        topReasonId: rid,
        topReasonPct: 55,
        alternatives: rid === "phase" ? [] : [{ id: "phase", label: "stage", pct: 25 }],
        allowedReasonIds: Array.from(new Set([rid, "phase", "dew", "pitch"])),
        allowedNumbers: Array.from(new Set([...baseFacts.allowedNumbers, 55, 25, 5, 7.1, 139.2, 11, 23])),
      };
      for (const level of ["newbie", "regular", "nerd"]) {
        for (const lang of ["en", "hinglish"]) {
          const text = renderTemplate(f, level, lang);
          if (rid === "set_batter" && trig === "scoring_fast") {
            assert.doesNotMatch(text, /\bsettled\b/i, `scoring_fast template used 'settled': ${text}`);
            assert.doesNotMatch(text, /\bpar set\b/i, `scoring_fast template used 'par set': ${text}`);
          }
          const verdict = validateExplanation(text, f, { level, language: lang });
          assert.equal(
            verdict.ok,
            true,
            `Template failed for reason=${rid} (${trig}) ${level}/${lang}: ${verdict.reason} -> ${text}`
          );
        }
      }
    }
  }

  // Also test typicalChoiceOnly across all 3 levels x 2 languages
  const typFacts = { ...baseFacts, typicalChoiceOnly: true, topReasonId: null, alternatives: [] };
  for (const level of ["newbie", "regular", "nerd"]) {
    for (const lang of ["en", "hinglish"]) {
      const text = renderTemplate(typFacts, level, lang);
      const verdict = validateExplanation(text, typFacts, { level, language: lang });
      assert.equal(verdict.ok, true, `typicalChoiceOnly failed ${level}/${lang}: ${verdict.reason}`);
    }
  }
});

test("all entries in web/data/pregenerated.json pass strict validation", () => {
  const pregenPath = path.join(ROOT, "web/data/pregenerated.json");
  const pregen = JSON.parse(fs.readFileSync(pregenPath, "utf8"));
  const entries = pregen.entries || {};
  assert.ok(Object.keys(entries).length > 0);
  for (const [key, entry] of Object.entries(entries)) {
    const [decisionId, level, language] = key.split("::");
    const d = timeline.keyMoments.find((x) => x.id === decisionId);
    assert.ok(d, `Unknown decisionId in pregenerated.json: ${decisionId}`);
    const res = scoreReasons(d, fittedWeights, fallbackWeights, { level, language });
    const facts = buildFacts(d, res, timeline.matchMeta);
    const v = validateExplanation(
      { text: entry.text, reasons_used: entry.reasonsUsed },
      facts,
      {
        level,
        language,
        llmMode: "paraphrase",
        baselineText: renderTemplate(facts, level, language),
        requireReasonsUsed: true,
      }
    );
    assert.equal(v.ok, true, `Pregenerated entry ${key} failed validator: ${v.reason}`);
  }
});
