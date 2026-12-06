/**
 * Short, plain, grounded hand-written templates per reason, fan level, and language.
 * - Newbie: max 2 short sentences, <= 30 words, zero jargon ("first 6 overs", "left-hander").
 * - Regular: <= 45 words, zero jargon.
 * - Nerd: <= 70 words, analytical percentages & rates.
 * - Hinglish: simple everyday Roman-script Hinglish.
 */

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
    topReasonId,
    topReasonPct,
    choiceProbPct,
  } = facts;

  const alt = facts.alternatives?.[0];
  const rrrText = requiredRate.toFixed(1);

  if (level === "newbie") {
    const lines = {
      matchup: `Probably a ${bowlerType} change with ${bowler}. ${striker} is a ${strikerHand} batter, so this angle likely helps.`,
      phase: `Likely a ${bowlerType} move for ${plainStageEn(phase)}. ${captain} brings on ${bowler} in over ${over}.`,
      quota: `Probably about the 4-over bowler limit. ${bowler} still has ${bowlerQuotaRemaining} overs left.`,
      recent_boundaries: `Probably a change after ${prevOverRuns} runs came off over ${prevOver}. ${captain} tries ${bowler} now.`,
      set_batter: `${striker} is settled on ${strikerRuns} runs off ${strikerBalls} balls. ${bowler} likely comes on for a breakthrough.`,
      venue: `This ground has favoured spin more than usual. ${captain} probably brings ${bowler} on for that reason.`,
      form: `Recent form likely drives this change to ${bowler}. ${striker} is facing over ${over}.`,
    };
    return lines[topReasonId] || lines.phase;
  }

  if (level === "regular") {
    const altNote = alt ? ` ${alt.label} also likely plays a part.` : "";
    const lines = {
      matchup: `${captain} probably turns to ${bowler} (${bowlerStyleLabel}) because ${striker} is a ${strikerHand} batter.${altNote}`,
      phase: `In ${plainStageEn(phase)} at over ${over}, ${captain} likely favours ${bowlerType} with ${bowler} (${bowlerStyleLabel}).${altNote}`,
      quota: `Each bowler gets at most 4 overs, and ${bowler} still has ${bowlerQuotaRemaining} left, which likely explains this switch.${altNote}`,
      recent_boundaries: `After over ${prevOver} cost ${prevOverRuns} runs with ${prevOverBoundaries} boundaries, ${captain} probably switched to ${bowler}.${altNote}`,
      set_batter: `${striker} has ${strikerRuns} off ${strikerBalls} balls with ${runsRequired} needed in ${ballsRemaining} balls, so ${bowler} likely comes on to challenge him.${altNote}`,
      venue: `Spin numbers at this ground have been stronger than average, so ${captain} probably turns to ${bowler}.${altNote}`,
      form: `Recent economy and strike-rate form likely point toward bringing on ${bowler} against ${striker} in over ${over}.${altNote}`,
    };
    return lines[topReasonId] || lines.phase;
  }

  // nerd
  const altBit = alt ? ` Secondary factor: ${alt.label.toLowerCase()} (${alt.pct}%).` : "";
  const lines = {
    matchup: `Model inference likely attributes ${topReasonPct}% of this ${bowlerType} call (${bowler}, ${bowlerStyleLabel}) to the ${strikerHand} matchup against ${striker} in over ${over}.${altBit}`,
    phase: `Stage of the innings (${phase}, over ${over}) likely accounts for ${topReasonPct}% of the model score for ${bowlerType} (${choiceProbPct}% ${bowlerType} probability) with ${bowler}.${altBit}`,
    quota: `Bowler 4-over quota availability (${topReasonPct}%) likely drives ${bowler}'s recall at ${bowlerOversAlreadyBowled}/4 overs, defending ${runsRequired} off ${ballsRemaining} balls (RRR ${rrrText}).${altBit}`,
    recent_boundaries: `Over ${prevOver} leaked ${prevOverRuns} runs (${prevOverBoundaries} boundaries); recent boundaries likely carry ${topReasonPct}% weight in switching to ${bowler}.${altBit}`,
    set_batter: `Settled batter state (${striker} ${strikerRuns} off ${strikerBalls}, RRR ${rrrText}) likely drives ${bowler}'s entry (${topReasonPct}% factor share).${altBit}`,
    venue: `Ground spin tendency likely carries ${topReasonPct}% factor share behind ${bowler}'s selection in over ${over}.${altBit}`,
    form: `Pre-match 5-match rolling form likely carries ${topReasonPct}% factor share for bringing ${bowler} on against ${striker}.${altBit}`,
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
    topReasonId,
    topReasonPct,
    choiceProbPct,
  } = facts;

  const alt = facts.alternatives?.[0];
  const rrrText = requiredRate.toFixed(1);

  if (level === "newbie") {
    const lines = {
      matchup: `Shayad ${bowler} isliye aaye kyunki ${striker} ${strikerHand} batter hain. Unke khilaaf ${bowlerType} bowling madad kar sakti hai.`,
      phase: `Abhi ${plainStageHi(phase)} chal rahe hain. ${captain} shayad isliye ${bowler} ki ${bowlerType} bowling laaye hain.`,
      quota: `Har bowler ko sirf 4 overs milte hain. ${bowler} ke ${bowlerQuotaRemaining} overs bache hain, shayad isliye badlaav hua.`,
      recent_boundaries: `Over ${prevOver} mein ${prevOverRuns} runs aaye the. Shayad scoring rokne ke liye ${bowler} ko bulaya gaya.`,
      set_batter: `${striker} ${strikerRuns} runs par set hain (${strikerBalls} balls). Shayad wicket ke liye ${bowler} aaye hain.`,
      venue: `Is ground par spin ko zyada madad mili hai. Shayad isliye ${captain} ne ${bowler} ko bulaya.`,
      form: `Pichle matches ki form dekh kar shayad ${bowler} ko over ${over} diya gaya hai.`,
    };
    return lines[topReasonId] || lines.phase;
  }

  if (level === "regular") {
    const altNote = alt ? ` Saath hi ${alt.label.toLowerCase()} bhi wajah ho sakti hai.` : "";
    const lines = {
      matchup: `${striker} ${strikerHand} batter hain, isliye ${captain} ko lagta hai ki ${bowler} (${bowlerStyleLabel}) sahi option hain.${altNote}`,
      phase: `Over ${over} mein (${plainStageHi(phase)}), ${captain} shayad ${bowler} ki ${bowlerStyleLabel} bowling se control chahte hain.${altNote}`,
      quota: `4-over limit ke hisaab se ${bowler} ke paas ${bowlerQuotaRemaining} overs bache hain, shayad isliye unhe bulaya gaya.${altNote}`,
      recent_boundaries: `Pichle over ${prevOver} mein ${prevOverRuns} runs (${prevOverBoundaries} boundaries) pade, isliye shayad ${bowler} ko laya gaya.${altNote}`,
      set_batter: `${striker} ${strikerRuns} (${strikerBalls} balls) par set hain aur ${ballsRemaining} balls mein ${runsRequired} chahiye, toh ${bowler} shayad wicket lene aaye.${altNote}`,
      venue: `Ground ke purane spin numbers achhe rahe hain, isliye shayad ${captain} ne ${bowler} ko chuna.${altNote}`,
      form: `Haal ki form dekh kar lagta hai ki ${captain} ne ${striker} ke khilaaf ${bowler} ko laya.${altNote}`,
    };
    return lines[topReasonId] || lines.phase;
  }

  // nerd
  const altBit = alt ? ` Doosra factor: ${alt.label.toLowerCase()} (${alt.pct}%).` : "";
  const lines = {
    matchup: `Model inference mein ${striker} (${strikerHand}) vs ${bowler} (${bowlerStyleLabel}) ka factor share shayad ${topReasonPct}% hai (over ${over}).${altBit}`,
    phase: `Innings stage (${phase}, over ${over}) ka factor share ${topReasonPct}% lagta hai (${choiceProbPct}% ${bowlerType} probability, bowler ${bowler}).${altBit}`,
    quota: `4-over quota (${bowler} ${bowlerOversAlreadyBowled}/4) shayad primary driver hai (${topReasonPct}%), jabki ${runsRequired} runs ${ballsRemaining} balls mein chahiye (RRR ${rrrText}).${altBit}`,
    recent_boundaries: `Over ${prevOver} ke ${prevOverRuns} runs (${prevOverBoundaries} boundaries) ke baad recent boundaries ka share shayad ${topReasonPct}% hai (${bowler}).${altBit}`,
    set_batter: `Settled batter (${striker} ${strikerRuns}/${strikerBalls}, RRR ${rrrText}) likely ${bowler} ke change ko drive kar raha hai (${topReasonPct}%).${altBit}`,
    venue: `Ground spin tendency ka factor share shayad ${topReasonPct}% hai is over ${over} ke change mein.${altBit}`,
    form: `Pichle 5 matches ki rolling form ka factor share shayad ${topReasonPct}% hai ${bowler} ke selection mein.${altBit}`,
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
