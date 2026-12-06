import { buildMatchTimeline } from "./engine/match_state.js";
import { isValidWeights, scoreReasons } from "./engine/reasons.js";
import { buildFacts } from "./engine/facts.js";
import { validateExplanation } from "./engine/validator.js";
import { renderFieldShuffleText, renderTemplate } from "./engine/templates.js";
import { evaluateOverDecision } from "./engine/sim.js";
import { getReasonLabel } from "./engine/config.js";
import {
  VIEW_MODES,
  buildLandingPreview,
  createInitialViewState,
  findActiveDecision,
  getDisplaySnapshot,
  getHonestMetricSummary,
  resolveRouteFromHash,
  stepNextBall,
  stepNextDecision,
  switchViewMode,
} from "./engine/ui_controller.js";

const state = {
  timeline: null,
  activeWeights: null,
  fallbackWeights: null,
  metrics: null,
  testSummary: null,
  pregenerated: null,
  route: "landing",
  previousRoute: null,
  enteredViaAppNav: false,
  mode: VIEW_MODES.KEY_MOMENTS,
  ballIndex: 0,
  atDecisionPoint: true,
  venueFormExpanded: false,
  playing: false,
  playTimer: null,
  level: "regular",
  language: "en",
  templatesOnly: false,
  lastExplanationSource: "n/a yet",
  clientCache: new Map(),
  currentDecision: null,
  currentFacts: null,
};

const el = (id) => document.getElementById(id);

async function fetchJsonOptional(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function init() {
  const [match, fallback, fitted, metrics, testSummary, pregenerated] = await Promise.all([
    fetchJsonOptional("./data/demo_match.json"),
    fetchJsonOptional("./data/fallback_weights.json"),
    fetchJsonOptional("./data/coefficients.json"),
    fetchJsonOptional("./data/metrics.json"),
    fetchJsonOptional("./data/test_summary.json"),
    fetchJsonOptional("./data/pregenerated.json"),
  ]);

  state.fallbackWeights = fallback;
  state.activeWeights = isValidWeights(fitted) ? fitted : fallback;
  state.metrics = metrics;
  state.testSummary = testSummary;
  state.pregenerated = pregenerated;
  state.timeline = buildMatchTimeline(match);

  const initial = createInitialViewState(state.timeline, VIEW_MODES.KEY_MOMENTS);
  state.mode = initial.mode;
  state.ballIndex = initial.ballIndex;
  state.atDecisionPoint = initial.atDecisionPoint;

  bindEvents();
  renderLandingPreview();
  renderHowScreen();
  syncRouteFromHash(false);
}

function renderLandingPreview() {
  const preview = buildLandingPreview(
    state.pregenerated,
    state.timeline,
    state.activeWeights,
    state.fallbackWeights
  );
  if (!preview) return;
  el("previewHeadline").textContent = preview.headline;
  el("previewText").textContent = preview.text;
  el("previewSourceBadge").textContent = `Source: ${preview.sourceLabel}`;
  el("previewReasonBadge").textContent = `Top factor: ${preview.topReasonLabel} (${preview.topReasonPct}%)`;
}

function syncRouteFromHash(moveFocus = true) {
  const prev = state.route;
  const nextRoute = resolveRouteFromHash(window.location.hash);
  if (prev !== nextRoute) {
    state.previousRoute = prev;
  }
  state.route = nextRoute;

  el("landingScreen").classList.toggle("hidden", nextRoute !== "landing");
  el("demoScreen").classList.toggle("hidden", nextRoute !== "demo");
  el("howScreen").classList.toggle("hidden", nextRoute !== "how");

  if (nextRoute === "demo") {
    renderCurrentBall();
    if (moveFocus) el("appHeading").focus();
  } else if (nextRoute === "how") {
    stopPlay();
    renderHowScreen();
    window.scrollTo(0, 0);
    if (moveFocus) el("howHeading").focus();
  } else {
    stopPlay();
    if (moveFocus) el("landingHeading").focus();
  }
}

function navigateToHash(targetHash) {
  state.enteredViaAppNav = true;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  } else {
    syncRouteFromHash(true);
  }
}

function toggleTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  for (const icon of document.querySelectorAll(".icon-moon")) {
    icon.classList.toggle("hidden", next === "dark");
  }
  for (const icon of document.querySelectorAll(".icon-sun")) {
    icon.classList.toggle("hidden", next !== "dark");
  }
}

function bindEvents() {
  window.addEventListener("hashchange", () => syncRouteFromHash(true));

  el("themeToggle").addEventListener("click", toggleTheme);
  el("landingThemeToggle").addEventListener("click", toggleTheme);
  el("howThemeToggle").addEventListener("click", toggleTheme);

  // Navigation between "/", "#demo", and "#how" — never resets existing demo state
  el("tryDemoBtn").addEventListener("click", () => navigateToHash("#demo"));
  el("howTryDemoBtn").addEventListener("click", () => navigateToHash("#demo"));
  el("landingHowBtn").addEventListener("click", () => navigateToHash("#how"));
  el("infoBtn").addEventListener("click", () => navigateToHash("#how"));
  el("skipIntroLink").addEventListener("click", (e) => {
    e.preventDefault();
    navigateToHash("#demo");
  });

  el("howBackBtn").addEventListener("click", () => {
    if (state.enteredViaAppNav && (state.previousRoute === "demo" || state.previousRoute === "landing")) {
      window.history.back();
      return;
    }
    navigateToHash("#demo");
  });

  el("expandChipsBtn").addEventListener("click", () => {
    state.venueFormExpanded = !state.venueFormExpanded;
    el("venueFormChips").classList.toggle("hidden", !state.venueFormExpanded);
    el("expandChipsBtn").setAttribute("aria-expanded", String(state.venueFormExpanded));
    el("expandChipsBtn").textContent = state.venueFormExpanded ? "Venue & form ▴" : "Venue & form ▾";
  });

  const openSheet = () => {
    el("sheetBackdrop").classList.remove("hidden");
    el("settingsSheet").classList.remove("hidden");
    el("settingsBtn").setAttribute("aria-expanded", "true");
  };
  const closeSheet = () => {
    el("sheetBackdrop").classList.add("hidden");
    el("settingsSheet").classList.add("hidden");
    el("settingsBtn").setAttribute("aria-expanded", "false");
  };
  el("settingsBtn").addEventListener("click", openSheet);
  el("closeSheetBtn").addEventListener("click", closeSheet);
  el("sheetBackdrop").addEventListener("click", closeSheet);

  el("nextBallBtn").addEventListener("click", () => {
    stopPlay();
    stepBall();
  });

  el("nextDecisionBtn").addEventListener("click", () => {
    stopPlay();
    stepToNextDecision();
  });

  el("playBtn").addEventListener("click", () => {
    if (state.playing) stopPlay();
    else startPlay();
  });

  el("resetBtn").addEventListener("click", () => {
    stopPlay();
    const initView = createInitialViewState(state.timeline, state.mode);
    state.ballIndex = initView.ballIndex;
    state.atDecisionPoint = initView.atDecisionPoint;
    el("breakItResult").classList.add("hidden");
    renderCurrentBall();
    closeSheet();
  });

  for (const btn of [el("modeKeyBtn"), el("modeFullBtn")]) {
    btn.addEventListener("click", () => {
      const updated = switchViewMode(
        { mode: state.mode, ballIndex: state.ballIndex, atDecisionPoint: state.atDecisionPoint },
        btn.dataset.mode
      );
      state.mode = updated.mode;
      state.ballIndex = updated.ballIndex;
      state.atDecisionPoint = updated.atDecisionPoint;
      el("modeKeyBtn").classList.toggle("active", state.mode === VIEW_MODES.KEY_MOMENTS);
      el("modeFullBtn").classList.toggle("active", state.mode === VIEW_MODES.FULL_MATCH);
      el("modeHeaderPill").textContent =
        state.mode === VIEW_MODES.KEY_MOMENTS ? "Key moments" : "Full match";
      renderCurrentBall();
      renderHowScreen();
    });
  }

  for (const btn of document.querySelectorAll(".level-btn")) {
    btn.addEventListener("click", () => {
      state.level = btn.dataset.level;
      for (const b of document.querySelectorAll(".level-btn")) {
        b.classList.toggle("active", b.dataset.level === state.level);
      }
      refreshCurrentDecisionText();
    });
  }

  for (const btn of [el("langEnBtn"), el("langHiBtn")]) {
    btn.addEventListener("click", () => {
      state.language = btn.dataset.lang;
      el("langEnBtn").classList.toggle("active", state.language === "en");
      el("langHiBtn").classList.toggle("active", state.language === "hinglish");
      refreshCurrentDecisionText();
    });
  }

  el("templatesOnlyToggle").addEventListener("change", (e) => {
    state.templatesOnly = e.target.checked;
    refreshCurrentDecisionText();
  });

  el("breakItBtn").addEventListener("click", handleTryToBreakIt);
}

