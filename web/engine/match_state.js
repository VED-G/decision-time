/**
 * Plain ball-by-ball match state processor.
 * Consumes standard ball events (so any compatible feed can be mapped to it)
 * and computes pre-over decision states and post-over summaries.
 */

export function getPhase(over1Based) {
  if (over1Based <= 6) return "powerplay";
  if (over1Based <= 15) return "middle";
  return "death";
}

function getPlayerInfo(players, name) {
  return (
    players?.[name] || {
      name,
      battingHand: "rhb",
      bowlingType: "pace",
      bowlingStyleLabel: "unknown",
    }
  );
}

/**
 * Process a match JSON into a timeline of ball states, bowling decisions,
 * scripted field shuffles, and completed-over summaries.
 */
export function buildMatchTimeline(match) {
  const events = match.events || [];
  const players = match.players || {};
  const oversLimit = Number(match.oversLimit ?? 20);
  const target = Number(match.target ?? 0);
  const totalBalls = oversLimit * 6;

  // Determine first over each batter appears (for future-leakage detection)
  const batterFirstOver = {};
  const bowlerFirstOver = {};
  for (const ev of events) {
    if (batterFirstOver[ev.batter] === undefined) batterFirstOver[ev.batter] = ev.over;
    if (batterFirstOver[ev.nonStriker] === undefined) batterFirstOver[ev.nonStriker] = ev.over;
    if (bowlerFirstOver[ev.bowler] === undefined) bowlerFirstOver[ev.bowler] = ev.over;
  }

  const allPlayerNames = Array.from(
    new Set([
      ...Object.keys(players),
      ...events.map((e) => e.batter),
      ...events.map((e) => e.nonStriker),
      ...events.map((e) => e.bowler),
      match.teams?.batting?.name,
      match.teams?.bowling?.name,
      match.teams?.bowling?.captain,
    ].filter(Boolean))
  );

  // Group events by 1-based over
  const eventsByOver = new Map();
  for (const ev of events) {
    if (!eventsByOver.has(ev.over)) eventsByOver.set(ev.over, []);
    eventsByOver.get(ev.over).push(ev);
  }

  const bowlerOvers = {};
  for (const p of Object.values(players)) {
    if (p.bowlingType === "pace" || p.bowlingType === "spin") {
      bowlerOvers[p.name] = 0;
    }
  }

  const batterStats = {};
  const ensureBatter = (name) => {
    if (!batterStats[name]) batterStats[name] = { runs: 0, balls: 0, fours: 0, sixes: 0 };
    return batterStats[name];
  };

  let scoreRuns = 0;
  let wicketsDown = 0;
  let legalBalls = 0;
  let prevOverRuns = 0;
  let prevOverBoundaries = 0;
  let prevOverBowler = null;
  let prevPrevOverBowler = null;
  let prevMaxedType = null;

  const decisions = [];
  const overSummaries = [];
  const ballSnapshots = [];

  const shufflesByOver = new Map();
  for (const sh of match.scriptedFieldShuffles || []) {
    shufflesByOver.set(sh.beforeOver, sh);
  }

  const maxOver = Math.max(...Array.from(eventsByOver.keys()));

  for (let over = 1; over <= maxOver; over++) {
    const overEvents = eventsByOver.get(over) || [];
    if (overEvents.length === 0) continue;

    const firstEv = overEvents[0];
    const bowler = firstEv.bowler;
    const bowlerInfo = getPlayerInfo(players, bowler);
    const striker = firstEv.batter;
    const nonStriker = firstEv.nonStriker;
    const strikerInfo = getPlayerInfo(players, striker);
    const strikerStat = ensureBatter(striker);

    const bowlerOversAlreadyBowled = bowlerOvers[bowler] || 0;
    const bowlerQuotaRemaining = Math.max(0, 4 - bowlerOversAlreadyBowled);

    // Remaining overs by type across available bowlers in squad
    let paceOversRemaining = 0;
    let spinOversRemaining = 0;
    let sameTypeExhaustedCount = 0;
    for (const [name, used] of Object.entries(bowlerOvers)) {
      const info = getPlayerInfo(players, name);
      const rem = Math.max(0, 4 - used);
      if (info.bowlingType === "pace") paceOversRemaining += rem;
      else if (info.bowlingType === "spin") spinOversRemaining += rem;
      if (info.bowlingType === bowlerInfo.bowlingType && used >= 4) {
        sameTypeExhaustedCount += 1;
      }
    }

    const ballsRemaining = Math.max(0, totalBalls - legalBalls);
    const runsRequired = target > 0 ? Math.max(0, target - scoreRuns) : 0;
    const requiredRate = ballsRemaining > 0 ? (runsRequired * 6) / ballsRemaining : 0;
    const phase = getPhase(over);

    // Detect whether this over is a notable captaincy bowling decision (~10 per match):
    // Opening bowlers (overs 1-2), bowler type switch, or bringing on a fresh bowler (not continuing the 2-bowler pair).
    const prevType = prevOverBowler ? getPlayerInfo(players, prevOverBowler).bowlingType : null;
    const isBowlingDecision =
      over <= 2 ||
      bowlerInfo.bowlingType !== prevType ||
      (prevPrevOverBowler !== null && bowler !== prevPrevOverBowler);

    const futurePlayers = allPlayerNames.filter((name) => {
      const bf = batterFirstOver[name];
      const wf = bowlerFirstOver[name];
      return (bf !== undefined && bf > over) || (wf !== undefined && wf > over);
    });

    const shuffle = shufflesByOver.get(over) || null;
    if (shuffle) {
      decisions.push({
        id: shuffle.id,
        decisionType: "field_shuffle",
        source: "demo-scripted",
        over,
        beforeSeq: firstEv.seq,
        title: shuffle.title,
        detail: shuffle.detail,
        phase,
      });
    }

    let overDecisionId = null;
    if (isBowlingDecision) {
      overDecisionId = `bowl-over-${over}`;
      decisions.push({
        id: overDecisionId,
        decisionType: "bowling_change",
        over,
        beforeSeq: firstEv.seq,
        innings: match.innings ?? 2,
        phase,
        bowler,
        bowlerType: bowlerInfo.bowlingType,
        bowlerStyleLabel: bowlerInfo.bowlingStyleLabel,
        bowlerOversAlreadyBowled,
        bowlerQuotaRemaining,
        paceOversRemaining,
        spinOversRemaining,
        sameTypeExhaustedCount,
        prevSameTypeMaxed: prevMaxedType === bowlerInfo.bowlingType || (prevMaxedType !== null && bowlerQuotaRemaining > 0),
        striker,
        strikerHand: strikerInfo.battingHand,
        strikerRuns: strikerStat.runs,
        strikerBalls: strikerStat.balls,
        nonStriker,
        scoreRuns,
        wicketsDown,
        target,
        runsRequired,
        ballsRemaining,
        requiredRate,
        prevOverRuns,
        prevOverBoundaries,
        prevOverBowler,
        futurePlayers,
      });
    }

    // Now advance through balls of the over
    let thisOverRuns = 0;
    let thisOverWickets = 0;
    let thisOverBoundaries = 0;
    const preOverState = {
      over,
      phase,
      bowler,
      bowlerType: bowlerInfo.bowlingType,
      strikerHand: strikerInfo.battingHand,
      scoreRuns,
      wicketsDown,
      runsRequired,
      ballsRemaining,
    };

    for (const ev of overEvents) {
      const bStat = ensureBatter(ev.batter);
      const totalBallRuns = Number(ev.runsBatter || 0) + Number(ev.runsExtras || 0);
      scoreRuns += totalBallRuns;
      thisOverRuns += totalBallRuns;

      if (ev.extraType !== "wide") {
        bStat.balls += 1;
      }
      bStat.runs += Number(ev.runsBatter || 0);
      if (ev.runsBatter === 4) {
        bStat.fours += 1;
        thisOverBoundaries += 1;
      } else if (ev.runsBatter === 6) {
        bStat.sixes += 1;
        thisOverBoundaries += 1;
      }

      if (ev.isLegal !== false && ev.extraType !== "wide" && ev.extraType !== "noball") {
        legalBalls += 1;
      }
      if (ev.isWicket) {
        wicketsDown += 1;
        thisOverWickets += 1;
      }

      const remBallsNow = Math.max(0, totalBalls - legalBalls);
      const reqRunsNow = target > 0 ? Math.max(0, target - scoreRuns) : 0;
      const rrrNow = remBallsNow > 0 ? (reqRunsNow * 6) / remBallsNow : 0;

      ballSnapshots.push({
        seq: ev.seq,
        over,
        ball: ev.ball,
        isLegal: ev.isLegal !== false,
        event: ev,
        scoreRuns,
        wicketsDown,
        legalBalls,
        oversDisplay: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
        runsRequired: reqRunsNow,
        ballsRemaining: remBallsNow,
        requiredRate: Number(rrrNow.toFixed(2)),
        phase: getPhase(over),
        striker: ev.batter,
        strikerStats: { ...ensureBatter(ev.batter) },
        nonStriker: ev.nonStriker,
        nonStrikerStats: { ...ensureBatter(ev.nonStriker) },
        bowler: ev.bowler,
        bowlerType: bowlerInfo.bowlingType,
        bowlerOversCompleted: bowlerOvers[bowler] || 0,
        decisionIdAtStart: overDecisionId,
        shuffleAtStart: shuffle ? shuffle.id : null,
      });
    }

    bowlerOvers[bowler] = (bowlerOvers[bowler] || 0) + 1;
    prevMaxedType = bowlerOvers[bowler] >= 4 ? bowlerInfo.bowlingType : null;
    prevPrevOverBowler = prevOverBowler;
    prevOverBowler = bowler;
    prevOverRuns = thisOverRuns;
    prevOverBoundaries = thisOverBoundaries;

    overSummaries.push({
      over,
      afterSeq: overEvents[overEvents.length - 1].seq,
      decisionId: overDecisionId,
      preOverState,
      actualRuns: thisOverRuns,
      actualWickets: thisOverWickets,
      actualBoundaries: thisOverBoundaries,
      bowler,
      bowlerType: bowlerInfo.bowlingType,
    });
  }

  return {
    matchMeta: {
      matchId: match.matchId,
      title: match.title,
      simulated: Boolean(match.simulated),
      innings: match.innings ?? 2,
      oversLimit,
      target,
      battingTeam: match.teams?.batting?.name || "Batting Team",
      battingShort: match.teams?.batting?.short || "BAT",
      bowlingTeam: match.teams?.bowling?.name || "Bowling Team",
      bowlingShort: match.teams?.bowling?.short || "BWL",
      captain: match.teams?.bowling?.captain || "Captain",
      allPlayerNames,
    },
    decisions,
    overSummaries,
    ballSnapshots,
  };
}
