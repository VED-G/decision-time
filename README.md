# Why Did He Do That?

A mobile-first T20 live-match explainer for casual cricket fans. During a simulated T20 chase, the app explains why the fielding captain likely made each bowling change at the fan's chosen depth (**Newbie** / **Regular** / **Nerd**) and language (**English** / **Hinglish**), and evaluates each completed over against a seeded Monte Carlo counterfactual with honest uncertainty.

**Core principle:** *Code decides, the LLM only phrases.* Every probability, number, player name, and outcome range is computed deterministically in JavaScript from either hand-set fallback weights or data-fitted coefficients. Every LLM response passes a strict allow-list validator before display, and any rejection falls back to deterministic templates.

---

## Architecture

1. **Data & Training Pipeline (`/pipeline`)** — Python (`check_data.py`, `train.py`) verifies player coverage, fits **Model A** (8-outcome ball distribution smoothed toward phase baseline) and **Model B** (logistic regression predicting `P(spin)` vs `P(pace)` at over start) on `2024-03-01`–`2025-12-31` with a chronological `2026+` hold-out split, and exports compact JSON (`web/data/coefficients.json`, `metrics.json`).
2. **Pure JS Engine (`/web/engine`)** — Framework-free ES modules consume a plain ball-by-ball event format (`match_state.js`), rank the 5 candidate reasons via active weights (`reasons.js`), construct a strict allow-list (`facts.js`), validate LLM prose (`validator.js`), fall back to hand-written templates (`templates.js`), and run 2,000-trial seeded counterfactual simulations (`sim.js`).
3. **Serverless Phrasing API (`/api/explain.js`)** — Provider-agnostic endpoint (`Groq` primary -> `Gemini` fallback -> deterministic `template`) with short timeouts, `decisionId + level + language` caching, per-IP rate limiting, input size cap, and server-side validation.
4. **Mobile-First UI (`/web`)** — Single-screen light/dark interface with simulated-match banner, playback controls, fan level slider, English/Hinglish toggle, `"Templates only"` switch, `"Try to break it"` adversarial validator demo, `"Did it work?"` Monte Carlo range card, and live `"How it works"` telemetry panel.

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

## Hold-Out Metrics (Chronological Split)

Evaluated on `2026-01-01+` matches (`1,439` overs, `8,970` balls with known batter hand + pace/spin bowler) after training on `2024-03-01` to `2025-12-31` (`4,420` overs, `27,481` balls):

- **Model B (Captain Pace/Spin Choice) Test Log-Loss:** `0.55802` vs. `0.55895` (2024–2025 phase-only baseline) and `0.58152` (all-seasons 2008–2025 phase-only baseline, `22,341` overs).
- **Model B Brier Score / Accuracy:** `0.18874` / `70.05%`.
- **Model A (8-Class Ball Outcomes) Test Log-Loss:** `1.63208` vs. `1.63645` (phase-only baseline).

Full calibration bins and cell counts are stored in [`metrics.json`](metrics.json).

---

## Scope & Honest Limits

- **Simulated match only:** The demo innings (`web/data/demo_match.json`) uses fictional teams (*Coastal Strikers* vs *Deccan Hawks*) and fictional players with hand-assigned batting hands and bowling styles. No live match feed is connected.
- **Inferences, not intentions:** The model learns statistical patterns that correlate with captains' bowling-type choices (`pace` vs `spin`); it does not know what any captain was thinking.
- **Demo-scripted field shuffles:** The dataset contains no fielder positions, so only bowling changes are modelled. The 3 field shuffles in the demo are hand-scripted and visibly tagged **`Demo-scripted`**.
- **Hand-set vs. fitted weights:** The engine prefers `web/data/coefficients.json` (fitted on `27,481` balls from 2024–2025) when valid and falls back to `web/data/fallback_weights.json` (`demo assumptions`) otherwise, displaying the active source in the UI.
- **Modest predictive edge over phase alone:** Hold-out log-loss improves modestly over the 2024–2025 phase-only baseline (`0.55802` vs `0.55895`), reflecting that phase dominates pace/spin selection when granular match-ups (e.g., exact batter-vs-bowler-subtype history and pitch/ground wear) are absent.
- **One over is a small sample:** Tier 3 Monte Carlo comparisons (`2,000` seeded runs) report outcome ranges (`p10–p90`, min/max) and percentiles rather than pass/fail verdicts.

---

## Data Credits, Licence & API Docs

- **Dataset:** [`ritesh-ojha/IPL-DATASET`](https://github.com/ritesh-ojha/IPL-DATASET) — **MIT License** (Copyright © 2022 Ritesh Ojha).
  - Files used: `csv/Ball_By_Ball_Match_Data.csv` (`295,732` balls across `1,243` matches, `2008-04-18` to `2026-05-31`), `csv/Match_Info.csv`, and `csv/2024_players_details.csv` (`261` players).
  - **Provenance note:** The dataset repository README does not state the upstream origin of the match JSON/CSV files, so upstream provenance remains **unconfirmed**.
- **LLM API documentation consulted (verified 2026-12-05):**
  - Groq Chat Completions & Supported Models docs (`console.groq.com/docs/models`, `https://api.groq.com/openai/v1/chat/completions`, `GROQ_MODEL` env var).
  - Google Gemini `generateContent` REST & `gemini-2.5-flash` docs (`ai.google.dev`, `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key`, `systemInstruction`, `generationConfig.maxOutputTokens`, and `thinkingConfig.thinkingBudget`, `GEMINI_MODEL` env var).

---

*Built with AI assistance using Google Antigravity (Gemini).*