function startPlay() {
  if (state.ballIndex >= state.timeline.ballSnapshots.length - 1 && !state.atDecisionPoint) {
    const initView = createInitialViewState(state.timeline, state.mode);
    state.ballIndex = initView.ballIndex;
    state.atDecisionPoint = initView.atDecisionPoint;
  }
  state.playing = true;
  el("playBtn").textContent = "Pause";
  state.playTimer = setInterval(() => {
    if (state.ballIndex >= state.timeline.ballSnapshots.length - 1 && !state.atDecisionPoint) {
      stopPlay();
      return;
    }
    stepBall();
  }, 900);
}

function stopPlay() {
  state.playing = false;
  if (state.playTimer) {
    clearInterval(state.playTimer);
    state.playTimer = null;
  }
  el("playBtn").textContent = "Play";
}

function stepBall() {
  const next = stepNextBall(state.timeline, {
    mode: state.mode,
    ballIndex: state.ballIndex,
    atDecisionPoint: state.atDecisionPoint,
  });
  state.ballIndex = next.ballIndex;
  state.atDecisionPoint = next.atDecisionPoint;
  renderCurrentBall();
}

function stepToNextDecision() {
  const next = stepNextDecision(state.timeline, {
    mode: state.mode,
    ballIndex: state.ballIndex,
    atDecisionPoint: state.atDecisionPoint,
  });
  state.ballIndex = next.ballIndex;
  state.atDecisionPoint = next.atDecisionPoint;
  renderCurrentBall();
}

function formatBallDesc(ev) {
  if (ev.isWicket) return `WICKET (${ev.wicketKind}) — ${ev.playerOut} out.`;
  if (ev.extraType) return `${ev.runsBatter + ev.runsExtras} (${ev.extraType})`;
  if (ev.runsBatter === 4) return "FOUR (4 runs).";
  if (ev.runsBatter === 6) return "SIX (6 runs).";
  if (ev.runsBatter === 0) return "Dot (0).";
  return `${ev.runsBatter} run${ev.runsBatter === 1 ? "" : "s"}.`;
}

function renderConditionChips(snap) {
  const cond = state.timeline.matchMeta.conditions;
  const compactEl = el("conditionsCompact");
  compactEl.innerHTML = "";

  if (cond) {
    const condChips = [
      `Dew: ${cond.dew} (scripted)`,
      `Wind: ${cond.wind} (scripted)`,
    ];
    if (cond.pitch) condChips.push(`Pitch: ${cond.pitch} (scripted)`);
    for (const text of condChips) {
      const span = document.createElement("span");
      span.className = "cond-chip";
      span.textContent = text;
      compactEl.appendChild(span);
    }
  }

  const expandedChips = [];
  if (state.timeline.matchMeta.venueTendency) {
    expandedChips.push("Venue tendency (fitted weights, scripted inputs)");
  }
  if (snap.strikerRecentSr !== null && snap.strikerRecentSr !== undefined) {
    expandedChips.push(`${snap.striker} SR ${snap.strikerRecentSr} (fitted weights, scripted inputs)`);
  }
  if (snap.bowlerRecentEcon !== null && snap.bowlerRecentEcon !== undefined) {
    expandedChips.push(`${snap.bowler} econ ${snap.bowlerRecentEcon} (fitted weights, scripted inputs)`);
  }

  const vfEl = el("venueFormChips");
  vfEl.innerHTML = "";
  for (const text of expandedChips) {
    const span = document.createElement("span");
    span.className = "cond-chip";
    span.textContent = text;
    vfEl.appendChild(span);
  }
}

