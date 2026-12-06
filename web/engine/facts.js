/**
 * Builds the strict allow-listed facts payload for a decision.
 * Every number, name, and label allowed in LLM explanations comes from here.
 */

export function buildFacts(decision, reasonResult, matchMeta = {}) {
  const over = Number(decision.over);
  const prevOver = over > 1 ? over - 1 : null;
  const reqRateNum = Number(decision.requiredRate ?? 0);
  const reqRate1 = Number(reqRateNum.toFixed(1));
  const reqRate2 = Number(reqRateNum.toFixed(2));

  const topReasonPct = Math.round(reasonResult.topReason.probability * 100);
  const choiceProbPct = Math.round(reasonResult.choiceProb * 100);
  const alt1Pct = Math.round(reasonResult.alternatives[0].probability * 100);
  const alt2Pct = Math.round(reasonResult.alternatives[1].probability * 100);

  const allowedNames = Array.from(
    new Set(
      [
        matchMeta.battingTeam,
        matchMeta.bowlingTeam,
        matchMeta.captain,
        decision.bowler,
        decision.prevOverBowler,
        decision.striker,
        decision.nonStriker,
      ].filter(Boolean)
    )
  );

  const rawNumbers = [
    over,
    prevOver,
    decision.innings,
    decision.scoreRuns,
    decision.wicketsDown,
    decision.target,
    decision.runsRequired,
    decision.ballsRemaining,
    reqRate1,
    reqRate2,
    Math.round(reqRateNum),
    decision.strikerRuns,
    decision.strikerBalls,
    decision.bowlerOversAlreadyBowled,
    decision.bowlerQuotaRemaining,
    4, // T20 4-over quota limit
    decision.prevOverRuns,
    decision.prevOverBoundaries,
    topReasonPct,
    choiceProbPct,
    alt1Pct,
    alt2Pct,
    reasonResult.fitted ? reasonResult.fittedOnBalls : null,
  ];

  const allowedNumbers = Array.from(
    new Set(
      rawNumbers
        .filter((n) => n !== null && n !== undefined && Number.isFinite(Number(n)))
        .map((n) => Number(n))
    )
  );

  return {
    decisionId: decision.id,
    decisionType: decision.decisionType || "bowling_change",
    over,
    prevOver,
    innings: Number(decision.innings ?? 2),
    phase: decision.phase,
    battingTeam: matchMeta.battingTeam || "Batting Team",
    bowlingTeam: matchMeta.bowlingTeam || "Bowling Team",
    captain: matchMeta.captain || "Captain",
    bowler: decision.bowler,
    bowlerType: decision.bowlerType,
    bowlerStyleLabel: decision.bowlerStyleLabel,
    bowlerOversAlreadyBowled: Number(decision.bowlerOversAlreadyBowled ?? 0),
    bowlerQuotaRemaining: Number(decision.bowlerQuotaRemaining ?? 4),
    striker: decision.striker,
    strikerHand: decision.strikerHand === "lhb" ? "left-handed" : "right-handed",
    strikerHandCode: decision.strikerHand,
    strikerRuns: Number(decision.strikerRuns ?? 0),
    strikerBalls: Number(decision.strikerBalls ?? 0),
    nonStriker: decision.nonStriker,
    scoreRuns: Number(decision.scoreRuns ?? 0),
    wicketsDown: Number(decision.wicketsDown ?? 0),
    target: Number(decision.target ?? 0),
    runsRequired: Number(decision.runsRequired ?? 0),
    ballsRemaining: Number(decision.ballsRemaining ?? 0),
    requiredRate: reqRate2,
    prevOverRuns: Number(decision.prevOverRuns ?? 0),
    prevOverBoundaries: Number(decision.prevOverBoundaries ?? 0),
    prevOverBowler: decision.prevOverBowler || null,
    topReasonId: reasonResult.topReason.id,
    topReasonLabel: reasonResult.topReason.label,
    topReasonPct,
    choiceProbPct,
    alternatives: reasonResult.alternatives.map((a) => ({
      id: a.id,
      label: a.label,
      pct: Math.round(a.probability * 100),
    })),
    weightsSource: reasonResult.weightsSource,
    fitted: reasonResult.fitted,
    fittedOnBalls: reasonResult.fittedOnBalls,
    allowedNames,
    allowedNumbers,
    rosterNames: matchMeta.allPlayerNames || allowedNames,
    futurePlayers: decision.futurePlayers || [],
  };
}
