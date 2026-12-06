# Decision Time

**Decision Time: why the captain made the call.** A mobile-first T20 live-match explainer for casual cricket fans. During a simulated T20 chase, it uses three AI components to explain why the fielding captain likely chose **pace vs. spin** at each mid-innings bowling change at the fan's chosen depth (**Newbie** / **Regular** / **Nerd**) and language (**English** / **Hinglish**):

1. **A fitted model** (`Model B`, logistic regression) that ranks likely pace-vs-spin reasons from centered linear feature contributions.
2. **A seeded simulation** (`Model A` + `2,000` counterfactual overs) that judges the move against alternatives with honest percentile ranges.
3. **Groq/Gemini LLMs** that paraphrase/explain the already-chosen decision in plain language.

**Live demo:** `<LIVE_URL>`

**Core principle:** *Code decides, the LLM only phrases.* Every probability, factor share, number, player name, and outcome range is computed deterministically in JavaScript, and every LLM reply must pass the strict client/server validator before display. Pre-generated validated explanations ([`web/data/pregenerated.json`](web/data/pregenerated.json)) are served first (`pre-generated (Groq)`), live `/api/explain` paraphrase calls (`live (Groq)` / `live (Gemini)`) run only for missing entries, and deterministic gender-neutral templates (`template`) act as the final fallback.

---

## Architecture

1. **Data & Training Pipeline (`/pipeline`)** — Python (`check_data.py`, `train.py`) fits **Model A** (8-outcome ball distribution smoothed toward phase baseline) and **Model B** (logistic regression predicting `P(spin)` vs `P(pace)` at over start, including leakage-free expanding venue tendency and rolling 5-match recent form) on `2024-03-01`–`2025-12-31`, evaluates chronologically on `2026+` with match-cluster bootstrap 95% confidence intervals, and exports compact JSON (`web/data/coefficients.json`, `metrics.json`).
2. **Pure JS Engine (`/web/engine`)** — Framework-free ES modules share configuration (`config.js`), parse standard ball-by-ball events (`match_state.js`), support **Key moments** (default) and **Full match** viewing modes (`ui_controller.js`), compute faithful centered linear contributions `dir * weight * (value - training_mean)` (`reasons.js`), enforce strict allow-lists (`facts.js`), validate causal hooks / banned phrases / jargon / caps (`validator.js`), render per-level plain-label templates (`templates.js`), and run 2,000-trial seeded counterfactual simulations (`sim.js`).
3. **Serverless Phrasing API (`/api/explain.js`)** — Provider-agnostic Vercel serverless endpoint (`Groq` primary -> `Gemini` fallback -> deterministic `template`) defaulting to **paraphrase mode** (`freeform` behind `llmMode: "freeform"` / `LLM_MODE=freeform`), returning `{"text": "...", "reasons_used": [...]}` with abuse protection and server-side validation.
4. **Mobile-First UI (`/web`)** — Three unified phone-width routes (`max-width: 420px` at every viewport) sharing the same card frame and persistent top disclaimer banner: landing (`/`), live demo (`/#demo` with header info icon, sticky `48px` bottom action bar, gear-opened Settings bottom sheet for mode / Newbie–Regular–Nerd / English–Hinglish / Templates-only / Reset, `"Try to break it"` adversarial validator demo, and Tier 3 `"Did it work?"` range card), and standalone `How it works` (`/#how` with stacked ablation cards, scrollable calibration table, scope/limits, and sticky `"Try the demo"` bar).

---

## Configuration & Abuse Limits (`web/engine/config.js`)

- **Cricket constants allow-list:** `[4, 5, 6, 10, 20]` (4-over limit, last 5 overs, first 6 overs, 10 wickets, 20 overs). All other allowed numbers come strictly from the decision's computed facts.
- **Reason display thresholds:**
  - `minPositiveContribution: 0.02` — minimum centered linear log-odds push toward the chosen bowler type for a factor to be credited.
  - `minTotalPositiveContribution: 0.05` — below this total positive push, the UI shows *"A typical choice here"* with no ranking bar.
  - `alternativeMinShare: 0.20` — minimum share (`20%`) for a secondary factor to be shown.
  - `dominantShareThreshold: 0.60` — when the top factor reaches `60%+`, the UI shows *"Mostly this one factor"*.
- **API abuse protection (`API_LIMITS`):**
  - `rateLimitMaxPerIp: 30` requests per `60,000 ms` (1 minute) per IP
  - `dailyRequestCap: 500` provider calls per UTC day (falls back cleanly to `"template"` once reached)
  - `maxOutputTokens: 200` tokens per LLM response
  - `maxInputBytes: 16,384` bytes (`16 KB`) max request payload
  - `timeoutMs: 4,500` ms per provider request
  - **Serverless note:** On Vercel, the in-code IP rate limit and daily cap are **per-instance best-effort** (serverless instances do not share memory across warm/cold containers). Real spend and billing limits must be configured directly in your **Groq** and **Gemini** dashboards.

---

## Running Locally & Deploying (Vercel)

### Prerequisites
- Node.js `>= 20`
- Python `3.12+` (only needed to re-run `/pipeline`)