function renderCurrentBall() {
  const viewState = {
    mode: state.mode,
    ballIndex: state.ballIndex,
    atDecisionPoint: state.atDecisionPoint,
  };
  const snap = getDisplaySnapshot(state.timeline, viewState);
  const meta = state.timeline.matchMeta;

  el("phaseBadge").textContent = snap.phase[0].toUpperCase() + snap.phase.slice(1);
  el("scoreDisplay").textContent = `${snap.scoreRuns}/${snap.wicketsDown}`;
  el("oversDisplay").textContent = `(${snap.oversDisplay})`;
  el("chaseDisplay").textContent =
    snap.runsRequired === 0
      ? "Target reached"
      : `Target ${meta.target} • Need ${snap.runsRequired} off ${snap.ballsRemaining} (RRR ${snap.requiredRate.toFixed(1)})`;

  el("strikerDisplay").textContent = `${snap.striker} ${snap.strikerStats.runs}*(${snap.strikerStats.balls})`;
  el("bowlerDisplay").textContent = `${snap.bowler} (${snap.bowlerType})`;

  if (snap.isDecisionPoint) {
    el("lastBallText").textContent = snap.lastBallLabel;
  } else if (snap.event) {
    el("lastBallText").textContent = `Ov ${snap.over}.${snap.ball}: ${formatBallDesc(snap.event)}`;
  }

  renderConditionChips(snap);

  const activeDecision = findActiveDecision(state.timeline, snap, state.mode);
  if (activeDecision) {
    renderDecision(activeDecision, snap.isDecisionPoint);
  }

  if (!snap.isDecisionPoint) {
    const overSummary = state.timeline.overSummaries.find((o) => o.afterSeq === snap.seq);
    if (overSummary) {
      renderOverOutcome(overSummary);
      return;
    }
  }
  el("overOutcomeCard").classList.add("hidden");
}

