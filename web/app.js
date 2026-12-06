import { buildMatchTimeline } from "./engine/match_state.js";
import { isValidWeights, scoreReasons } from "./engine/reasons.js";
import { buildFacts } from "./engine/facts.js";
import { validateExplanation } from "./engine/validator.js";
import { renderFieldShuffleText, renderTemplate } from "./engine/templates.js";

const LEVELS = ["newbie", "regular", "nerd"];
const LEVEL_NAMES = ["Newbie", "Regular", "Nerd"];

const state = {
  timeline: null,
  activeWeights: null,
  fallbackWeights: null,
  metrics: null,
  testSummary: null,
  ballIndex: -1, // -1 = pre-match
  playing: false,
  playTimer: null,
  level: "regular",
  language: "en",
  templatesOnly: false,
  lastExplanationSource: "template",
  clientCache: new Map(),
  currentDecision: null,
  currentFacts: null,
  simModule: null, // Loaded in Tier 3 if available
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
  const [match, fallback, fitted, metrics, testSummary] = await Promise.all([
    fetchJsonOptional("./data/demo_match.json"),
    fetchJsonOptional("./data/fallback_weights.json"),
    fetchJsonOptional("./data/coefficients.json"),
    fetchJsonOptional("./data/metrics.json"),
    fetchJsonOptional("./data/test_summary.json"),
  ]);

  // Optional Tier 3 sim.js dynamic import
  try {
    state.simModule = await import("./engine/sim.js");
  } catch {
    state.simModule = null;
  }

  state.fallbackWeights = fallback;
  state.activeWeights = isValidWeights(fitted) ? fitted : fallback;
  state.metrics = metrics;
  state.testSummary = testSummary;
  state.timeline = buildMatchTimeline(match);

  bindEvents();
  renderSystemPanel();
  renderCurrentBall();
}

