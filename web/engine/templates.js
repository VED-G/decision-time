/**
 * Short, plain, grounded templates using per-level, per-language plain labels.
 * Every template passes validateExplanation (caps, jargon ban, hedge, causal hooks, numbers).
 */

import { getReasonLabel } from "./config.js";

function plainStageEn(phase) {
  if (phase === "powerplay") return "the powerplay (first 6 overs)";
  if (phase === "middle") return "the middle overs";
  return "the death overs (last 5 overs)";
}

function plainStageHi(phase) {
  if (phase === "powerplay") return "pehle 6 overs (powerplay)";
  if (phase === "middle") return "beech ke overs";
  return "aakhri 5 overs (death)";
}

function enTemplate(facts, level) {
  const {
    captain,
    bowler,
    bowlerType,
    bowlerStyleLabel,
    over,
    prevOver,
    phase,
    striker,
    strikerHand,
    strikerRuns,
    strikerBalls,
    runsRequired,
    ballsRemaining,
    requiredRate,
    bowlerOversAlreadyBowled,
    bowlerQuotaRemaining,
    prevOverRuns,
    prevOverBoundaries,
    typicalChoiceOnly,
    topReasonId,
    topReasonPct,
    choiceProbPct,
  } = facts;

  if (typicalChoiceOnly || !topReasonId) {
    if (level === "newbie") {
      return `${captain} brings ${bowler} on for over ${over}. This is likely a typical choice here.`;
    }
    if (level === "regular") {
      return `${captain} turns to ${bowler} (${bowlerStyleLabel}) for over ${over}. This is probably a typical choice here.`;
    }
    return `For over ${over}, ${bowler} (${bowlerStyleLabel}) is likely a typical ${bowlerType} choice here (${choiceProbPct}% ${bowlerType} probability).`;
  }

  const alt = facts.alternatives?.[0];
  const labelCtx = { setBatterTrigger: facts.setBatterTrigger };
  const altPlain = alt ? getReasonLabel(alt.id, level, "en", labelCtx) : "";
  const rrrText = requiredRate.toFixed(1);
  const isFast = facts.setBatterTrigger === "scoring_fast";

  if (level === "newbie") {
    const setBatterLine = isFast
      ? `${striker} is scoring fast on ${strikerRuns} off ${strikerBalls} balls. ${bowler} likely comes on for a breakthrough.`
      : `${striker} is settled on ${strikerRuns} runs off ${strikerBalls} balls. ${bowler} likely comes on for a breakthrough.`;
    const lines = {
      matchup: `Probably a ${bowlerType} change with ${bowler}. ${striker} is a ${strikerHand} batter, so this angle likely helps.`,
      phase: `Likely a ${bowlerType} move for ${plainStageEn(phase)}. ${captain} brings on ${bowler} in over ${over}.`,
      quota: `Probably about the 4-over bowler limit. ${bowler} still has ${bowlerQuotaRemaining} overs left.`,
      recent_boundaries: `Probably a change after ${prevOverRuns} runs came off over ${prevOver}. ${captain} tries ${bowler} now.`,
      set_batter: setBatterLine,
      venue: `This ground has played well for spin. ${captain} probably brings ${bowler} on here.`,
      form: `Recent match form likely points to ${bowler}. ${striker} faces over ${over}.`,
      pitch: `A dry, slowing pitch likely helps spin grip and turn. ${captain} tries ${bowler} here.`,
    };
    return lines[topReasonId] || lines.phase;
  }

  if (level === "regular") {
    const altNote = altPlain ? ` The ${altPlain} likely matters too.` : "";
    const setBatterLine = isFast
      ? `${striker} is scoring quickly (${strikerRuns} off ${strikerBalls} balls) with ${runsRequired} needed in ${ballsRemaining} balls, so ${bowler} likely comes on to challenge the batter.${altNote}`
      : `${striker} is settled on ${strikerRuns} off ${strikerBalls} balls with ${runsRequired} needed in ${ballsRemaining} balls, so ${bowler} likely comes on to challenge the batter.${altNote}`;
    const lines = {
      matchup: `${captain} probably turns to ${bowler} (${bowlerStyleLabel}) because ${striker} is a ${strikerHand} batter.${altNote}`,
      phase: `In ${plainStageEn(phase)} at over ${over}, ${captain} likely favours ${bowlerType} with ${bowler} (${bowlerStyleLabel}).${altNote}`,
      quota: `Each bowler gets at most 4 overs, and ${bowler} still has ${bowlerQuotaRemaining} left, which likely explains this switch.${altNote}`,
      recent_boundaries: `After over ${prevOver} cost ${prevOverRuns} runs with ${prevOverBoundaries} boundaries, ${captain} probably switched to ${bowler}.${altNote}`,
      set_batter: setBatterLine,
      venue: `How this ground has played for spin likely points to ${bowler} here.${altNote}`,
      form: `Recent 5-match economy and strike-rate form likely point toward bringing on ${bowler} against ${striker}.${altNote}`,
      pitch: `A dry, slowing surface likely helps spin grip and turn, so ${captain} probably brings on ${bowler}.${altNote}`,
    };
    return lines[topReasonId] || lines.phase;
  }

  const topLabel = getReasonLabel(topReasonId, "nerd", "en", labelCtx);
  const altBit = alt ? ` Secondary factor: ${altPlain} (${alt.pct}%).` : "";
  const setBatterNerd = isFast
    ? `The ${topLabel} (${striker} ${strikerRuns} off ${strikerBalls}, RRR ${rrrText}) likely drives ${bowler}'s entry (${topReasonPct}% share).${altBit}`
    : `The ${topLabel} (${striker} ${strikerRuns} off ${strikerBalls}, RRR ${rrrText}) likely drives ${bowler}'s entry (${topReasonPct}% share).${altBit}`;
  const lines = {
    matchup: `Model inference likely attributes ${topReasonPct}% of this ${bowlerType} call (${bowler}, ${bowlerStyleLabel}) to ${topLabel} against ${striker} (${strikerHand}) in over ${over}.${altBit}`,
    phase: `The ${topLabel} (${phase}, over ${over}) likely accounts for ${topReasonPct}% of the positive model score for ${bowlerType} (${choiceProbPct}% ${bowlerType} probability) with ${bowler}.${altBit}`,
    quota: `The ${topLabel} (${topReasonPct}%) likely drives ${bowler}'s recall at ${bowlerOversAlreadyBowled}/4 overs, defending ${runsRequired} off ${ballsRemaining} balls (RRR ${rrrText}).${altBit}`,
    recent_boundaries: `Over ${prevOver} leaked ${prevOverRuns} runs (${prevOverBoundaries} boundaries); ${topLabel} likely carries ${topReasonPct}% share in switching to ${bowler}.${altBit}`,
    set_batter: setBatterNerd,
    venue: `The ${topLabel} likely carries ${topReasonPct}% share behind ${bowler}'s selection in over ${over}.${altBit}`,
    form: `Pre-match ${topLabel} likely carries ${topReasonPct}% share for bringing ${bowler} on against ${striker}.${altBit}`,
    pitch: `By domain assumption (not fitted), a dry, slowing pitch likely aids grip and turn for ${bowler} in over ${over}.${altBit}`,
  };
  return lines[topReasonId] || lines.phase;
}

