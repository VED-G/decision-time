/**
 * Builds the strict allow-listed facts payload for a decision.
 * Fixed cricket constants come from CRICKET_CONSTANTS in config.js;
 * every other number, name, and reason ID is strictly fact-based.
 */

import { CRICKET_CONSTANTS } from "./config.js";

export function buildFacts(decision, reasonResult, matchMeta = {}) {
  const over = Number(decision.over);
  const prevOver = over > 1 ? over - 1 : null;
  const reqRateNum = Number(decision.requiredRate ?? 0);
  const reqRate1 = Number(reqRateNum.toFixed(1));
  const reqRate2 = Number(reqRateNum.toFixed(2));

  const typicalChoiceOnly = Boolean(reasonResult.typicalChoiceOnly || !reasonResult.topReason);
  const topReasonPct = typicalChoiceOnly ? null : Math.round(reasonResult.topReason.share * 100);
  const choiceProbPct = Math.round(reasonResult.choiceProb * 100);
  const setBatterTrigger = Number(decision.strikerBalls ?? 0) >= 15 ? "settled" : "scoring_fast";
  const shownAlts = (reasonResult.shownAlternatives || []).map((a) => ({
    id: a.id,
    label: a.label,
    pct: Math.round(a.share * 100),
  }));

  const domainRules = reasonResult.domainRules || [];
  const allowedReasonIds = Array.from(
    new Set([
      ...(reasonResult.topReason ? [reasonResult.topReason.id] : []),
      ...shownAlts.map((a) => a.id),
      ...domainRules.map((r) => r.id),
    ])
  );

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
    ...CRICKET_CONSTANTS,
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
    decision.prevOverRuns,
    decision.prevOverBoundaries,
    topReasonPct,
    choiceProbPct,
    ...shownAlts.map((a) => a.pct),
    reasonResult.fitted ? reasonResult.fittedOnDecisions : null,
    reasonResult.fitted ? reasonResult.fittedOnBalls : null,
  ];

  if (allowedReasonIds.includes("form") && decision.recentFormMeta) {
    rawNumbers.push(
      decision.recentFormMeta.windowMatches,
      decision.recentFormMeta.bowlerRecentEcon,
      decision.recentFormMeta.strikerRecentSr
    );
  }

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
    typicalChoiceOnly,
    setBatterTrigger,
    topReasonId: reasonResult.topReason?.id || null,
    topReasonLabel: reasonResult.topReason?.label || "A typical choice here",
    topReasonPct,
    choiceProbPct,
    alternatives: shownAlts,
    mostlySingleFactor: Boolean(reasonResult.mostlySingleFactor),
    allowedReasonIds,
    conditions: decision.conditions || null,
    recentFormMeta: decision.recentFormMeta || null,
    domainRules,
    weightsSource: reasonResult.weightsSource,
    fitted: reasonResult.fitted,
    fittedOnBalls: reasonResult.fittedOnBalls,
    fittedOnDecisions: reasonResult.fittedOnDecisions,
    allowedNames,
    allowedNumbers,
    rosterNames: matchMeta.allPlayerNames || allowedNames,
    futurePlayers: decision.futurePlayers || [],
  };
}
