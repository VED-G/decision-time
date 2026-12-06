/**
 * Pure JS reasoning module for captain bowling-change decisions.
 * Consumes pre-decision match state and active Model B weights (fitted or fallback).
 */

export const REASON_CATALOG = {
  matchup: { id: "matchup", label: "Batter-bowler matchup" },
  phase: { id: "phase", label: "Innings phase" },
  quota: { id: "quota", label: "Bowler 4-over quota" },
  recent_boundaries: { id: "recent_boundaries", label: "Recent boundaries & run bleed" },
  set_batter: { id: "set_batter", label: "Set batter & wickets state" },
};

const REQUIRED_FEATURE_KEYS = [
  "phase_middle",
  "phase_death",
  "wickets_down",
  "req_rate_excess",
  "striker_lhb",
  "quota_spin_avail_diff",
  "prev_over_runs_high",
  "prev_over_boundaries",
  "set_batter_score",
];

/**
 * Validate weights structure before using it in scoring.
 */
export function isValidWeights(weights) {
  if (!weights || typeof weights !== "object") return false;
  const mb = weights.modelB;
  if (!mb || typeof mb !== "object") return false;
  if (typeof mb.intercept !== "number" || !Number.isFinite(mb.intercept)) return false;
  if (!mb.features || typeof mb.features !== "object") return false;
  for (const key of REQUIRED_FEATURE_KEYS) {
    if (typeof mb.features[key] !== "number" || !Number.isFinite(mb.features[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Extract Model B feature values from a pre-over decision state.
 * Shared feature definition between JS engine and Python Tier 2 pipeline.
 */
export function extractFeatures(state) {
  const phase = state.phase || "powerplay";
  const phaseMiddle = phase === "middle" ? 1 : 0;
  const phaseDeath = phase === "death" ? 1 : 0;
  const wicketsDown = Math.max(0, Math.min(10, Number(state.wicketsDown ?? 0)));
  const reqRate = Number(state.requiredRate ?? 8.5);
  const reqRateExcess = Math.max(-4, Math.min(10, reqRate - 8.5)) / 4.0;
  const strikerLhb = state.strikerHand === "lhb" ? 1 : 0;

  const spinRem = Number(state.spinOversRemaining ?? 8);
  const paceRem = Number(state.paceOversRemaining ?? 8);
  const quotaSpinAvailDiff = Math.max(-1, Math.min(1, (spinRem - paceRem) / 8.0));

  const prevRuns = Number(state.prevOverRuns ?? 0);
  const prevBoundaries = Number(state.prevOverBoundaries ?? 0);
  const prevOverRunsHigh = state.over > 1 ? Math.max(0, prevRuns - 9) / 8.0 : 0;
  const prevOverBoundariesScaled = state.over > 1 ? Math.min(4, prevBoundaries) / 2.0 : 0;

  const strikerBalls = Number(state.strikerBalls ?? 0);
  const setBatterScore = Math.max(0, strikerBalls - 12) / 18.0;

  return {
    phase_middle: phaseMiddle,
    phase_death: phaseDeath,
    wickets_down: wicketsDown / 10.0,
    req_rate_excess: reqRateExcess,
    striker_lhb: strikerLhb,
    quota_spin_avail_diff: quotaSpinAvailDiff,
    prev_over_runs_high: prevOverRunsHigh,
    prev_over_boundaries: prevOverBoundariesScaled,
    set_batter_score: setBatterScore,
  };
}

function sigmoid(z) {
  if (z > 30) return 1;
  if (z < -30) return 0;
  return 1 / (1 + Math.exp(-z));
}

function softmax(scores, temperature = 1.0) {
  const t = temperature > 0 ? temperature : 1.0;
  const scaled = scores.map((s) => s / t);
  const maxS = Math.max(...scaled);
  const exps = scaled.map((s) => Math.exp(s - maxS));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/**
 * Score the 5 candidate reasons from active Model B weights and return
 * topReason, confidence, and 2 alternatives.
 */
export function scoreReasons(state, activeWeights, fallbackWeights = null) {
  let weights = activeWeights;
  if (!isValidWeights(weights)) {
    if (fallbackWeights && isValidWeights(fallbackWeights)) {
      weights = fallbackWeights;
    } else {
      throw new Error("No valid weights available for reason scoring.");
    }
  }

  const mb = weights.modelB;
  const x = extractFeatures(state);
  const w = mb.features;

  let logitSpin = mb.intercept;
  for (const key of REQUIRED_FEATURE_KEYS) {
    logitSpin += w[key] * x[key];
  }
  const pSpin = sigmoid(logitSpin);
  const chosenType = state.bowlerType === "spin" ? "spin" : "pace";
  const choiceProb = chosenType === "spin" ? pSpin : 1 - pSpin;
  const dir = chosenType === "spin" ? 1 : -1;

  // Phase directional contribution: powerplay uses intercept; middle/death use intercept + phase delta.
  const phaseActive = true;
  let phaseLogit = mb.intercept;
  if (x.phase_middle > 0) {
    phaseLogit = mb.intercept + w.phase_middle * x.phase_middle;
  } else if (x.phase_death > 0) {
    phaseLogit = mb.intercept + w.phase_death * x.phase_death;
  }
  const phaseContrib = dir * phaseLogit;

  // Matchup: LHB vs spin/pace, plus bowler-type matchup signal if striker is RHB against leg/off-spin or pace
  const matchupActive = x.striker_lhb > 0;
  const matchupContrib = matchupActive ? dir * w.striker_lhb * x.striker_lhb : 0;

  // Quota: active when overs remaining between pace and spin differ OR same-type bowler(s) hit 4/4 quota
  const exhaustedCount = Number(state.sameTypeExhaustedCount ?? 0);
  const quotaPressure =
    Boolean(state.prevSameTypeMaxed) ||
    exhaustedCount > 0 ||
    Math.abs(x.quota_spin_avail_diff) >= 0.25;
  const quotaContrib = quotaPressure
    ? Math.max(
        0.25,
        Math.abs(w.quota_spin_avail_diff) *
          (Math.abs(x.quota_spin_avail_diff) + (state.prevSameTypeMaxed ? 0.5 : 0) + exhaustedCount * 0.25)
      )
    : 0;

  // Recent boundaries: active when previous over conceded >= 10 runs or >= 2 boundaries
  const recentActive = state.over > 1 && (Number(state.prevOverRuns ?? 0) >= 10 || Number(state.prevOverBoundaries ?? 0) >= 2);
  const recentContrib = recentActive
    ? Math.abs(w.prev_over_runs_high) * x.prev_over_runs_high + Math.abs(w.prev_over_boundaries) * x.prev_over_boundaries
    : 0;

  // Set batter & wickets state: active when striker has faced > 12 balls (or >= 20 runs)
  const setBatterActive = Number(state.strikerBalls ?? 0) >= 15 || Number(state.strikerRuns ?? 0) >= 22;
  const setBatterContrib = setBatterActive
    ? Math.abs(w.set_batter_score) * x.set_batter_score + Math.abs(w.wickets_down) * x.wickets_down
    : 0;

  const rawList = [
    { id: "phase", active: phaseActive, contrib: phaseContrib },
    { id: "matchup", active: matchupActive, contrib: matchupContrib },
    { id: "quota", active: quotaPressure, contrib: quotaContrib },
    { id: "recent_boundaries", active: recentActive, contrib: recentContrib },
    { id: "set_batter", active: setBatterActive, contrib: setBatterContrib },
  ];

  // Inactive reasons receive a low floor score so active computed reasons rank ahead of absent triggers.
  const scores = rawList.map((r) => (r.active ? Math.max(0.05, r.contrib) : -1.5));
  const probs = softmax(scores, mb.temperature ?? 1.0);

  const ranked = rawList
    .map((r, idx) => ({
      id: r.id,
      label: REASON_CATALOG[r.id].label,
      active: r.active,
      score: Number(scores[idx].toFixed(4)),
      probability: probs[idx],
      pct: Math.round(probs[idx] * 100),
    }))
    .sort((a, b) => b.probability - a.probability);

  const fitted = Boolean(weights.fitted) && Number(weights.fittedOnBalls) > 0;
  const weightsSource = fitted
    ? `fitted on ${Number(weights.fittedOnBalls).toLocaleString("en-US")} balls`
    : "demo assumptions";

  return {
    chosenType,
    choiceProb,
    choiceProbPct: Math.round(choiceProb * 100),
    topReason: ranked[0],
    confidence: ranked[0].probability,
    alternatives: ranked.slice(1, 3),
    allReasons: ranked,
    weightsSource,
    fitted,
    fittedOnBalls: Number(weights.fittedOnBalls ?? 0),
  };
}