function hinglishTemplate(facts, level) {
  const {
    captain,
    bowler,
    bowlerType,
    bowlerStyleLabel,
    over,
    prevOver,
    phase,
    striker,
    strikerHand,
    strikerRuns,
    strikerBalls,
    runsRequired,
    ballsRemaining,
    requiredRate,
    bowlerOversAlreadyBowled,
    bowlerQuotaRemaining,
    prevOverRuns,
    prevOverBoundaries,
    typicalChoiceOnly,
    topReasonId,
    topReasonPct,
    choiceProbPct,
  } = facts;

  if (typicalChoiceOnly || !topReasonId) {
    if (level === "newbie") {
      return `Over ${over} mein ${captain} ne ${bowler} ko bulaya hai. Yahan yeh shayad ek aam choice hai.`;
    }
    if (level === "regular") {
      return `Over ${over} mein ${captain} ne ${bowler} (${bowlerStyleLabel}) ko chuna hai. Lagta hai yeh yahan aam choice hai.`;
    }
    return `Over ${over} mein ${bowler} (${bowlerStyleLabel}) shayad ek typical ${bowlerType} choice hai (${choiceProbPct}% ${bowlerType} probability).`;
  }

  const alt = facts.alternatives?.[0];
  const labelCtx = { setBatterTrigger: facts.setBatterTrigger };
  const altPlain = alt ? getReasonLabel(alt.id, level, "hinglish", labelCtx) : "";
  const rrrText = requiredRate.toFixed(1);
  const isFast = facts.setBatterTrigger === "scoring_fast";

  if (level === "newbie") {
    const setBatterLine = isFast
      ? `${striker} tez khel rahe hain (${strikerRuns} runs, ${strikerBalls} balls). Shayad wicket lene ke liye ${bowler} aaye hain.`
      : `${striker} ${strikerRuns} runs par set hain (${strikerBalls} balls). Shayad wicket lene ke liye ${bowler} aaye hain.`;
    const lines = {
      matchup: `Shayad ${bowler} isliye aaye kyunki ${striker} ${strikerHand} batter hain. Unke khilaaf ${bowlerType} bowling madad kar sakti hai.`,
      phase: `Abhi ${plainStageHi(phase)} hain, isliye ${captain} shayad ${bowler} ki ${bowlerType} bowling laaye hain.`,
      quota: `Har bowler ko 4 overs milte hain, aur ${bowler} ke ${bowlerQuotaRemaining} overs bache hain, shayad isliye badlaav hua.`,
      recent_boundaries: `Shayad ${bowler} ko isliye bulaya kyunki over ${prevOver} mein ${prevOverRuns} runs aaye the.`,
      set_batter: setBatterLine,
      venue: `Is ground par spin ka record achha raha hai, isliye shayad ${captain} ne ${bowler} ko bulaya.`,
      form: `Pichle 5 matches ki form dekh kar shayad ${bowler} ko over ${over} diya gaya hai.`,
      pitch: `Sukhi aur dheemi pitch par spin ko grip aur ghumav milta hai, isliye shayad ${bowler} aaye.`,
    };
    return lines[topReasonId] || lines.phase;
  }

  if (level === "regular") {
    const altNote = altPlain ? ` Saath hi ${altPlain} bhi wajah ho sakti hai.` : "";
    const setBatterLine = isFast
      ? `${striker} tez runs bana rahe hain (${strikerRuns}, ${strikerBalls} balls) aur ${ballsRemaining} balls mein ${runsRequired} chahiye, toh ${bowler} shayad wicket lene aaye.${altNote}`
      : `${striker} ${strikerRuns} (${strikerBalls} balls) par set hain aur ${ballsRemaining} balls mein ${runsRequired} chahiye, toh ${bowler} shayad wicket lene aaye.${altNote}`;
    const lines = {
      matchup: `${striker} ${strikerHand} batter hain, isliye ${captain} ko lagta hai ki ${bowler} (${bowlerStyleLabel}) sahi option hain.${altNote}`,
      phase: `Over ${over} mein (${plainStageHi(phase)}), ${captain} shayad ${bowler} ki ${bowlerStyleLabel} bowling se control chahte hain.${altNote}`,
      quota: `4-over limit ke hisaab se ${bowler} ke paas ${bowlerQuotaRemaining} overs bache hain, shayad isliye unhe bulaya gaya.${altNote}`,
      recent_boundaries: `Pichle over ${prevOver} mein ${prevOverRuns} runs (${prevOverBoundaries} boundaries) pade, isliye shayad ${bowler} ko laya gaya.${altNote}`,
      set_batter: setBatterLine,
      venue: `Is ground par spin ka record achha raha hai, isliye shayad ${captain} ne ${bowler} ko chuna.${altNote}`,
      form: `Pichle 5 matches ki form dekh kar lagta hai ki ${captain} ne ${striker} ke khilaaf ${bowler} ko laya.${altNote}`,
      pitch: `Sukhi, dheemi surface par grip aur turn mil sakta hai, isliye shayad ${captain} ne ${bowler} ko bulaya.${altNote}`,
    };
    return lines[topReasonId] || lines.phase;
  }

  const topLabel = getReasonLabel(topReasonId, "nerd", "hinglish", labelCtx);
  const altBit = alt ? ` Doosra factor: ${altPlain} (${alt.pct}%).` : "";
  const setBatterNerd = isFast
    ? `${topLabel} (${striker} ${strikerRuns}/${strikerBalls}, RRR ${rrrText}) likely ${bowler} ke change ko drive kar raha hai (${topReasonPct}%).${altBit}`
    : `Settled batter (${striker} ${strikerRuns}/${strikerBalls}, RRR ${rrrText}) likely ${bowler} ke change ko drive kar raha hai (${topReasonPct}%).${altBit}`;
  const lines = {
    matchup: `Model inference mein ${striker} (${strikerHand}) vs ${bowler} (${bowlerStyleLabel}) ka ${topLabel} share shayad ${topReasonPct}% hai (over ${over}).${altBit}`,
    phase: `Innings (${phase}, over ${over}) mein ${topLabel} ka share ${topReasonPct}% lagta hai (${choiceProbPct}% ${bowlerType} probability, bowler ${bowler}).${altBit}`,
    quota: `4-over quota (${bowler} ${bowlerOversAlreadyBowled}/4) shayad primary driver hai (${topReasonPct}%), jabki ${runsRequired} runs ${ballsRemaining} balls mein chahiye (RRR ${rrrText}).${altBit}`,
    recent_boundaries: `Over ${prevOver} ke ${prevOverRuns} runs (${prevOverBoundaries} boundaries) ke baad ${topLabel} ka share shayad ${topReasonPct}% hai (${bowler}).${altBit}`,
    set_batter: setBatterNerd,
    venue: `Ground ke ${topLabel} ka share shayad ${topReasonPct}% hai is over ${over} ke change mein.${altBit}`,
    form: `Pichle 5 matches ki ${topLabel} ka share shayad ${topReasonPct}% hai ${bowler} ke selection mein.${altBit}`,
    pitch: `Domain assumption (not fitted) ke hisaab se sukhi, dheemi pitch par ${bowler} ko shayad grip aur turn mil sakta hai (over ${over}).${altBit}`,
  };
  return lines[topReasonId] || lines.phase;
}

export function renderTemplate(facts, level = "regular", language = "en") {
  const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
  const lang = language === "hinglish" ? "hinglish" : "en";
  return lang === "hinglish" ? hinglishTemplate(facts, lvl) : enTemplate(facts, lvl);
}

export function renderFieldShuffleText(shuffle, language = "en") {
  if (language === "hinglish") {
    return `Over ${shuffle.beforeOver} se pehle (scripted): ${shuffle.title}. ${shuffle.detail}`;
  }
  return shuffle.detail;
}
