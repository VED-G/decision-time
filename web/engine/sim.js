/**
 * Tier 3 counterfactual over simulator.
 * Uses a seeded PRNG (mulberry32) and Model A ball-outcome probabilities
 * to simulate 2,000 alternative-bowler-type overs from the same pre-over state.
 * Returns ranges and a percentile — never a pass/fail verdict.
 */

export const DEFAULT_SIM_RUNS = 2000;

export function formatEnglishOrdinal(n) {
  const num = Math.trunc(Number(n));
  const abs = Math.abs(num);
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = abs % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
}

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

  const percentileOrd = formatEnglishOrdinal(percentile);
  const summaryText = `Compared against ${runs.toLocaleString("en-US")} simulated ${altBowlerType} overs in the ${phase} phase vs ${strikerHand.toUpperCase()} (${altRunsP10}–${altRunsP90} runs for p10–p90, median ${altRunsMedian}, wicket in ${altWicketRatePct}% of overs), this ${actualBowlerType} over's ${actualRuns} runs sits at the ${percentileOrd} percentile. One over is a small sample, so this shows uncertainty ranges rather than a verdict.`;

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

export function formatSimSummary(simResult, level = "regular", language = "en") {
  const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
  const lang = language === "hinglish" ? "hinglish" : "en";
  const runsFmt = simResult.runs.toLocaleString("en-US");

  if (lang === "hinglish") {
    if (lvl === "newbie") {
      return `${runsFmt} nakli ${simResult.altBowlerType} overs se compare karne par (${simResult.altRunsP10}–${simResult.altRunsP90} runs aam range), is ${simResult.actualBowlerType} over ke ${simResult.actualRuns} runs ${simResult.actualRunsPercentile} percentile par hain. Ek over chhota sample hai, isliye yeh pakka faisla nahi hai.`;
    }
    if (lvl === "regular") {
      return `${runsFmt} nakli ${simResult.altBowlerType} overs mein ${simResult.strikerHand.toUpperCase()} batter ke khilaaf aam range ${simResult.altRunsP10}–${simResult.altRunsP90} runs (median ${simResult.altRunsMedian}, ${simResult.altWicketRatePct}% overs mein wicket) rahi; is ${simResult.actualBowlerType} over ke ${simResult.actualRuns} runs ${simResult.actualRunsPercentile} percentile par hain. Ek over chhota sample hai, isliye yeh sirf range hai, pakka faisla nahi.`;
    }
    return `${runsFmt} nakli ${simResult.altBowlerType} overs (${simResult.phase}, ${simResult.strikerHand.toUpperCase()} ke khilaaf) mein p10–p90 ${simResult.altRunsP10}–${simResult.altRunsP90} runs, median ${simResult.altRunsMedian} aur ${simResult.altWicketRatePct}% overs mein wicket aaya; is ${simResult.actualBowlerType} over ke ${simResult.actualRuns} runs ${simResult.actualRunsPercentile} percentile par hain. Ek over chhota sample hai, isliye yeh sirf andaza hai.`;
  }

  const pctOrd = formatEnglishOrdinal(simResult.actualRunsPercentile);
  if (lvl === "newbie") {
    return `Compared against ${runsFmt} simulated ${simResult.altBowlerType} overs (${simResult.altRunsP10}–${simResult.altRunsP90} runs usual range), this ${simResult.actualBowlerType} over's ${simResult.actualRuns} runs sits at the ${pctOrd} percentile. One over is a small sample, so this shows ranges rather than a verdict.`;
  }
  return simResult.summaryText;
}

export function renderOutcomeCardView(overSummary, simResult, level = "regular", language = "en") {
  const lang = language === "hinglish" ? "hinglish" : "en";
  const runsFmt = simResult.runs.toLocaleString("en-US");
  const actualRuns = overSummary.actualRuns;
  const actualWickets = overSummary.actualWickets;

  if (lang === "hinglish") {
    return {
      badge: "Kya yeh kaam aaya?",
      smallSampleNote: "Ek over chhota sample hai",
      headline: `Over ${overSummary.over} khatam: ${overSummary.bowler} ne ${actualRuns} runs diye, ${actualWickets} wicket`,
      body: formatSimSummary(simResult, level, "hinglish"),
      tiles: [
        { label: "Asli over", value: `${actualRuns} runs, ${actualWickets} wicket` },
        {
          label: `Doosra (${simResult.altBowlerType}) p10–p90`,
          value: `${simResult.altRunsP10}–${simResult.altRunsP90} runs (min ${simResult.altRunsMin}, max ${simResult.altRunsMax})`,
        },
        {
          label: "Percentile",
          value: `${simResult.actualRunsPercentile} percentile (${runsFmt} nakli overs mein se)`,
        },
      ],
    };
  }

  const pctOrd = formatEnglishOrdinal(simResult.actualRunsPercentile);
  return {
    badge: "Did it work?",
    smallSampleNote: "One over is a small sample",
    headline: `End of Over ${overSummary.over}: ${overSummary.bowler} conceded ${actualRuns} run${actualRuns === 1 ? "" : "s"}, ${actualWickets} wicket${actualWickets === 1 ? "" : "s"}`,
    body: formatSimSummary(simResult, level, "en"),
    tiles: [
      { label: "Actual over", value: `${actualRuns} runs, ${actualWickets} wkt` },
      {
        label: `Alt (${simResult.altBowlerType}) p10–p90`,
        value: `${simResult.altRunsP10}–${simResult.altRunsP90} runs (min ${simResult.altRunsMin}, max ${simResult.altRunsMax})`,
      },
      {
        label: "Percentile",
        value: `${pctOrd} percentile (of ${runsFmt} simulated overs)`,
      },
    ],
  };
}
