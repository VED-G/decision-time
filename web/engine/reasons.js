/**
 * Pure JS reasoning module for captain bowling-change decisions.
 * Uses centered linear contributions: contribution(f) = dir * w_f * (x_f - mean_f).
 * Never uses Math.abs on weights, never attributes the intercept to any reason,
 * and shows only reasons whose summed contribution pushes toward the chosen bowler type.
 */

import { REASON_THRESHOLDS, getReasonLabel } from "./config.js";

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

export function evaluateDomainRules(state, language = "en") {
  const rules = [];
  const dew = state.conditions?.dew;
  const wind = state.conditions?.wind;
  const pitch = state.conditions?.pitch;
  const chosenType = state.bowlerType === "spin" ? "spin" : "pace";
  const isHi = language === "hinglish";

  if (pitch === "dry" || pitch === "slow") {
    rules.push({
      id: "pitch",
      label: isHi
        ? "Pitch ki haalat (assumption, not fitted)"
        : "Pitch condition (assumption, not fitted)",
      text: isHi
        ? "Maana jata hai ki sukhi aur dheemi pitch par spin ko grip aur turn milta hai."
        : "A dry, slowing pitch is assumed to help spin grip and turn.",
      sourceTag: "assumption, not fitted",
    });
  } else if (pitch === "fresh" || pitch === "bouncy") {
    rules.push({
      id: "pitch",
      label: isHi
        ? "Pitch ki haalat (assumption, not fitted)"
        : "Pitch condition (assumption, not fitted)",
      text: isHi
        ? "Maana jata hai ki taza aur barabar bounce wali pitch pace ke kaam aati hai."
        : "A fresh, even-bouncing pitch is assumed to favour pace.",
      sourceTag: "assumption, not fitted",
    });
  }

  if (dew === "heavy" && chosenType === "pace") {
    rules.push({
      id: "dew",
      label: isHi
        ? "Bhari dew (assumption, not fitted)"
        : "Heavy dew (assumption, not fitted)",
      text: isHi
        ? "Bhari dew se spin ball grip karne mein mushkil hoti hai, jo pace ke haq mein jaati hai."
        : "Heavy dew makes spin harder to grip, which favours pace.",
      sourceTag: "assumption, not fitted",
    });
  } else if (dew === "heavy" && chosenType === "spin") {
    rules.push({
      id: "dew",
      label: isHi
        ? "Bhari dew note (assumption, not fitted)"
        : "Heavy dew note (assumption, not fitted)",
      text: isHi
        ? "Bhari dew se spin grip mushkil hoti hai, toh spin laana dew ke hisaab se ulta decision hai."
        : "Heavy dew usually makes spin harder to grip, so turning to spin goes against the dew assumption.",
      sourceTag: "assumption, not fitted",
    });
  }

  if (wind === "breezy" && chosenType === "pace") {
    rules.push({
      id: "wind",
      label: isHi
        ? "Tez hawa (assumption, not fitted)"
        : "Breezy wind (assumption, not fitted)",
      text: isHi
        ? "Tez hawa mein pace bowler ko extra drift ya crosswind swing mil sakta hai."
        : "Breezy conditions can offer extra drift or crosswind movement for pace.",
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
 * Score candidate reasons strictly using signed centered linear contributions:
 *   contribution(f) = dir * weight(f) * (value(f) - trainingMean(f))
 * Returns only positive-supporting reasons normalized to sum to 100%,
 * or typicalChoiceOnly=true when no factor is meaningfully positive.
 */
export function scoreReasons(state, activeWeights, fallbackWeights = null, options = {}) {
  let weights = activeWeights;
  if (!isValidWeights(weights)) {
    if (fallbackWeights && isValidWeights(fallbackWeights)) {
      weights = fallbackWeights;
    } else {
      throw new Error("No valid weights available for reason scoring.");
    }
  }

  const level = options.level || "regular";
  const language = options.language || "en";

  const mb = weights.modelB;
  const x = extractFeatures(state);
  const w = mb.features;
  const means = mb.featureMeans || {};

  // Model B prediction (includes intercept, which is NEVER attributed to any reason)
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

  const contrib = (key) => {
    const weight = w[key];
    if (typeof weight !== "number" || !Number.isFinite(weight)) return 0;
    const mu = typeof means[key] === "number" && Number.isFinite(means[key]) ? means[key] : 0;
    return dir * weight * (x[key] - mu);
  };

  const groups = mb.reasonFeatureGroups || {
    phase: ["phase_middle", "phase_death"],
    matchup: ["striker_lhb"],
    quota: ["quota_spin_avail_diff"],
    recent_boundaries: ["prev_over_runs_high", "prev_over_boundaries"],
    set_batter: ["set_batter_score", "wickets_down"],
    venue: ["venue_spin_share_diff", "venue_spin_econ_diff"],
    form: ["avail_spin_vs_pace_econ_diff", "batter_recent_sr_diff"],
  };

  const minPos = Number(
    weights.uiConfig?.minPositiveContribution ?? REASON_THRESHOLDS.minPositiveContribution
  );
  const minTotal = Number(
    weights.uiConfig?.minTotalPositiveContribution ?? REASON_THRESHOLDS.minTotalPositiveContribution
  );
  const altMinShare = Number(
    weights.uiConfig?.alternativeMinShare ?? REASON_THRESHOLDS.alternativeMinShare
  );
  const dominantThreshold = Number(
    weights.uiConfig?.dominantShareThreshold ?? REASON_THRESHOLDS.dominantShareThreshold
  );

  const rawByGroup = Object.entries(groups).map(([id, featKeys]) => {
    // Only include venue/form if present on the match state (or if test overrides features directly)
    if (id === "venue" && state.hasVenueData === false) return { id, contribution: 0 };
    if (id === "form" && state.hasFormData === false) return { id, contribution: 0 };
    const sum = featKeys.reduce((acc, fk) => acc + contrib(fk), 0);
    return { id, contribution: sum };
  });

  // Keep only reasons pushing TOWARD chosenType above config threshold
  const positiveReasons = rawByGroup
    .filter((r) => r.contribution > minPos)
    .sort((a, b) => b.contribution - a.contribution);

  const sumPositive = positiveReasons.reduce((acc, r) => acc + r.contribution, 0);

  const fitted = Boolean(weights.fitted) && Number(weights.fittedOnBalls) > 0;
  const weightsSource = formatWeightsSource(weights);
  const domainRules = evaluateDomainRules(state, language);

  if (positiveReasons.length === 0 || sumPositive <= minTotal) {
    return {
      chosenType,
      choiceProb,
      choiceProbPct: Math.round(choiceProb * 100),
      typicalChoiceOnly: true,
      topReason: null,
      modelShare: 0,
      shownAlternatives: [],
      mostlySingleFactor: false,
      alternativeMinShare: altMinShare,
      allReasons: [],
      rawContributions: rawByGroup,
      domainRules,
      weightsSource,
      fitted,
      fittedOnBalls: Number(weights.fittedOnBalls ?? 0),
      fittedOnDecisions: Number(weights.fittedOnDecisions ?? 0),
    };
  }

  const setBatterTrigger = Number(state.strikerBalls ?? 0) >= 15 ? "settled" : "scoring_fast";
  const ranked = positiveReasons.map((r) => {
    const share = r.contribution / sumPositive;
    return {
      id: r.id,
      label: getReasonLabel(r.id, level, language, { setBatterTrigger }),
      contribution: Number(r.contribution.toFixed(6)),
      probability: share,
      share,
      pct: Math.round(share * 100),
    };
  });

  const topReason = ranked[0];
  const candidateAlt = ranked[1];
  const showAlt =
    Boolean(candidateAlt) &&
    candidateAlt.share >= altMinShare &&
    topReason.share < dominantThreshold;

  const shownAlternatives = showAlt ? [candidateAlt] : [];
  const mostlySingleFactor = shownAlternatives.length === 0;

  return {
    chosenType,
    choiceProb,
    choiceProbPct: Math.round(choiceProb * 100),
    typicalChoiceOnly: false,
    topReason,
    setBatterTrigger,
    modelShare: topReason.share,
    shownAlternatives,
    mostlySingleFactor,
    alternativeMinShare: altMinShare,
    allReasons: ranked,
    rawContributions: rawByGroup,
    domainRules,
    weightsSource,
    fitted,
    fittedOnBalls: Number(weights.fittedOnBalls ?? 0),
    fittedOnDecisions: Number(weights.fittedOnDecisions ?? 0),
  };
}
