/**
 * Pure, framework-free state helpers for routing ("/" landing vs "/#demo" app),
 * viewing modes ("key_moments" and "full_match"), pre-over decision sync,
 * and honest metric wording.
 */

import { scoreReasons } from "./reasons.js";
import { buildFacts } from "./facts.js";
import { validateExplanation } from "./validator.js";
import { renderTemplate } from "./templates.js";
import { getReasonLabel } from "./config.js";

export const VIEW_MODES = {
  KEY_MOMENTS: "key_moments",
  FULL_MATCH: "full_match",
};

export function resolveRouteFromHash(hash = "") {
  const clean = String(hash || "").trim().toLowerCase();
  if (clean === "#demo" || clean.startsWith("#demo/")) return "demo";
  if (clean === "#how" || clean.startsWith("#how/")) return "how";
  return "landing";
}

export function createInitialViewState(timeline, mode = VIEW_MODES.KEY_MOMENTS) {
  const snaps = timeline?.ballSnapshots || [];
  if (mode === VIEW_MODES.FULL_MATCH) {
    return {
      mode: VIEW_MODES.FULL_MATCH,
      ballIndex: 0,
      atDecisionPoint: true,
    };
  }
  const firstKeyIdx = snaps.findIndex((s) => s.isKeyMomentAtStart);
  return {
    mode: VIEW_MODES.KEY_MOMENTS,
    ballIndex: firstKeyIdx >= 0 ? firstKeyIdx : 0,
    atDecisionPoint: true,
  };
}

export function switchViewMode(viewState, nextMode) {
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

export function stepNextDecision(timeline, viewState) {
  const snaps = timeline?.ballSnapshots || [];
  const nextIdx = getNextDecisionBallIndex(timeline, viewState.ballIndex, viewState.mode);
  const nextSnap = snaps[nextIdx];
  const hasDecisionStart = Boolean(nextSnap?.decisionIdAtStart || nextSnap?.shuffleAtStart);
  return {
    ...viewState,
    ballIndex: nextIdx,
    atDecisionPoint: hasDecisionStart && nextIdx !== viewState.ballIndex ? true : viewState.atDecisionPoint,
  };
}

export function stepNextBall(timeline, viewState) {
  const snaps = timeline?.ballSnapshots || [];
  if (viewState.atDecisionPoint) {
    return {
      ...viewState,
      atDecisionPoint: false,
    };
  }
  if (viewState.ballIndex < snaps.length - 1) {
    return {
      ...viewState,
      ballIndex: viewState.ballIndex + 1,
      atDecisionPoint: false,
    };
  }
  return viewState;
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

export function getDisplaySnapshot(timeline, viewState) {
  const snaps = timeline?.ballSnapshots || [];
  const snap = snaps[viewState.ballIndex];
  if (!snap) return null;
  if (viewState.atDecisionPoint) {
    const activeDecision = findActiveDecision(timeline, snap, viewState.mode);
    if (activeDecision?.preOverSnapshot && activeDecision.over === snap.over) {
      return {
        ...activeDecision.preOverSnapshot,
        seq: snap.seq,
        event: null,
      };
    }
  }
  return { ...snap, isDecisionPoint: false };
}

export function buildLandingPreview(pregenerated, timeline, activeWeights, fallbackWeights) {
  const decision = timeline?.keyMoments?.[0];
  if (!decision) return null;

  const level = "regular";
  const language = "en";
  const reasonResult = scoreReasons(decision, activeWeights, fallbackWeights, { level, language });
  const facts = buildFacts(decision, reasonResult, timeline.matchMeta);
  const key = `${facts.decisionId}::${level}::${language}`;
  const pre = pregenerated?.entries?.[key];

  let text = renderTemplate(facts, level, language);
  let sourceLabel = "template";
  let valid = true;

  if (pre && pre.text) {
    const verdict = validateExplanation(
      { text: pre.text, reasons_used: pre.reasonsUsed },
      facts,
      { level }
    );
    if (verdict.ok) {
      text = verdict.text;
      sourceLabel =
        pre.provider === "groq"
          ? "pre-generated (Groq)"
          : pre.provider === "gemini"
            ? "pre-generated (Gemini)"
            : "template";
      valid = true;
    }
  }

  return {
    decisionId: facts.decisionId,
    over: decision.over,
    headline: `Start of over ${decision.over}: ${timeline.matchMeta.captain} brings on ${decision.bowler} (${decision.bowlerStyleLabel})`,
    text,
    sourceLabel,
    topReasonLabel: reasonResult.topReason
      ? getReasonLabel(reasonResult.topReason.id, level, language, {
          setBatterTrigger: facts.setBatterTrigger,
        })
      : "A typical choice here",
    topReasonPct: reasonResult.topReason ? Math.round(reasonResult.topReason.share * 100) : 0,
    valid,
  };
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

export function getDemoCardStrings(language = "en") {
  const isHi = language === "hinglish";
  return {
    language: isHi ? "hinglish" : "en",
    decisionCounter: (idx, total) => (isHi ? `Faisla ${idx} / ${total}` : `Decision ${idx} of ${total}`),
    openingSpellBody: isHi
      ? "Opening spell — abhi bowling change ki koi choice samjhane ko nahi hai."
      : "Opening spell — no bowling-change choice to explain yet.",
    openingSpellHeadline: (over, bowler, style) =>
      isHi ? `Over ${over} ki shuruat: ${bowler} opening (${style})` : `Start of over ${over}: ${bowler} opens (${style})`,
    decisionHeadline: (isAtStart, over, captain, bowler, style) =>
      isHi
        ? `${isAtStart ? `Over ${over} ki shuruat` : `Over ${over}`}: ${captain} ne ${bowler} (${style}) ko lagaya`
        : `${isAtStart ? `Start of over ${over}` : `Over ${over}`}: ${captain} brings on ${bowler} (${style})`,
    whyTitle: isHi ? "Model mein is factor ka asar" : "How much this factor mattered in the model",
    notIntentionNote: isHi
      ? "Yeh captain ke dimaag ki percentage nahi hai."
      : "This is not the chance the captain thought this.",
    altHeading: isHi ? "Doosra mumkin factor" : "Other possible factor",
    mostlySingleNote: isHi ? "Zyadatar yahi ek factor" : "Mostly this one factor",
    typicalChoiceLabel: isHi ? "Yahan ek aam choice" : "A typical choice here",
    typicalChoiceSub: isHi
      ? "Kisi ek factor ne average se zyada asar nahi dikhaya"
      : "No factor strongly favoured this type over average",
    breakItHint: isHi
      ? "Validator check karne ke liye nakli stat aur man-ghadant wajah daalta hai."
      : "Injects a fake stat & invented cause to test the validator.",
    breakItPoisonLabel: isHi ? "Nakli LLM jawaab (simulated):" : "Simulated rogue LLM output:",
    breakItVerdictLabel: isHi ? "Validator faisla:" : "Validator verdict:",
    breakItSafeLabel: isHi ? "Iski jagah dikhaya gaya safe template:" : "Safe template shown instead:",
  };
}
