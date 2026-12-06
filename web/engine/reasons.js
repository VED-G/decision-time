/**
 * Pure JS reasoning module for captain bowling-change decisions.
 * Consumes pre-decision match state and active Model B weights (fitted or fallback).
 */

export const DEFAULT_ALTERNATIVE_MIN_SHARE = 0.2;
export const DEFAULT_DOMINANT_SHARE_THRESHOLD = 0.6;

export const REASON_CATALOG = {
  matchup: { id: "matchup", label: "Left/right batter matchup" },
  phase: { id: "phase", label: "Stage of the innings" },
  quota: { id: "quota", label: "4-over bowler limit" },
  recent_boundaries: { id: "recent_boundaries", label: "Boundaries in the last over" },
  set_batter: { id: "set_batter", label: "Settled batter & wickets" },
  venue: { id: "venue", label: "Ground spin tendency" },
  form: { id: "form", label: "Recent match form" },
};

const CORE_FEATURE_KEYS = [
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

const OPTIONAL_FEATURE_KEYS = [
  "venue_spin_share_diff",
  "venue_spin_econ_diff",
  "avail_spin_vs_pace_econ_diff",
  "batter_recent_sr_diff",
];

export function isValidWeights(weights) {
  if (!weights || typeof weights !== "object") return false;
  const mb = weights.modelB;
  if (!mb || typeof mb !== "object") return false;
  if (typeof mb.intercept !== "number" || !Number.isFinite(mb.intercept)) return false;
  if (!mb.features || typeof mb.features !== "object") return false;
  for (const key of CORE_FEATURE_KEYS) {
    if (typeof mb.features[key] !== "number" || !Number.isFinite(mb.features[key])) {
      return false;
    }
  }
  return true;
}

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
    venue_spin_share_diff: Number(state.venueSpinShareDiff ?? 0),
    venue_spin_econ_diff: Number(state.venueSpinEconDiff ?? 0),
    avail_spin_vs_pace_econ_diff: Number(state.availSpinVsPaceEconDiff ?? 0),
    batter_recent_sr_diff: Number(state.batterRecentSrDiff ?? 0),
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
 * Evaluate non-fitted domain assumptions (dew and wind) separately from Model B weights.
 * Never mixed into fitted factor shares.
 */
export function evaluateDomainRules(state) {
  const rules = [];
  const dew = state.conditions?.dew;
  const wind = state.conditions?.wind;
  const chosenType = state.bowlerType === "spin" ? "spin" : "pace";

  if (dew === "heavy" && chosenType === "pace") {
    rules.push({
      id: "dew",
      label: "Heavy dew (assumption, not fitted)",
      text: "Heavy dew makes spin harder to grip, which favours pace.",
      sourceTag: "assumption, not fitted",
    });
  } else if (dew === "heavy" && chosenType === "spin") {
    rules.push({
      id: "dew",
      label: "Heavy dew note (assumption, not fitted)",
      text: "Heavy dew usually makes spin harder to grip, so turning to spin goes against the dew assumption.",
      sourceTag: "assumption, not fitted",
    });
  }

  if (wind === "breezy" && chosenType === "pace") {
    rules.push({
      id: "wind",
      label: "Breezy wind (assumption, not fitted)",
      text: "Breezy conditions can offer extra drift or crosswind movement for pace.",
      sourceTag: "assumption, not fitted",
    });
  }

  return rules;
}

export function formatWeightsSource(weights) {
  const fitted = Boolean(weights?.fitted) && Number(weights?.fittedOnBalls) > 0;
  if (!fitted) return "demo assumptions";
  const overs = Number(weights.fittedOnDecisions ?? 0).toLocaleString("en-US");
  const balls = Number(weights.fittedOnBalls ?? 0).toLocaleString("en-US");
  return `fitted on ${overs} overs (${balls} balls)`;
}

/**
 * Score candidate reasons from active Model B weights.
 * Returns topReason, shownAlternatives (at most 1 if >= threshold),
 * mostlySingleFactor flag, and separate domainRules.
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
  for (const key of [...CORE_FEATURE_KEYS, ...OPTIONAL_FEATURE_KEYS]) {
    if (typeof w[key] === "number" && Number.isFinite(w[key])) {
      logitSpin += w[key] * x[key];
    }
  }
  const pSpin = sigmoid(logitSpin);
  const chosenType = state.bowlerType === "spin" ? "spin" : "pace";
  const choiceProb = chosenType === "spin" ? pSpin : 1 - pSpin;
  const dir = chosenType === "spin" ? 1 : -1;

  // Stage of the innings: powerplay uses intercept; middle/death use intercept + phase delta.
  const phaseActive = true;
  let phaseLogit = mb.intercept;
  if (x.phase_middle > 0) {
    phaseLogit = mb.intercept + w.phase_middle * x.phase_middle;
  } else if (x.phase_death > 0) {
    phaseLogit = mb.intercept + w.phase_death * x.phase_death;
  }
  const phaseContrib = dir * phaseLogit;

  const matchupActive = x.striker_lhb > 0;
  const matchupContrib = matchupActive ? dir * w.striker_lhb * x.striker_lhb : 0;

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

  const recentActive =
    state.over > 1 &&
    (Number(state.prevOverRuns ?? 0) >= 10 || Number(state.prevOverBoundaries ?? 0) >= 2);
  const recentContrib = recentActive
    ? Math.abs(w.prev_over_runs_high) * x.prev_over_runs_high +
      Math.abs(w.prev_over_boundaries) * x.prev_over_boundaries
    : 0;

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

  // Optional fitted venue & form reasons (included only when data & signal exist)
  if (state.hasVenueData && typeof w.venue_spin_share_diff === "number") {
    const vc =
      dir *
      (w.venue_spin_share_diff * x.venue_spin_share_diff +
        (w.venue_spin_econ_diff ?? 0) * x.venue_spin_econ_diff);
    const vActive = Math.abs(x.venue_spin_share_diff) >= 0.015 || Math.abs(x.venue_spin_econ_diff) >= 0.1;
    rawList.push({ id: "venue", active: vActive, contrib: vc });
  }

  if (state.hasFormData && typeof w.avail_spin_vs_pace_econ_diff === "number") {
    const fc =
      dir *
      (w.avail_spin_vs_pace_econ_diff * x.avail_spin_vs_pace_econ_diff +
        (w.batter_recent_sr_diff ?? 0) * x.batter_recent_sr_diff);
    const fActive =
      Math.abs(x.avail_spin_vs_pace_econ_diff) >= 0.15 || Math.abs(x.batter_recent_sr_diff) >= 0.25;
    rawList.push({ id: "form", active: fActive, contrib: fc });
  }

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

  const altMinShare = Number(
    weights.uiConfig?.alternativeMinShare ?? DEFAULT_ALTERNATIVE_MIN_SHARE
  );
  const dominantThreshold = Number(
    weights.uiConfig?.dominantShareThreshold ?? DEFAULT_DOMINANT_SHARE_THRESHOLD
  );

  const topReason = ranked[0];
  const candidateAlt = ranked[1];
  const showAlt =
    candidateAlt &&
    candidateAlt.active &&
    candidateAlt.probability >= altMinShare &&
    topReason.probability < dominantThreshold;

  const shownAlternatives = showAlt ? [candidateAlt] : [];
  const mostlySingleFactor = shownAlternatives.length === 0;

  const fitted = Boolean(weights.fitted) && Number(weights.fittedOnBalls) > 0;
  const weightsSource = formatWeightsSource(weights);
  const domainRules = evaluateDomainRules(state);

  return {
    chosenType,
    choiceProb,
    choiceProbPct: Math.round(choiceProb * 100),
    topReason,
    modelShare: topReason.probability,
    confidence: topReason.probability,
    alternatives: ranked.slice(1, 3),
    shownAlternatives,
    mostlySingleFactor,
    alternativeMinShare: altMinShare,
    allReasons: ranked,
    domainRules,
    weightsSource,
    fitted,
    fittedOnBalls: Number(weights.fittedOnBalls ?? 0),
    fittedOnDecisions: Number(weights.fittedOnDecisions ?? 0),
  };
}
