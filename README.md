# Why Did He Do That?

A mobile-first T20 live-match explainer for casual cricket fans. During a simulated T20 chase, the app explains why the fielding captain likely chose **pace vs. spin** for each mid-innings bowling change at the fan's chosen depth (**Newbie** / **Regular** / **Nerd**) and language (**English** / **Hinglish**), and evaluates each completed over against a seeded Monte Carlo counterfactual with honest uncertainty.

**Core principle:** *Code decides, the LLM only phrases.* Every probability, factor share, number, player name, and outcome range is computed deterministically in JavaScript. In the default **paraphrase mode**, the LLM gently rewrites an already-validated template without adding new causes, numbers, or names.

---

## Architecture

1. **Data & Training Pipeline (`/pipeline`)** — Python (`check_data.py`, `train.py`) fits **Model A** (8-outcome ball distribution smoothed toward phase baseline) and **Model B** (logistic regression predicting `P(spin)` vs `P(pace)` at over start, including leakage-free expanding venue tendency and rolling 5-match recent form) on `2024-03-01`–`2025-12-31`, evaluates chronologically on `2026+` with match-cluster bootstrap 95% confidence intervals, and exports compact JSON (`web/data/coefficients.json`, `metrics.json`).
2. **Pure JS Engine (`/web/engine`)** — Framework-free ES modules share configuration (`config.js`), parse standard ball-by-ball events (`match_state.js`), support **Key moments** (default) and **Full match** viewing modes (`ui_controller.js`), compute faithful centered linear contributions `dir * weight * (value - training_mean)` (`reasons.js`), enforce strict allow-lists (`facts.js`), validate causal hooks / banned phrases / jargon / caps (`validator.js`), render per-level plain-label templates (`templates.js`), and run 2,000-trial seeded counterfactual simulations (`sim.js`).
3. **Serverless Phrasing API (`/api/explain.js`)** — Provider-agnostic endpoint (`Groq` primary -> `Gemini` fallback -> deterministic `template`) defaulting to **paraphrase mode** (`freeform` behind `llmMode: "freeform"` / `LLM_MODE=freeform`), returning `{"text": "...", "reasons_used": [...]}` with short timeouts, caching, per-IP rate limiting, input size cap, and server-side validation.
4. **Mobile-First UI (`/web`)** — Designed for `360–430px` phones (and centered `420px` frame + docked `How it works` panel at `>= 1024px`) with light/dark theme, sticky `48px` bottom action bar, gear-opened Settings bottom sheet (mode, Newbie/Regular/Nerd segmented control, English/Hinglish, Templates only, Reset), `"Try to break it"` adversarial validator demo, and Tier 3 `"Did it work?"` range card.

---

## Configuration & Thresholds (`web/engine/config.js`)

- **Cricket constants allow-list:** `[4, 5, 6, 10, 20]` (4-over limit, last 5 overs, first 6 overs, 10 wickets, 20 overs). All other allowed numbers come strictly from the decision's computed facts.
- **Reason display thresholds:**
  - `minPositiveContribution: 0.02` — minimum centered linear log-odds push toward the chosen bowler type for a factor to be credited.
  - `minTotalPositiveContribution: 0.05` — below this total positive push, the UI shows *"A typical choice here"* with no ranking bar.
  - `alternativeMinShare: 0.20` — minimum share (`20%`) for a secondary factor to be shown.
  - `dominantShareThreshold: 0.60` — when the top factor reaches `60%+`, the UI shows *"Mostly this one factor"*.

---

## Running Locally

### Prerequisites
- Node.js `>= 20`
- Python `3.12+` (only needed to re-run `/pipeline`)

### Start the App
```bash
# Optional: copy .env.example to .env and add GROQ_API_KEY / GEMINI_API_KEY
# Without keys, the app runs 100% on deterministic templates.
npm test
npm run dev
```
Open `http://127.0.0.1:3000` in your browser.

### Re-run the Python Pipeline (Optional)
Download `csv/Ball_By_Ball_Match_Data.csv`, `csv/Match_Info.csv`, and `csv/2024_players_details.csv` from `ritesh-ojha/IPL-DATASET` into `pipeline/.raw_data/` (gitignored), then run:
```bash
python pipeline/check_data.py
python pipeline/train.py
python -m pytest pipeline/tests -v
```

### Deploy (Vercel)
`vercel.json` serves `/web` statically and routes `/api/explain` to `api/explain.js`. Set `GROQ_API_KEY`, `GEMINI_API_KEY`, `GROQ_MODEL`, and `GEMINI_MODEL` in Vercel project environment variables (never commit `.env`).

---

## Hold-Out Metrics & Ablation (Chronological Split)