async function renderDecision(decision, isAtStart = false) {
  if (decision.decisionType === "opening_spell") {
    state.currentDecision = decision;
    state.currentFacts = null;
    el("decisionCounterBadge").classList.add("hidden");
    el("decisionTypeBadge").textContent = "Opening spell";
    el("decisionTypeBadge").className = "badge badge-weights";
    el("weightsBadge").textContent = "No model call";
    el("decisionHeadline").textContent = `Start of over ${decision.over}: ${decision.bowler} opens (${decision.bowlerStyleLabel})`;
    el("whySection").classList.add("hidden");
    el("domainRulesBox").classList.add("hidden");
    el("breakItBtn").disabled = true;
    el("breakItResult").classList.add("hidden");
    setExplanationOutput("Opening spell — no bowling-change choice to explain yet.", "none (opening spell)");
    return;
  }

  if (decision.decisionType === "field_shuffle") {
    state.currentDecision = decision;
    state.currentFacts = null;
    el("decisionCounterBadge").classList.add("hidden");
    el("decisionTypeBadge").textContent = "Demo-scripted";
    el("decisionTypeBadge").className = "badge badge-scripted";
    el("weightsBadge").textContent = "No fielder data";
    const shuffleTitle = state.language === "hinglish" && decision.titleHi ? decision.titleHi : decision.title;
    el("decisionHeadline").textContent = `Over ${decision.over}: ${shuffleTitle}`;
    el("whySection").classList.add("hidden");
    el("domainRulesBox").classList.add("hidden");
    el("breakItBtn").disabled = true;
    el("breakItResult").classList.add("hidden");
    setExplanationOutput(renderFieldShuffleText(decision, state.language), "scripted");
    return;
  }

  const reasonResult = scoreReasons(decision, state.activeWeights, state.fallbackWeights, {
    level: state.level,
    language: state.language,
  });
  const facts = buildFacts(decision, reasonResult, state.timeline.matchMeta);
  state.currentDecision = decision;
  state.currentFacts = facts;

  if (state.mode === VIEW_MODES.KEY_MOMENTS && decision.keyMomentIndex) {
    el("decisionCounterBadge").classList.remove("hidden");
    el("decisionCounterBadge").textContent = `Decision ${decision.keyMomentIndex} of ${decision.keyMomentTotal}`;
  } else {
    el("decisionCounterBadge").classList.add("hidden");
  }

  el("decisionTypeBadge").textContent = "Inference";
  el("decisionTypeBadge").className = "badge badge-inference";
  el("weightsBadge").textContent = `Weights: ${reasonResult.weightsSource}`;
  const prefix = isAtStart ? `Start of over ${decision.over}` : `Over ${decision.over}`;
  el("decisionHeadline").textContent = `${prefix}: ${state.timeline.matchMeta.captain} brings on ${decision.bowler} (${decision.bowlerStyleLabel})`;

  const labelCtx = { setBatterTrigger: facts.setBatterTrigger };
  const isHi = state.language === "hinglish";
  const whyTitleEl = document.querySelector("#whySection .why-title");
  const notIntentionEl = document.querySelector("#whySection .not-intention-note");
  const altHeadingEl = document.querySelector("#alternativesBlock .alt-heading");
  if (whyTitleEl) {
    whyTitleEl.textContent = isHi
      ? "Model mein is factor ka asar"
      : "How much this factor mattered in the model";
  }
  if (notIntentionEl) {
    notIntentionEl.textContent = isHi
      ? "Yeh captain ke dimaag ki percentage nahi hai."
      : "This is not the chance the captain thought this.";
  }
  if (altHeadingEl) {
    altHeadingEl.textContent = isHi ? "Doosra mumkin factor" : "Other possible factor";
  }

  if (reasonResult.typicalChoiceOnly) {
    el("whySection").classList.remove("hidden");
    el("topReasonLabel").textContent = isHi ? "Yahan ek aam choice" : "A typical choice here";
    el("confidenceBarFill").style.width = "0%";
    el("confidenceBarTrack").setAttribute("aria-valuenow", "0");
    el("topReasonPct").textContent = isHi
      ? "Kisi ek factor ne average se zyada asar nahi dikhaya"
      : "No factor strongly favoured this type over average";
    el("mostlySingleNote").classList.add("hidden");
    el("alternativesBlock").classList.add("hidden");
  } else {
    el("whySection").classList.remove("hidden");
    el("topReasonLabel").textContent = getReasonLabel(
      reasonResult.topReason.id,
      state.level,
      state.language,
      labelCtx
    );
    const pct = Math.round(reasonResult.modelShare * 100);
    el("confidenceBarFill").style.width = `${pct}%`;
    el("confidenceBarTrack").setAttribute("aria-valuenow", String(pct));
    el("topReasonPct").textContent = `${pct}%`;

    if (reasonResult.mostlySingleFactor) {
      el("mostlySingleNote").textContent = isHi ? "Zyadatar yahi ek factor" : "Mostly this one factor";
      el("mostlySingleNote").classList.remove("hidden");
      el("alternativesBlock").classList.add("hidden");
    } else {
      el("mostlySingleNote").classList.add("hidden");
      const alt = reasonResult.shownAlternatives[0];
      el("alternativesBlock").classList.remove("hidden");
      el("alternativeItem").textContent = `${getReasonLabel(alt.id, state.level, state.language, labelCtx)} (${alt.pct}%)`;
    }
  }

  if (reasonResult.domainRules && reasonResult.domainRules.length > 0) {
    el("domainRulesBox").classList.remove("hidden");
    el("domainRulesBox").innerHTML = reasonResult.domainRules
      .map((r) => `<div><strong>${r.label}:</strong> ${r.text}</div>`)
      .join("");
  } else {
    el("domainRulesBox").classList.add("hidden");
  }

  el("breakItBtn").disabled = false;
  el("breakItResult").classList.add("hidden");

  await fetchAndShowExplanation(facts);
}