function bindEvents() {
  el("themeToggle").addEventListener("click", () => {
    const root = document.documentElement;
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    el("themeToggle").textContent = next === "dark" ? "Light mode" : "Dark mode";
  });

  el("nextBallBtn").addEventListener("click", () => {
    stopPlay();
    stepBall();
  });

  el("nextDecisionBtn").addEventListener("click", () => {
    stopPlay();
    stepToNextDecision();
  });

  el("playBtn").addEventListener("click", () => {
    if (state.playing) {
      stopPlay();
    } else {
      startPlay();
    }
  });

  el("resetBtn").addEventListener("click", () => {
    stopPlay();
    state.ballIndex = -1;
    state.currentDecision = null;
    state.currentFacts = null;
    el("breakItResult").classList.add("hidden");
    renderCurrentBall();
  });

  el("levelSlider").addEventListener("input", (e) => {
    const idx = Number(e.target.value);
    state.level = LEVELS[idx] || "regular";
    el("levelLabel").textContent = LEVEL_NAMES[idx] || "Regular";
    refreshCurrentDecisionText();
  });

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
  if (state.ballIndex >= state.timeline.ballSnapshots.length - 1) {
    state.ballIndex = -1;
  }
  state.playing = true;
  el("playBtn").textContent = "Pause";
  state.playTimer = setInterval(() => {
    if (state.ballIndex >= state.timeline.ballSnapshots.length - 1) {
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
  if (state.ballIndex < state.timeline.ballSnapshots.length - 1) {
    state.ballIndex += 1;
    renderCurrentBall();
  }
}

function stepToNextDecision() {
  const snaps = state.timeline.ballSnapshots;
  for (let i = state.ballIndex + 1; i < snaps.length; i++) {
    if (snaps[i].decisionIdAtStart || snaps[i].shuffleAtStart) {
      state.ballIndex = i;
      renderCurrentBall();
      return;
    }
  }
  // Otherwise jump to end
  state.ballIndex = snaps.length - 1;
  renderCurrentBall();
}

function formatBallDesc(ev) {
  if (ev.isWicket) return `WICKET (${ev.wicketKind})! ${ev.playerOut} out.`;
  if (ev.extraType) return `${ev.runsBatter + ev.runsExtras} (${ev.extraType})`;
  if (ev.runsBatter === 4) return "FOUR! 4 runs.";
  if (ev.runsBatter === 6) return "SIX! 6 runs.";
  if (ev.runsBatter === 0) return "Dot ball (0 runs).";
  return `${ev.runsBatter} run${ev.runsBatter === 1 ? "" : "s"}.`;
}

function renderCurrentBall() {
  const snaps = state.timeline.ballSnapshots;
  const meta = state.timeline.matchMeta;
  el("matchTeams").textContent = `${meta.battingTeam} vs ${meta.bowlingTeam}`;

  if (state.ballIndex < 0) {
    el("phaseBadge").textContent = "Pre-chase";
    el("scoreDisplay").textContent = "0/0";
    el("oversDisplay").textContent = "(0.0 ov)";
    el("chaseDisplay").textContent = `Target ${meta.target} • Need ${meta.target} off 120`;
    el("strikerDisplay").textContent = "Aarav Sethi";
    el("nonStrikerDisplay").textContent = "Devansh Malhotra";
    el("bowlerDisplay").textContent = "Rohan Deshmukh";
    el("lastBallText").textContent = "Press Next ball or Next decision to start the chase.";
    el("decisionHeadline").textContent = "Waiting for the first bowling decision…";
    el("explanationText").textContent = "Tap Next ball or Next decision to inspect why the fielding captain likely made each bowling change.";
    el("whySection").classList.add("hidden");
    el("overOutcomeCard").classList.add("hidden");
    el("breakItBtn").disabled = true;
    return;
  }

  const snap = snaps[state.ballIndex];
  el("phaseBadge").textContent = snap.phase[0].toUpperCase() + snap.phase.slice(1);
  el("scoreDisplay").textContent = `${snap.scoreRuns}/${snap.wicketsDown}`;
  el("oversDisplay").textContent = `(${snap.oversDisplay} ov)`;
  el("chaseDisplay").textContent =
    snap.runsRequired === 0
      ? `Target reached!`
      : `Target ${meta.target} • Need ${snap.runsRequired} off ${snap.ballsRemaining} (RRR ${snap.requiredRate.toFixed(1)})`;

  el("strikerDisplay").textContent = `${snap.striker} (${snap.strikerStats.runs}* off ${snap.strikerStats.balls})`;
  el("nonStrikerDisplay").textContent = `${snap.nonStriker} (${snap.nonStrikerStats.runs} off ${snap.nonStrikerStats.balls})`;
  el("bowlerDisplay").textContent = `${snap.bowler} (${snap.bowlerType})`;
  el("lastBallText").textContent = `Ov ${snap.over}.${snap.ball}: ${snap.bowler} to ${snap.event.batter} — ${formatBallDesc(snap.event)}`;

  // Check if a decision or scripted shuffle occurred at this ball or most recent before it
  const activeDecision = findLatestDecisionAtOrBefore(snap.seq);
  if (activeDecision) {
    renderDecision(activeDecision);
  }

  // Check if an over just completed on this ball
  const overSummary = state.timeline.overSummaries.find((o) => o.afterSeq === snap.seq);
  if (overSummary) {
    renderOverOutcome(overSummary);
  } else {
    el("overOutcomeCard").classList.add("hidden");
  }
}

function findLatestDecisionAtOrBefore(seq) {
  let latest = null;
  for (const d of state.timeline.decisions) {
    if (d.beforeSeq <= seq) latest = d;
  }
  return latest;
}

async function renderDecision(decision) {
  if (decision.decisionType === "field_shuffle") {
    state.currentDecision = decision;
    state.currentFacts = null;
    el("decisionTypeBadge").textContent = "Demo-scripted";
    el("decisionTypeBadge").className = "badge badge-scripted";
    el("sourceBadge").textContent = "Source: scripted";
    el("weightsBadge").textContent = "No fielder data in dataset";
    el("decisionHeadline").textContent = `Over ${decision.over}: ${decision.title}`;
    el("explanationText").textContent = renderFieldShuffleText(decision, state.language);
    el("whySection").classList.add("hidden");
    el("breakItBtn").disabled = true;
    el("breakItResult").classList.add("hidden");
    return;
  }

  const reasonResult = scoreReasons(decision, state.activeWeights, state.fallbackWeights);
  const facts = buildFacts(decision, reasonResult, state.timeline.matchMeta);
  state.currentDecision = decision;
  state.currentFacts = facts;

  el("decisionTypeBadge").textContent = "Inference";
  el("decisionTypeBadge").className = "badge badge-inference";
  el("weightsBadge").textContent = `Weights: ${reasonResult.weightsSource}`;
  el("decisionHeadline").textContent = `Over ${decision.over}: ${state.timeline.matchMeta.captain} brings on ${decision.bowler} (${decision.bowlerStyleLabel})`;

  el("whySection").classList.remove("hidden");
  el("topReasonLabel").textContent = reasonResult.topReason.label;
  const pct = Math.round(reasonResult.confidence * 100);
  el("confidenceBarFill").style.width = `${pct}%`;
  el("confidenceBarTrack").setAttribute("aria-valuenow", String(pct));
  el("topReasonPct").textContent = `${pct}% reason share`;
  el("choiceProbNote").textContent = `Model ${reasonResult.chosenType} prob: ${reasonResult.choiceProbPct}%`;

  const altUl = el("alternativesList");
  altUl.innerHTML = "";
  for (const alt of reasonResult.alternatives) {
    const li = document.createElement("li");
    li.textContent = `${alt.label} (${alt.pct}%)`;
    altUl.appendChild(li);
  }

  el("breakItBtn").disabled = false;
  el("breakItResult").classList.add("hidden");

  await fetchAndShowExplanation(facts);
}

async function fetchAndShowExplanation(facts) {
  const lvl = state.level;
  const lang = state.language;
  const templateFallback = renderTemplate(facts, lvl, lang);

  if (state.templatesOnly) {
    setExplanationOutput(templateFallback, "template");
    return;
  }

  const cacheKey = `${facts.decisionId}::${lvl}::${lang}`;
  if (state.clientCache.has(cacheKey)) {
    const cached = state.clientCache.get(cacheKey);
    setExplanationOutput(cached.text, cached.source);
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
    const verdict = validateExplanation(data.text, facts);
    if (verdict.ok) {
      const entry = { text: verdict.text, source: data.source || "template" };
      if (entry.source !== "template") {
        state.clientCache.set(cacheKey, entry);
      }
      setExplanationOutput(entry.text, entry.source);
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
  el("howExplainSource").textContent = source;
}

function refreshCurrentDecisionText() {
  if (!state.currentDecision) return;
  if (state.currentDecision.decisionType === "field_shuffle") {
    el("explanationText").textContent = renderFieldShuffleText(state.currentDecision, state.language);
    return;
  }
  if (state.currentFacts) {
    fetchAndShowExplanation(state.currentFacts);
  }
}

function handleTryToBreakIt() {
  if (!state.currentFacts) return;
  const facts = state.currentFacts;
  const poisoned = `${facts.captain} probably picked ${facts.bowler} because their economy rate is 99 runs per over and Virat Kohli scored 88% against spin.`;
  const verdict = validateExplanation(poisoned, facts);
  const safeTemplate = renderTemplate(facts, state.level, state.language);

  const box = el("breakItResult");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div><strong>Simulated rogue LLM output:</strong> "${poisoned}"</div>
    <div style="margin-top:0.35rem;"><strong>Validator verdict:</strong> ${verdict.ok ? "Accepted" : `REJECTED (${verdict.reason})`}</div>
    <div style="margin-top:0.35rem;"><strong>Safe template fallback displayed instead:</strong> "${safeTemplate}"</div>
  `;
}

function renderOverOutcome(summary) {
  const card = el("overOutcomeCard");
  card.classList.remove("hidden");
  el("outcomeHeadline").textContent = `End of Over ${summary.over}: ${summary.bowler} conceded ${summary.actualRuns} run${summary.actualRuns === 1 ? "" : "s"}, ${summary.actualWickets} wicket${summary.actualWickets === 1 ? "" : "s"}`;

  if (state.simModule && typeof state.simModule.evaluateOverDecision === "function") {
    const simResult = state.simModule.evaluateOverDecision(summary, state.activeWeights, 2026 + summary.over);
    el("outcomeBody").textContent = simResult.summaryText;
    const rangesEl = el("outcomeRanges");
    rangesEl.classList.remove("hidden");
    rangesEl.innerHTML = `
      <div class="range-tile"><strong>Actual over</strong><br/>${summary.actualRuns} runs, ${summary.actualWickets} wkt</div>
      <div class="range-tile"><strong>Alt (${simResult.altBowlerType}) p10–p90 runs</strong><br/>${simResult.altRunsP10}–${simResult.altRunsP90} runs (min ${simResult.altRunsMin}, max ${simResult.altRunsMax})</div>
      <div class="range-tile"><strong>Outcome percentile</strong><br/>${simResult.actualRunsPercentile}th percentile of ${simResult.runs} simulated ${simResult.altBowlerType} overs</div>
    `;
  } else {
    el("outcomeBody").textContent = `Actual over recorded (${summary.actualRuns} runs, ${summary.actualWickets} wickets). Counterfactual Monte Carlo simulation activates in Tier 3.`;
    el("outcomeRanges").classList.add("hidden");
  }
}

function renderSystemPanel() {
  const fitted = Boolean(state.activeWeights?.fitted) && Number(state.activeWeights?.fittedOnBalls) > 0;
  const wLabel = fitted
    ? `fitted on ${Number(state.activeWeights.fittedOnBalls).toLocaleString("en-US")} balls`
    : "demo assumptions";
  el("howWeightsSource").textContent = wLabel;

  if (state.testSummary && typeof state.testSummary.passed === "number") {
    el("howTestsPassed").textContent = `${state.testSummary.passed}/${state.testSummary.total} passed`;
  } else {
    el("howTestsPassed").textContent = "Run npm test";
  }

  if (state.metrics && state.metrics.modelB) {
    const mb = state.metrics.modelB;
    el("howHoldoutMetrics").textContent =
      `Log-loss ${mb.testLogLoss.toFixed(4)} vs phase baseline ${mb.baselineLogLoss.toFixed(4)} (train ${mb.trainDecisions}, test ${mb.testDecisions})`;

    if (Array.isArray(mb.calibration) && mb.calibration.length > 0) {
      const rows = mb.calibration
        .map(
          (b) =>
            `<tr><td>${b.binLabel}</td><td>${b.count}</td><td>${(b.meanPred * 100).toFixed(1)}%</td><td>${(b.actualRate * 100).toFixed(1)}%</td></tr>`
        )
        .join("");
      el("calibrationBox").classList.remove("hidden");
      el("calibrationBox").innerHTML = `
        <table class="calibration-table">
          <thead><tr><th>Pred P(spin) bin</th><th>N</th><th>Mean pred</th><th>Actual spin</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }
  } else {
    el("howHoldoutMetrics").textContent = "Not fitted yet (Tier 1 demo assumptions active)";
  }
}

init();