Model B is **fitted on 4,420 overs (27,481 balls)** from `2024-03-01` to `2025-12-31` and evaluated chronologically on `2026-01-01+` matches (`1,439` overs across `74` matches, `8,970` balls with known batter hand + pace/spin bowler):

- **Honest summary:** *Phase explains almost all of this choice. Other factors added little on held-out data.* (`+0.510%` relative log-loss improvement over phase-only).
- **Accuracy baselines:** Always-pace majority baseline `66.02%`; Phase-only `69.56%`; Full model `71.65%` (Brier `0.18692`).
- **Hold-out ablation (`2026` test set, 1,000 match-cluster bootstrap resamples for 95% CI vs. `phase_only`):**
  - `Phase only`: log-loss `0.55895`, acc `69.56%` (baseline)
  - `Phase + venue tendency`: log-loss `0.55686`, acc `69.56%`, 95% CI `[+0.00076, +0.00346]` (**CI excludes zero: true**)
  - `Phase + recent form`: log-loss `0.55691`, acc `71.51%`, 95% CI `[-0.00405, +0.00894]` (**CI excludes zero: false**)
  - `Phase + venue + form` (`plus_both`): log-loss `0.55549`, acc `71.65%`, 95% CI `[-0.00284, +0.01061]` (**CI excludes zero: false**)
  - `Phase + state + matchup`: log-loss `0.55802`, acc `70.05%`, 95% CI `[-0.00496, +0.00668]` (**CI excludes zero: false**)
  - `Full model (state + matchup + venue + form)`: log-loss `0.55610`, acc `71.65%`, 95% CI `[-0.00905, +0.01495]` (**CI excludes zero: false**)
- **Active model choice (`full_model` vs. `plus_both`):** `plus_both` had slightly lower point-estimate log-loss (`0.55549` vs `0.55610`), but the match-cluster bootstrap 95% CI for their difference is `[-0.00680, +0.00858]` (statistically indistinguishable). `full_model` remains active because it retains the state, matchup, and quota coefficients needed for per-factor attribution.
- **Calibration:** Bins with fewer than `30` samples (`1` bin: `80–100%`, `n=1`) are hidden; bins where `|pred - actual| > 5pp` are flagged in [`metrics.json`](metrics.json) and the panel (`60–80%` bin: `+7.04pp`).
- **Model A (8-class ball outcomes, Dirichlet-smoothed `alpha = 50`):** test log-loss `1.63208` vs. `1.63645` (phase baseline).

---

## Scope & Honest Limits

- **Pace vs. spin type only:** The model explains **pace vs. spin type, not the specific bowler** chosen by the captain.
- **Inferences, not intentions:** Factor shares measure centered linear contributions `weight * (value - training_mean)` inside the model, not what the captain was thinking.
- **Simulated match & input provenance tags:** The demo innings (`web/data/demo_match.json`) uses fictional teams (*Coastal Strikers* vs *Deccan Hawks*) and fictional players. Venue and form demo chips are tagged **`fitted weights, scripted inputs`**; match events and dew/wind conditions are **`scripted for the demo`**; field shuffles are **`demo-scripted`** (dataset has no fielder positions); dew and wind rules are **`assumption, not fitted`** and never mixed into fitted shares.
- **Validator limits:** Default **paraphrase mode**, `reasons_used` allow-listing, causal-clause keyword hooks, English/Hinglish banned-cause phrases, word/sentence caps, and Newbie/Regular jargon bans reduce invented causes, **but cannot catch every subtle invented cause — which is why explanations are kept short.**
- **Tier 3 counterfactual uncertainty:** The `"Did it work?"` card runs `2,000` seeded overs of the alternative bowler type using Model A and reports outcome ranges (`p10–p90`, min/max) and percentiles with *"One over is a small sample"* — never a pass/fail verdict.
- **Unconfirmed data origin:** Dataset metadata comes from [`ritesh-ojha/IPL-DATASET`](https://github.com/ritesh-ojha/IPL-DATASET) (**MIT License**, Copyright © 2022 Ritesh Ojha). Its README does not state the upstream origin of the match data, so provenance remains **unconfirmed**.

---

## API Docs Consulted

- **Groq Chat Completions & Supported Models:** `console.groq.com/docs/models` and `https://api.groq.com/openai/v1/chat/completions` (`GROQ_MODEL` env var), verified `2026-12-05`.
- **Google Gemini `generateContent` REST & `gemini-2.5-flash`:** `ai.google.dev` (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key`, `systemInstruction`, `generationConfig.maxOutputTokens`, and `thinkingConfig.thinkingBudget`), verified `2026-12-05`.

---

*Built with AI assistance using Google Antigravity (Gemini).*