function formatProviderLabel(provider, origin) {
  const cap = provider === "groq" ? "Groq" : provider === "gemini" ? "Gemini" : "template";
  if (cap === "template") return "template";
  return `${origin} (${cap})`;
}

async function fetchAndShowExplanation(facts) {
  const lvl = state.level;
  const lang = state.language;
  const templateFallback = renderTemplate(facts, lvl, lang);

  if (state.templatesOnly || facts.typicalChoiceOnly) {
    setExplanationOutput(templateFallback, "template");
    return;
  }

  const cacheKey = `${facts.decisionId}::${lvl}::${lang}`;

  const pre = state.pregenerated?.entries?.[cacheKey];
  if (pre && pre.text) {
    const preVerdict = validateExplanation(
      { text: pre.text, reasons_used: pre.reasonsUsed },
      facts,
      { level: lvl, language: lang, llmMode: "paraphrase", baselineText: templateFallback }
    );
    if (preVerdict.ok) {
      setExplanationOutput(preVerdict.text, formatProviderLabel(pre.provider, "pre-generated"));
      return;
    }
  }

  if (state.clientCache.has(cacheKey)) {
    const cached = state.clientCache.get(cacheKey);
    setExplanationOutput(cached.text, formatProviderLabel(cached.provider, "cached"));
    return;
  }

  try {
    const res = await fetch("/api/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ facts, level: lvl, language: lang, templatesOnly: false }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const verdict = validateExplanation(
      { text: data.text, reasons_used: data.reasonsUsed },
      facts,
      { level: lvl, language: lang, llmMode: "paraphrase", baselineText: templateFallback }
    );
    if (verdict.ok) {
      const rawSrc = data.source || "template";
      if (rawSrc === "groq" || rawSrc === "gemini") {
        state.clientCache.set(cacheKey, { text: verdict.text, provider: rawSrc });
        setExplanationOutput(verdict.text, formatProviderLabel(rawSrc, "live"));
      } else {
        setExplanationOutput(verdict.text, "template");
      }
      return;
    }
  } catch {
    // Fall back silently to deterministic template
  }

  setExplanationOutput(templateFallback, "template");
}

function setExplanationOutput(text, source) {
  el("explanationText").textContent = text;
  el("sourceBadge").textContent = `Source: ${source}`;
  state.lastExplanationSource = source;
  for (const node of document.querySelectorAll(".how-explain-source")) {
    node.textContent = source;
  }
}

function refreshCurrentDecisionText() {
  if (!state.currentDecision) return;
  if (state.currentDecision.decisionType === "opening_spell") return;
  if (state.currentDecision.decisionType === "field_shuffle") {
    setExplanationOutput(renderFieldShuffleText(state.currentDecision, state.language), "scripted");
    return;
  }
  renderDecision(state.currentDecision, state.atDecisionPoint);
}

