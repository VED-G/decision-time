/**
 * Hand-written fallback templates per reason, fan level (newbie/regular/nerd),
 * and language (en/hinglish). Every template strictly uses only allow-listed facts
 * and includes hedging language for inferences.
 */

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
    scoreRuns,
    wicketsDown,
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
  const altText = alt ? `${alt.label.toLowerCase()} (${alt.pct}%)` : "innings state";
  const rrrText = requiredRate.toFixed(1);

  if (level === "newbie") {
    const reasonBit = {
      matchup: `${striker} is a ${strikerHand} batter, so bringing on ${bowler}'s ${bowlerType} likely creates a tougher angle to score.`,
      phase: `In the ${phase} overs, captains probably lean toward ${bowlerType} bowling like ${bowler} to control the tempo.`,
      quota: `With bowlers capped at 4 overs each and ${bowler} having ${bowlerQuotaRemaining} left, ${captain} likely turned here to manage the quota.`,
      recent_boundaries: `After ${prevOverRuns} runs came off over ${prevOver}, ${captain} probably made a change to ${bowler} to break the scoring rhythm.`,
      set_batter: `${striker} is settled on ${strikerRuns} off ${strikerBalls} balls, so ${bowler} is likely coming on to try to force a mistake.`,
    }[topReasonId] || `${captain} likely brought on ${bowler} (${bowlerType}) to match the ${phase} phase.`;

    return `${captain} brings ${bowler} on for over ${over} with ${facts.battingTeam} at ${scoreRuns}/${wicketsDown}. ${reasonBit}`;
  }

  if (level === "regular") {
    const reasonBit = {
      matchup: `The ${strikerHand} matchup against ${striker} likely favors ${bowler} (${bowlerStyleLabel}) here (${topReasonPct}% weight).`,
      phase: `Entering over ${over} in the ${phase} phase, ${captain} probably wants ${bowler}'s ${bowlerStyleLabel} to set the pace (${topReasonPct}% weight).`,
      quota: `Quota management is likely driving this move: ${bowler} still has ${bowlerQuotaRemaining} overs left out of 4 (${topReasonPct}% weight).`,
      recent_boundaries: `Over ${prevOver} leaked ${prevOverRuns} runs (${prevOverBoundaries} boundaries), so ${captain} probably switched to ${bowler} to halt momentum (${topReasonPct}% weight).`,
      set_batter: `With ${striker} set on ${strikerRuns} (${strikerBalls} balls) and ${runsRequired} needed from ${ballsRemaining} balls, ${bowler} is likely tasked with breaking the stand (${topReasonPct}% weight).`,
    }[topReasonId];

    return `${reasonBit} Another plausible factor is ${altText}.`;
  }

  // nerd
  const reasonBit = {
    matchup: `Model inference points to batter-hand matchup (${topReasonPct}%) with ${striker} (${strikerHand}) facing ${bowler} (${bowlerStyleLabel}), and ${altText} as secondary.`,
    phase: `Innings phase (${phase}, over ${over}) is likely the primary driver (${topReasonPct}%) behind selecting ${bowlerType} (${choiceProbPct}% ${bowlerType} probability), with ${altText} next.`,
    quota: `Bowler 4-over quota constraints likely dominate (${topReasonPct}%): ${bowler} enters at ${bowlerOversAlreadyBowled}/4 overs while chasing ${runsRequired} in ${ballsRemaining} balls (RRR ${rrrText}).`,
    recent_boundaries: `Recent run bleed from over ${prevOver} (${prevOverRuns} runs, ${prevOverBoundaries} boundaries) likely triggers the switch to ${bowler} (${topReasonPct}%), ahead of ${altText}.`,
    set_batter: `Set-batter pressure (${striker} on ${strikerRuns} off ${strikerBalls}, ${wicketsDown} down, RRR ${rrrText}) probably drives ${bowler}'s recall (${topReasonPct}%), alongside ${altText}.`,
  }[topReasonId];

  return `${reasonBit} (${facts.weightsSource}.)`;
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
    scoreRuns,
    wicketsDown,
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
  const altText = alt ? `${alt.label.toLowerCase()} (${alt.pct}%)` : "match state";
  const rrrText = requiredRate.toFixed(1);

  if (level === "newbie") {
    const reasonBit = {
      matchup: `${striker} ${strikerHand} batter hain, isliye ${bowler} ki ${bowlerType} bowling shayad unhe rokne ke liye aayi hai.`,
      phase: `${phase} overs mein captain ${captain} shayad ${bowlerType} bowler ${bowler} se control chahte hain.`,
      quota: `Har bowler ko sirf 4 overs milte hain aur ${bowler} ke ${bowlerQuotaRemaining} baaki hain, isliye shayad yeh badlaav hua.`,
      recent_boundaries: `Over ${prevOver} mein ${prevOverRuns} runs aaye the, toh ${captain} ko lagta hai ki ${bowler} se flow todna zaroori hai.`,
      set_batter: `${striker} ${strikerRuns} runs par set ho chuke hain (${strikerBalls} balls), isliye ${bowler} shayad wicket nikaalne aaye hain.`,
    }[topReasonId];

    return `Over ${over} mein ${scoreRuns}/${wicketsDown} par ${captain} ne ${bowler} ko bulaya hai. ${reasonBit}`;
  }

  if (level === "regular") {
    const reasonBit = {
      matchup: `${striker} (${strikerHand}) ke khilaaf ${bowler} (${bowlerStyleLabel}) ka matchup shayad main wajah hai (${topReasonPct}%).`,
      phase: `${phase} phase ke over ${over} mein ${captain} ko lagta hai ki ${bowler} (${bowlerStyleLabel}) sahi option hain (${topReasonPct}%).`,
      quota: `4-over quota management shayad key factor hai: ${bowler} ke ${bowlerQuotaRemaining} overs baaki hain (${topReasonPct}%).`,
      recent_boundaries: `Pichle over ${prevOver} mein ${prevOverRuns} runs (${prevOverBoundaries} boundaries) pade, isliye shayad ${bowler} ko laya gaya (${topReasonPct}%).`,
      set_batter: `${striker} ${strikerRuns} (${strikerBalls} balls) par set hain aur ${ballsRemaining} balls mein ${runsRequired} chahiye, toh ${bowler} shayad breakthrough ke liye aaye (${topReasonPct}%).`,
    }[topReasonId];

    return `${reasonBit} Doosra factor ${altText} ho sakta hai.`;
  }

  // nerd
  const reasonBit = {
    matchup: `Model inference ke hisaab se ${striker} (${strikerHand}) vs ${bowler} (${bowlerStyleLabel}) matchup likely top reason hai (${topReasonPct}%), aur ${altText} secondary hai.`,
    phase: `Innings phase (${phase}, over ${over}) shayad primary driver hai (${topReasonPct}%, ${choiceProbPct}% ${bowlerType} prob), aur ${altText} agla factor lagta hai.`,
    quota: `Quota pressure (${bowler} ${bowlerOversAlreadyBowled}/4 overs) likely main wajah hai (${topReasonPct}%), jabki chase mein ${runsRequired} runs ${ballsRemaining} balls mein chahiye (RRR ${rrrText}).`,
    recent_boundaries: `Over ${prevOver} ka run bleed (${prevOverRuns} runs, ${prevOverBoundaries} boundaries) shayad ${bowler} ke change ko drive kar raha hai (${topReasonPct}%), aur ${altText} bhi relevant lagta hai.`,
    set_batter: `Set batter pressure (${striker} ${strikerRuns}/${strikerBalls}, ${wicketsDown} down, RRR ${rrrText}) likely ${bowler} ko laane ki wajah hai (${topReasonPct}%), ${altText} ke saath.`,
  }[topReasonId];

  return `${reasonBit} (${facts.weightsSource}.)`;
}

/**
 * Render deterministic template explanation for a bowling decision.
 */
export function renderTemplate(facts, level = "regular", language = "en") {
  const lvl = ["newbie", "regular", "nerd"].includes(level) ? level : "regular";
  const lang = language === "hinglish" ? "hinglish" : "en";
  return lang === "hinglish" ? hinglishTemplate(facts, lvl) : enTemplate(facts, lvl);
}

/**
 * Render demo-scripted field shuffle message (never inferred or LLM-generated).
 */
export function renderFieldShuffleText(shuffle, language = "en") {
  if (language === "hinglish") {
    return `[Demo-scripted field change] Over ${shuffle.beforeOver} se pehle: ${shuffle.title}. ${shuffle.detail}`;
  }
  return shuffle.detail;
}