### Start the App
```bash
# Optional: copy .env.example to .env and add GROQ_API_KEY / GEMINI_API_KEY
# Without keys, pre-generated explanations (49 entries) and templates work offline.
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
[`vercel.json`](vercel.json) sets `"buildCommand": null`, `"outputDirectory": "web"` (serving `/web` statically with `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`), and Vercel automatically bundles [`api/explain.js`](api/explain.js) at `/api/explain` on Node `>=20`.
1. Import the repository into Vercel (keep the default root directory).
2. Add environment variables in Vercel Project Settings -> Environment Variables (never commit `.env`): `GROQ_API_KEY`, `GEMINI_API_KEY`, `GROQ_MODEL`, `GEMINI_MODEL`, and `LLM_MODE` (`paraphrase`).
3. Set hard monthly/daily spend caps in the Groq and Gemini consoles (since in-code serverless limits are per-instance only).
4. Deploy and paste the assigned URL into the `Live demo` line above.

---

## Hold-Out Metrics & Ablation (Chronological Split)

Model B is **fitted on 4,420 overs (27,481 balls)** from `2024-03-01` to `2025-12-31` and evaluated chronologically on `2026-01-01+` matches (`1,439` overs across `74` matches, `8,970` balls with known batter hand + pace/spin bowler):

- **Honest summary:** *Phase explains almost all of this choice. Other factors added little on held-out data.* (`+0.510%` relative log-loss improvement over phase-only). Only factors whose 95% CI excludes zero (`Phase + venue tendency`) have measurable evidence; the others are shown because the fitted model weights them, not because held-out data proves they help.
- **Accuracy baselines:** Always-pace majority baseline `66.02%`; Phase-only `69.56%`; Full model `71.65%` (Brier `0.18692`).
- **Hold-out ablation (`2026` test set, 1,000 match-cluster bootstrap resamples for 95% CI vs. `phase_only`):**
  - `Phase only`: log-loss `0.55895`, acc `69.56%` (baseline)
  - `Phase + venue tendency`: log-loss `0.55686`, acc `69.56%`, 95% CI `[+0.00076, +0.00346]` (**CI excludes zero: true**)
  - `Phase + recent form`: log-loss `0.55691`, acc `71.51%`, 95% CI `[-0.00405, +0.00894]` (**CI excludes zero: false**)
  - `Phase + venue + form` (`plus_both`): log-loss `0.55549`, acc `71.65%`, 95% CI `[-0.00284, +0.01061]` (**CI excludes zero: false**)
  - `Phase + state + matchup`: log-loss `0.55802`, acc `70.05%`, 95% CI `[-0.00496, +0.00668]` (**CI excludes zero: false**)
  - `Full model (state + matchup + venue + form)`: log-loss `0.55610`, acc `71.65%`, 95% CI `[-0.00905, +0.01495]` (**CI excludes zero: false**)
- **Active model choice:** The full model is active because it carries the per-factor attribution coefficients (`plus_both` vs `full_model` difference 95% CI is `[-0.00680, +0.00858]`, statistically indistinguishable).
- **Calibration:** Bins with fewer than `30` samples (`1` bin: `80–100%`, `n=1`) are hidden; bins where `|pred - actual| > 5pp` are flagged in [`metrics.json`](metrics.json) and the panel (`60–80%` bin: `+7.04pp`).
- **Model A (8-class ball outcomes, Dirichlet-smoothed `alpha = 50`):** test log-loss `1.63208` vs. `1.63645` (phase baseline).

---

## Scope & Honest Limits

- **Pace vs. spin type only:** The model explains **pace vs. spin type, not the specific bowler** chosen by the captain.
- **Inferences, not intentions:** Factor shares measure centered linear contributions `weight * (value - training_mean)` inside the model, not what the captain was thinking.
- **Simulated match & scripted inputs:** The demo innings (`web/data/demo_match.json`) uses fictional teams (*Coastal Strikers* vs *Deccan Hawks*) and fictional players. **Dew, wind, pitch, and field shuffles (`demo-scripted`) are scripted for the demo** (the dataset has no fielder positions or weather/pitch logs). Venue (*how this ground has played for spin*) and form demo chips are tagged **`fitted weights, scripted inputs`**. Dew, wind, and pitch rules are **`assumption, not fitted`** and never mixed into fitted shares.
- **CIs show limited measurable lift:** Match-cluster bootstrap 95% CIs show only venue tendency has measurable lift over phase alone on held-out data; state, matchup, quota, and form CIs cross zero.
- **Validator limits:** Default **paraphrase mode**, `reasons_used` allow-listing, causal-clause keyword hooks, English/Hinglish banned-cause phrases, word/sentence caps, and Newbie/Regular jargon bans **reduce invented causes but cannot eliminate every subtle one — which is why explanations are kept short.**
- **Tier 3 counterfactual uncertainty:** The `"Did it work?"` card runs `2,000` seeded overs of the alternative bowler type using Model A and reports outcome ranges (`p10–p90`, min/max) and percentiles with *"One over is a small sample"* — never a pass/fail verdict.
- **Unconfirmed data origin:** Dataset metadata comes from [`ritesh-ojha/IPL-DATASET`](https://github.com/ritesh-ojha/IPL-DATASET) (**MIT License**, Copyright © 2022 Ritesh Ojha). Its README does not state the upstream origin of the match data, so provenance remains **unconfirmed**.

---

## API Docs Consulted

- **Groq Chat Completions & Supported Models:** `console.groq.com/docs/models` and `https://api.groq.com/openai/v1/chat/completions` (`GROQ_MODEL` env var), verified `2026-12-05`.
- **Google Gemini `generateContent` REST & `gemini-2.5-flash`:** `ai.google.dev` (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key`, `systemInstruction`, `generationConfig.maxOutputTokens`, and `thinkingConfig.thinkingBudget`), verified `2026-12-05`.

---

*Built with AI assistance using Google Antigravity (Gemini).*
