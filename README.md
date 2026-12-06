# Why Did He Do That?

A mobile-first T20 live-match explainer for casual cricket fans. During a simulated T20 chase, the app explains why the fielding captain likely made each mid-innings bowling change at the fan's chosen depth (**Newbie** / **Regular** / **Nerd**) and language (**English** / **Hinglish**), and evaluates each completed over against a seeded Monte Carlo counterfactual with honest uncertainty.

**Core principle:** *Code decides, the LLM only phrases.* Every probability, number, player name, and outcome range is computed deterministically in JavaScript from either hand-set fallback weights or data-fitted coefficients. Every LLM response passes a strict allow-list validator before display, and any rejection falls back to deterministic templates.

---

## Architecture

1. **Data & Training Pipeline (`/pipeline`)** — Python (`check_data.py`, `train.py`) verifies player coverage, fits **Model A** (8-outcome ball distribution smoothed toward phase baseline) and **Model B** (logistic regression predicting `P(spin)` vs `P(pace)` at over start, including leakage-free expanding venue tendency and rolling 5-match recent form) on `2024-03-01`–`2025-12-31` with a chronological `2026+` hold-out split, and exports compact JSON (`web/data/coefficients.json`, `metrics.json`).
2. **Pure JS Engine (`/web/engine`)** — Framework-free ES modules consume a plain ball-by-ball event format (`match_state.js`), support **Key moments** (default) and **Full match** viewing modes (`ui_controller.js`), rank candidate reasons with threshold-gated display (`reasons.js`), construct a strict allow-list (`facts.js`), validate structured LLM JSON (`validator.js`), fall back to short plain templates (`templates.js`), and run 2,000-trial seeded counterfactual simulations (`sim.js`).
3. **Serverless Phrasing API (`/api/explain.js`)** — Provider-agnostic endpoint (`Groq` primary -> `Gemini` fallback -> deterministic `template`) requesting JSON `{"text": "...", "reasons_used": [...]}` with short timeouts, `decisionId + level + language` caching, per-IP rate limiting, input size cap, and server-side validation.
4. **Mobile-First UI (`/web`)** — Designed for `360–430px` phones (and centered `420px` frame + docked `How it works` panel at `>= 1024px`) with light/dark theme, sticky `48px` bottom action bar, gear-opened Settings bottom sheet (mode, Newbie/Regular/Nerd segmented control, English/Hinglish, Templates only, Reset), `"Try to break it"` adversarial validator demo, and Tier 3 `"Did it work?"` range card.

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

Model B is **fitted on 4,420 overs (27,481 balls)** from `2024-03-01` to `2025-12-31` and evaluated chronologically on `2026-01-01+` matches (`1,439` overs, `8,970` balls with known batter hand + pace/spin bowler):

- **Honest summary:** *Phase explains almost all of this choice. Other factors added little on held-out data.* (`+0.510%` relative log-loss improvement over phase-only).
- **Hold-out ablation (`2026` test set, `n = 1,439` overs):**
  - `Phase only`: log-loss `0.55895` (baseline)
  - `Phase + venue tendency`: log-loss `0.55686` (`+0.374%` relative)
  - `Phase + recent form`: log-loss `0.55691` (`+0.365%` relative)
  - `Phase + venue + form`: log-loss `0.55549` (`+0.620%` relative)
  - `Phase + state + matchup`: log-loss `0.55802` (`+0.167%` relative)
  - `Full model (state + matchup + venue + form)`: log-loss `0.55610` (`+0.510%` relative; Brier `0.18692`, accuracy `71.65%`)
- **All-seasons phase-only baseline (`2008–2025`, `22,341` overs -> `2026` test):** log-loss `0.58152`.
- **Model A (8-class ball outcomes, Dirichlet-smoothed `alpha = 50`):** test log-loss `1.63208` vs. `1.63645` (phase baseline).

Full calibration bins (with `>5pp` predicted-vs-actual deviation flags) and cell counts are stored in [`metrics.json`](metrics.json).

---

## Scope & Honest Limits

- **Simulated match & scripted inputs:** The demo innings (`web/data/demo_match.json`) uses fictional teams (*Coastal Strikers* vs *Deccan Hawks*) and fictional players. Conditions (`dew`, `wind`), ground tendencies, and player recent-form chips in the demo are **scripted for the demo**, and field shuffles are tagged **`demo-scripted`** because the dataset has no fielder positions.
- **Inferences, not intentions:** The model learns what correlates with captains' pace-vs-spin choices, not their intentions. Factor share shows how much a factor mattered in the model, not the chance the captain thought it.
- **Domain assumptions kept separate:** Dew and wind have no data in `IPL-DATASET`, so heavy dew / breezy wind rules are labelled **`assumption, not fitted`** and are never mixed into fitted factor shares.
- **Validator limits:** The structured validator (`reasons_used` allow-list, banned-cause phrases in English and Hinglish, word/sentence caps, Newbie/Regular jargon ban, number/entity allow-lists, hedge check, and future-leakage guards) reduces invented causes, **but cannot catch every subtle invented cause — which is why explanations are kept short.**
- **Tier 3 counterfactual uncertainty:** The `"Did it work?"` card runs `2,000` seeded overs of the alternative bowler type using Model A and reports outcome ranges (`p10–p90`, min/max) and percentiles with *"One over is a small sample"* — never a pass/fail verdict.
- **Unconfirmed data origin:** Dataset metadata comes from [`ritesh-ojha/IPL-DATASET`](https://github.com/ritesh-ojha/IPL-DATASET) (**MIT License**, Copyright © 2022 Ritesh Ojha). Its README does not state the upstream origin of the match data, so provenance remains **unconfirmed**.

---

## API Docs Consulted

- **Groq Chat Completions & Supported Models:** `console.groq.com/docs/models` and `https://api.groq.com/openai/v1/chat/completions` (`GROQ_MODEL` env var), verified `2026-12-05`.
- **Google Gemini `generateContent` REST & `gemini-2.5-flash`:** `ai.google.dev` (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key`, `systemInstruction`, `generationConfig.maxOutputTokens`, and `thinkingConfig.thinkingBudget`), verified `2026-12-05`.

---

*Built with AI assistance using Google Antigravity (Gemini).*
