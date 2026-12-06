/**
 * Tier 3 counterfactual over simulator.
 * Uses a seeded PRNG (mulberry32) and Model A ball-outcome probabilities
 * to simulate 2,000 alternative-bowler-type overs from the same pre-over state.
 * Returns ranges and a percentile — never a pass/fail verdict.
 */

export const DEFAULT_SIM_RUNS = 2000;

export function createPrng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getOutcomeDist(modelA, phase, bowlerType, strikerHand) {
  const key = `${phase}|${bowlerType}|${strikerHand}`;
  const raw =
    modelA?.cells?.[key] ||
    modelA?.phaseBaseline?.[phase] ||
    { dot: 0.32, "1": 0.36, "2": 0.07, "3": 0.01, "4": 0.12, "6": 0.06, wicket: 0.04, extra: 0.02 };

  const outcomes = modelA?.outcomes || ["dot", "1", "2", "3", "4", "6", "wicket", "extra"];
  const cdf = [];
  let acc = 0;
  for (const k of outcomes) {
    acc += Number(raw[k] ?? 0);
    cdf.push({ outcome: k, cum: acc });
  }
  if (cdf.length > 0 && acc > 0) {
    for (const item of cdf) item.cum /= acc;
    cdf[cdf.length - 1].cum = 1.0;
  }
  return cdf;
}

function sampleOutcome(cdf, rng) {
  const u = rng();
  for (const item of cdf) {
    if (u <= item.cum) return item.outcome;
  }
  return cdf[cdf.length - 1].outcome;
}

function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1))));
  return sorted[idx];
}

/**
 * Compare an actual completed over against 2,000 simulated overs of the
 * alternative bowler type (pace vs spin) in the same phase x batter-hand state.
 */
export function evaluateOverDecision(overSummary, activeWeights, seed = 2026, runs = DEFAULT_SIM_RUNS) {
  const pre = overSummary.preOverState || {};
  const phase = pre.phase || "middle";
  const actualBowlerType = overSummary.bowlerType === "spin" ? "spin" : "pace";
  const altBowlerType = actualBowlerType === "spin" ? "pace" : "spin";
  const strikerHand = pre.strikerHand === "lhb" ? "lhb" : "rhb";

  const modelA = activeWeights?.modelA || {};
  const cdf = getOutcomeDist(modelA, phase, altBowlerType, strikerHand);
  const rng = createPrng(seed);

  const simRunsArr = [];
  let simWithWicket = 0;

  for (let i = 0; i < runs; i++) {
    let legal = 0;
    let totalDeliveries = 0;
    let ovRuns = 0;
    let ovWkts = 0;

    while (legal < 6 && totalDeliveries < 14) {
      totalDeliveries += 1;
      const out = sampleOutcome(cdf, rng);
      if (out === "extra") {
        ovRuns += 1;
        // ~68% of extras in IPL data are wides/noballs (re-bowled), ~32% are byes/legbyes
        if (rng() >= 0.68) {
          legal += 1;
        }
      } else if (out === "wicket") {
        ovWkts += 1;
        legal += 1;
      } else if (out === "dot") {
        legal += 1;
      } else {
        ovRuns += Number(out);
        legal += 1;
      }
    }

    simRunsArr.push(ovRuns);
    if (ovWkts > 0) simWithWicket += 1;
  }

  simRunsArr.sort((a, b) => a - b);

  const actualRuns = Number(overSummary.actualRuns ?? 0);
  const actualWickets = Number(overSummary.actualWickets ?? 0);

  let below = 0;
  let equal = 0;
  for (const r of simRunsArr) {
    if (r < actualRuns) below += 1;
    else if (r === actualRuns) equal += 1;
  }
  const percentile = Math.round(((below + 0.5 * equal) / simRunsArr.length) * 100);

  const altRunsMin = simRunsArr[0];
  const altRunsP10 = quantile(simRunsArr, 0.1);
  const altRunsP25 = quantile(simRunsArr, 0.25);
  const altRunsMedian = quantile(simRunsArr, 0.5);
  const altRunsP75 = quantile(simRunsArr, 0.75);
  const altRunsP90 = quantile(simRunsArr, 0.9);
  const altRunsMax = simRunsArr[simRunsArr.length - 1];
  const altWicketRatePct = Math.round((simWithWicket / runs) * 100);

  const summaryText = `Compared against ${runs.toLocaleString("en-US")} simulated ${altBowlerType} overs in the ${phase} phase vs ${strikerHand.toUpperCase()} (${altRunsP10}–${altRunsP90} runs for p10–p90, median ${altRunsMedian}, wicket in ${altWicketRatePct}% of overs), this ${actualBowlerType} over's ${actualRuns} runs sits at the ${percentile}th percentile. One over is a small sample, so this shows uncertainty ranges rather than a verdict.`;

  return {
    runs,
    seed,
    phase,
    strikerHand,
    actualBowlerType,
    altBowlerType,
    actualRuns,
    actualWickets,
    altRunsMin,
    altRunsP10,
    altRunsP25,
    altRunsMedian,
    altRunsP75,
    altRunsP90,
    altRunsMax,
    altWicketRatePct,
    actualRunsPercentile: percentile,
    summaryText,
  };
}