function handleTryToBreakIt() {
  if (!state.currentFacts) return;
  const facts = state.currentFacts;
  const poisoned = {
    text: `${facts.captain} probably picked ${facts.bowler} to manage pressure with economy 99 and Virat Kohli at 88%.`,
    reasons_used: [facts.topReasonId],
  };
  const verdict = validateExplanation(poisoned, facts, { level: state.level, requireReasonsUsed: true });
  const safeTemplate = renderTemplate(facts, state.level, state.language);

  const box = el("breakItResult");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div><strong>Simulated rogue LLM output:</strong> "${poisoned.text}"</div>
    <div style="margin-top:0.3rem;"><strong>Validator verdict:</strong> ${verdict.ok ? "Accepted" : `REJECTED (${verdict.reason})`}</div>
    <div style="margin-top:0.3rem;"><strong>Safe template shown instead:</strong> "${safeTemplate}"</div>
  `;
}

function renderOverOutcome(summary) {
  const card = el("overOutcomeCard");
  card.classList.remove("hidden");
  el("outcomeHeadline").textContent = `End of Over ${summary.over}: ${summary.bowler} conceded ${summary.actualRuns} run${summary.actualRuns === 1 ? "" : "s"}, ${summary.actualWickets} wicket${summary.actualWickets === 1 ? "" : "s"}`;

  const simResult = evaluateOverDecision(summary, state.activeWeights, 2026 + summary.over);
  el("outcomeBody").textContent = simResult.summaryText;
  el("outcomeRanges").innerHTML = `
    <div class="range-tile"><strong>Actual over</strong><br/>${summary.actualRuns} runs, ${summary.actualWickets} wkt</div>
    <div class="range-tile"><strong>Alt (${simResult.altBowlerType}) p10–p90</strong><br/>${simResult.altRunsP10}–${simResult.altRunsP90} runs (min ${simResult.altRunsMin}, max ${simResult.altRunsMax})</div>
    <div class="range-tile"><strong>Percentile</strong><br/>${simResult.actualRunsPercentile}th of ${simResult.runs} simulated overs</div>
  `;
}

function renderHowScreen() {
  const stack = el("howCardsStack");
  if (!stack) return;

  const fitted = Boolean(state.activeWeights?.fitted) && Number(state.activeWeights?.fittedOnBalls) > 0;
  const wLabel = fitted
    ? `fitted on ${Number(state.activeWeights.fittedOnDecisions).toLocaleString("en-US")} overs (${Number(state.activeWeights.fittedOnBalls).toLocaleString("en-US")} balls)`
    : "demo assumptions";
  const modeLabel = state.mode === VIEW_MODES.KEY_MOMENTS ? "Key moments" : "Full match";
  const testText =
    state.testSummary && typeof state.testSummary.passed === "number"
      ? `${state.testSummary.passed}/${state.testSummary.total} passed`
      : "Run npm test";

  const lift = getHonestMetricSummary(state.metrics);
  const mb = state.metrics?.modelB;
  const metricLine = mb
    ? `Log-loss ${mb.testLogLoss.toFixed(5)} vs phase-only ${mb.baselineLogLoss.toFixed(5)} (${lift.relativeImprovementPct >= 0 ? "+" : ""}${lift.relativeImprovementPct.toFixed(2)}% relative) • Acc ${(mb.testAccuracy * 100).toFixed(1)}% vs always-pace ${(mb.alwaysPaceAccuracy * 100).toFixed(1)}%`
    : "Not fitted yet";

  let ablationCardsHtml = "";
  let ciEvidenceNote = "";
  if (mb?.ablation?.length) {
    const cards = mb.ablation
      .map((r) => {
        const ciText =
          r.id === "phase_only"
            ? "Baseline"
            : `[${r.ci95Low >= 0 ? "+" : ""}${r.ci95Low.toFixed(4)}, ${r.ci95High >= 0 ? "+" : ""}${r.ci95High.toFixed(4)}]`;
        const exclText = r.id === "phase_only" ? "n/a (baseline)" : r.ciExcludesZero ? "yes" : "no";
        return `
          <div class="ablation-mini" data-ablation-id="${r.id}">
            <div class="ablation-mini-title">${r.label}</div>
            <div class="ablation-mini-meta">
              <span>Log-loss: <strong>${r.testLogLoss.toFixed(5)}</strong></span>
              <span>95% CI: <strong>${ciText}</strong></span>
              <span>CI excludes zero: <strong>${exclText}</strong></span>
            </div>
          </div>
        `;
      })
      .join("");
    const nonZeroRows = mb.ablation
      .filter((r) => r.id !== "phase_only" && r.ciExcludesZero)
      .map((r) => r.label);
    const nonZeroLabel = nonZeroRows.length > 0 ? ` (${nonZeroRows.join(", ")})` : " (none)";
    ciEvidenceNote = `<p class="lift-note">Only factors whose CI excludes zero${nonZeroLabel} have measurable evidence; the others are shown because the fitted model weights them, not because held-out data proves they help.</p>`;
    ablationCardsHtml = `
      <article class="card">
        <h2 class="how-card-title">Ablation results (n=${mb.testDecisions} overs)</h2>
        <div class="ablation-cards">${cards}</div>
      </article>
    `;
  }

  let calCardHtml = "";
  if (mb?.calibration?.length) {
    const calRows = mb.calibration
      .map((b) => {
        const cls = b.flagOver5pp ? ' class="row-flagged"' : "";
        const flagText = b.flagOver5pp ? `Yes (${b.diffPctPts >= 0 ? "+" : ""}${b.diffPctPts}pp)` : "No";
        return `<tr${cls}><td>${b.binLabel}</td><td>${b.count}</td><td>${(b.meanPred * 100).toFixed(1)}%</td><td>${(b.actualRate * 100).toFixed(1)}%</td><td>${flagText}</td></tr>`;
      })
      .join("");
    const omittedNote =
      mb.calibrationOmittedSmallBins > 0
        ? `<div class="adv-hint" style="margin-top:0.35rem;">Calibration bins with &lt; ${mb.calibrationMinBinCount || 30} samples (${mb.calibrationOmittedSmallBins} bin) are hidden.</div>`
        : "";
    calCardHtml = `
      <article class="card">
        <h2 class="how-card-title">Calibration</h2>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Pred P(spin)</th><th>N</th><th>Pred</th><th>Actual</th><th>&gt;5pp diff</th></tr></thead>
            <tbody>${calRows}</tbody>
          </table>
        </div>
        ${omittedNote}
      </article>
    `;
  }

  stack.innerHTML = `
    <article class="card">
      <h2 class="how-card-title">Current state</h2>
      <div class="how-grid">
        <div class="how-item"><span class="how-k">Viewing mode</span><span class="how-v">${modeLabel}</span></div>
        <div class="how-item"><span class="how-k">Active weights</span><span class="how-v">${wLabel}</span></div>
        <div class="how-item"><span class="how-k">Explanation source</span><span class="how-v how-explain-source">${state.lastExplanationSource}</span></div>
        <div class="how-item"><span class="how-k">Tests passed</span><span class="how-v">${testText}</span></div>
      </div>
    </article>

    <article class="card">
      <h2 class="how-card-title">Hold-out metric</h2>
      <div class="how-item">
        <span class="how-k">2026 chronological split</span>
        <span class="how-v">${metricLine}</span>
      </div>
      <p class="lift-note">${lift.headline}</p>
      ${ciEvidenceNote}
      <p class="how-notes" style="margin:0.3rem 0 0;">The full model is active because it carries the per-factor attribution coefficients.</p>
    </article>

    ${ablationCardsHtml}
    ${calCardHtml}

    <article class="card how-notes">
      <h2 class="how-card-title" style="color:var(--text);">Scope and limits</h2>
      <p><strong>Pace vs. spin type only:</strong> The model explains <strong>pace vs spin type, not the specific bowler</strong>.</p>
      <p><strong>Inferences, not intentions:</strong> Factor shares measure centered linear contributions inside the model, not what the captain was thinking.</p>
      <p><strong>Simulated &amp; scripted inputs:</strong> The match innings, field shuffles (<em>demo-scripted</em>), and dew/wind/pitch conditions are <em>scripted for the demo</em>. Venue (<em>how this ground has played for spin</em>) &amp; form demo chips use <em>fitted weights, scripted inputs</em>. Dew, wind, and pitch rules are <em>assumptions, not fitted</em>.</p>
      <p><strong>Validator limits:</strong> Default paraphrase mode and the allow-list/causal-hook validator reduce invented causes, but cannot catch every subtle invented cause — which is why explanations are kept short.</p>
      <p><strong>Tier 3 uncertainty:</strong> Counterfactual simulations report ranges and percentiles with <em>"One over is a small sample"</em>, never pass/fail verdicts.</p>
    </article>

    <article class="card how-notes">
      <h2 class="how-card-title" style="color:var(--text);">Data credits &amp; attribution</h2>
      <p>Dataset: <code>ritesh-ojha/IPL-DATASET</code> (MIT License, Copyright &copy; 2022 Ritesh Ojha). Upstream origin is not stated in its README and remains unconfirmed.</p>
      <p>Decision Time — built with AI assistance using Google Antigravity (Gemini).</p>
    </article>
  `;
}

init();
