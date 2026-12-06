/**
 * Pure, framework-free state helpers for the two viewing modes
 * ("key_moments" and "full_match") and honest metric wording.
 */

export const VIEW_MODES = {
  KEY_MOMENTS: "key_moments",
  FULL_MATCH: "full_match",
};

export function createInitialViewState(timeline) {
  const snaps = timeline?.ballSnapshots || [];
  const firstKeyIdx = snaps.findIndex((s) => s.isKeyMomentAtStart);
  return {
    mode: VIEW_MODES.KEY_MOMENTS,
    ballIndex: firstKeyIdx >= 0 ? firstKeyIdx : 0,
  };
}

export function switchViewMode(viewState, nextMode) {
  // Switching modes never resets the current playback position unexpectedly.
  const validMode =
    nextMode === VIEW_MODES.FULL_MATCH ? VIEW_MODES.FULL_MATCH : VIEW_MODES.KEY_MOMENTS;
  return {
    ...viewState,
    mode: validMode,
  };
}

export function getNextDecisionBallIndex(timeline, currentBallIndex, mode) {
  const snaps = timeline?.ballSnapshots || [];
  for (let i = currentBallIndex + 1; i < snaps.length; i++) {
    const s = snaps[i];
    if (mode === VIEW_MODES.KEY_MOMENTS) {
      if (s.isKeyMomentAtStart) return i;
    } else {
      if (s.decisionIdAtStart || s.shuffleAtStart) return i;
    }
  }
  return snaps.length - 1;
}

export function findActiveDecision(timeline, snap, mode) {
  if (!snap || !timeline?.decisions) return null;
  let latest = null;
  for (const d of timeline.decisions) {
    if (d.beforeSeq <= snap.seq) {
      if (mode === VIEW_MODES.KEY_MOMENTS) {
        if (d.isKeyMoment || d.decisionType === "field_shuffle") {
          latest = d;
        }
      } else {
        latest = d;
      }
    }
  }
  return latest;
}

export function getHonestMetricSummary(metrics) {
  const mb = metrics?.modelB;
  if (!mb || typeof mb.testLogLoss !== "number" || typeof mb.baselineLogLoss !== "number") {
    return {
      hasMetrics: false,
      relativeImprovementPct: 0,
      headline: "Not fitted yet (Tier 1 demo assumptions active).",
    };
  }
  const relPct =
    mb.baselineLogLoss > 0
      ? ((mb.baselineLogLoss - mb.testLogLoss) / mb.baselineLogLoss) * 100
      : 0;

  if (relPct < 1.0) {
    return {
      hasMetrics: true,
      relativeImprovementPct: relPct,
      headline: "Phase explains almost all of this choice. Other factors added little on held-out data.",
    };
  }
  return {
    hasMetrics: true,
    relativeImprovementPct: relPct,
    headline: `Held-out log-loss improved by ${relPct.toFixed(2)}% over the phase-only baseline.`,
  };
}
