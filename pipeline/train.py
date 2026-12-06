"""Reproducible, seeded Tier 2 training pipeline for Model A (ball outcomes)
and Model B (captain bowling-type choice with venue tendency, rolling recent form,
and chronological hold-out ablation).

Reads raw CSVs from pipeline/.raw_data/ (from ritesh-ojha/IPL-DATASET, MIT license)
and exports:
  - web/data/coefficients.json
  - metrics.json (repo root) and web/data/metrics.json (synced copy for web UI)
"""

from __future__ import annotations

from collections import defaultdict, deque
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss

SEED = 2026
CUTOFF_2024 = pd.Timestamp("2024-03-01")
TEST_START_DATE = pd.Timestamp("2026-01-01")
SMOOTHING_ALPHA = 50.0
RECENT_FORM_N_MATCHES = 5
VENUE_PRIOR_ALPHA_OVERS = 30.0
ALTERNATIVE_MIN_SHARE = 0.20
DOMINANT_SHARE_THRESHOLD = 0.60
MIN_POSITIVE_CONTRIBUTION = 0.02
MIN_TOTAL_POSITIVE_CONTRIBUTION = 0.05
BOOTSTRAP_SAMPLES = 1000
MIN_CALIBRATION_BIN_COUNT = 30

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / ".raw_data"
COEFF_PATH = REPO_ROOT / "web" / "data" / "coefficients.json"
METRICS_ROOT_PATH = REPO_ROOT / "metrics.json"
METRICS_WEB_PATH = REPO_ROOT / "web" / "data" / "metrics.json"

OUTCOME_CLASSES = ["dot", "1", "2", "3", "4", "6", "wicket", "extra"]

BOWLING_STYLE_MAP = {
    # Pace (8 distinct styles)
    "rf": "pace",
    "rfm": "pace",
    "rmf": "pace",
    "rm": "pace",
    "lf": "pace",
    "lfm": "pace",
    "lmf": "pace",
    "lm": "pace",
    # Spin (5 distinct styles)
    "ob": "spin",
    "sla": "spin",
    "lb": "spin",
    "lbg": "spin",
    "lws": "spin",
    # Non-bowler (1 distinct value)
    "Na": "non-bowler",
}

CORE_FEATURES = [
    "phase_middle",
    "phase_death",
    "wickets_down",
    "req_rate_excess",
    "striker_lhb",
    "quota_spin_avail_diff",
    "prev_over_runs_high",
    "prev_over_boundaries",
    "set_batter_score",
]

VENUE_FEATURES = ["venue_spin_share_diff", "venue_spin_econ_diff"]
FORM_FEATURES = ["avail_spin_vs_pace_econ_diff", "batter_recent_sr_diff"]
ALL_FEATURES = CORE_FEATURES + VENUE_FEATURES + FORM_FEATURES


def get_phase(over_1based: int) -> str:
    if over_1based <= 6:
        return "powerplay"
    if over_1based <= 15:
        return "middle"
    return "death"


def classify_ball_outcome(row) -> str:
    if int(row["IsWicketDelivery"]) == 1:
        return "wicket"
    extras = int(row["ExtrasRun"])
    bat_run = int(row["BatsmanRun"])
    if extras > 0 and bat_run == 0:
        return "extra"
    if bat_run == 0:
        return "dot"
    if bat_run in (1, 2, 3, 4, 6):
        return str(bat_run)
    return "4" if bat_run == 5 else "6"


def print_bowling_style_mapping(players: pd.DataFrame) -> None:
    distinct = set(players["bowlingStyles"].fillna("Na").astype(str))
    unmapped = distinct - set(BOWLING_STYLE_MAP.keys())
    if unmapped:
        raise ValueError(f"Unmapped bowlingStyles detected: {unmapped}")

    counts = players["bowlingStyles"].fillna("Na").astype(str).value_counts()
    long_map = (
        players[["bowlingStyles", "longBowlingStyles"]]
        .fillna("Na")
        .drop_duplicates()
        .set_index("bowlingStyles")["longBowlingStyles"]
        .to_dict()
    )
    print("=== BOWLING STYLES -> PACE / SPIN / NON-BOWLER ===")
    for style in sorted(BOWLING_STYLE_MAP, key=lambda s: (BOWLING_STYLE_MAP[s], -int(counts.get(s, 0)))):
        print(f"  {style!r:6s} ({long_map.get(style, 'Na'):24s}) -> {BOWLING_STYLE_MAP[style]:10s} (n={int(counts.get(style, 0))})")


def load_raw_data() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    balls = pd.read_csv(RAW_DIR / "Ball_By_Ball_Match_Data.csv")
    matches = pd.read_csv(RAW_DIR / "Match_Info.csv")
    players = pd.read_csv(RAW_DIR / "2024_players_details.csv")

    print_bowling_style_mapping(players)

    matches["match_date_dt"] = pd.to_datetime(matches["match_date"], errors="raise")
    m_cols = ["match_number", "match_date_dt", "venue", "team1", "team2", "team1_players", "team2_players"]
    m_sub = matches[m_cols].drop_duplicates(subset=["match_number"])
    balls = balls.merge(m_sub, left_on="ID", right_on="match_number", how="left")
    if balls["match_date_dt"].isna().any():
        raise ValueError("Some balls failed to match a valid match_date in Match_Info.csv")

    balls = balls.sort_values(["match_date_dt", "ID", "Innings", "Overs", "BallNumber"]).reset_index(drop=True)
    return balls, matches, players


def build_player_lookup(players: pd.DataFrame) -> tuple[dict[str, str], dict[str, str]]:
    bat_hand: dict[str, str] = {}
    bowl_type: dict[str, str] = {}
    for _, row in players.iterrows():
        name = str(row["Name"]).strip()
        bat_hand[name] = str(row["battingStyles"]).strip()
        raw_style = "Na" if pd.isna(row["bowlingStyles"]) else str(row["bowlingStyles"]).strip()
        bowl_type[name] = BOWLING_STYLE_MAP[raw_style]
    return bat_hand, bowl_type


def extract_over_decisions(
    balls: pd.DataFrame,
    bat_hand: dict[str, str],
    bowl_type: dict[str, str],
    require_known_matchup: bool,
) -> pd.DataFrame:
    """Build per-over feature rows identically to web/engine/reasons.js extractFeatures().

    Venue tendency and rolling recent form (last N matches) are computed strictly
    from earlier matches prior to each match (zero future leakage).
    """
    records = []

    inn1_totals = (
        balls[balls["Innings"] == 1]
        .groupby("ID")["TotalRun"]
        .sum()
        .to_dict()
    )

    # Expanding prior stats (updated ONLY after a match finishes)
    global_overs = 0
    global_spin_overs = 0
    global_runs = 0
    global_spin_runs = 0
    global_balls_faced = 0
    global_batter_runs = 0

    venue_stats: dict[str, dict[str, float]] = defaultdict(
        lambda: {"overs": 0.0, "spin_overs": 0.0, "runs": 0.0, "spin_runs": 0.0}
    )
    bowler_history: dict[str, deque] = defaultdict(lambda: deque(maxlen=RECENT_FORM_N_MATCHES))
    batter_history: dict[str, deque] = defaultdict(lambda: deque(maxlen=RECENT_FORM_N_MATCHES))

    for match_id, match_df in balls.groupby("ID", sort=False):
        match_date = match_df["match_date_dt"].iloc[0]
        venue = str(match_df["venue"].iloc[0] if pd.notna(match_df["venue"].iloc[0]) else "Unknown").strip()

        # Pre-match expanding global & venue baselines (zero leakage)
        g_spin_share = (global_spin_overs / global_overs) if global_overs > 0 else 0.35
        g_econ = (global_runs / global_overs) if global_overs > 0 else 8.5
        g_spin_econ = (global_spin_runs / global_spin_overs) if global_spin_overs > 0 else 8.0
        g_sr = ((global_batter_runs * 100.0) / global_balls_faced) if global_balls_faced > 0 else 135.0

        vs = venue_stats[venue]
        v_spin_share = (vs["spin_overs"] + VENUE_PRIOR_ALPHA_OVERS * g_spin_share) / (vs["overs"] + VENUE_PRIOR_ALPHA_OVERS)
        v_spin_share_diff = max(-0.35, min(0.35, v_spin_share - g_spin_share))

        v_spin_econ = (vs["spin_runs"] + (VENUE_PRIOR_ALPHA_OVERS * 0.4) * g_spin_econ) / (
            vs["spin_overs"] + (VENUE_PRIOR_ALPHA_OVERS * 0.4)
        )
        v_spin_econ_diff = max(-1.5, min(1.5, (v_spin_econ - g_spin_econ) / 2.0))

        # Per-match accumulators to update after this match finishes
        match_overs = 0
        match_spin_overs = 0
        match_runs = 0
        match_spin_runs = 0
        match_batter_runs_total = 0
        match_balls_faced_total = 0
        match_bowler_agg: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])  # runs, overs
        match_batter_agg: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])  # runs, balls

        for innings, inn_df in match_df.groupby("Innings", sort=True):
            batting_team = str(inn_df["BattingTeam"].iloc[0])
            team1 = str(inn_df["team1"].iloc[0])
            team2 = str(inn_df["team2"].iloc[0])

            if batting_team == team1:
                bowling_xi_raw = str(inn_df["team2_players"].iloc[0])
            elif batting_team == team2:
                bowling_xi_raw = str(inn_df["team1_players"].iloc[0])
            else:
                bowling_xi_raw = ""

            bowling_xi = [p.strip() for p in bowling_xi_raw.split(",") if p.strip()]
            squad_pace = sum(1 for p in bowling_xi if bowl_type.get(p) == "pace")
            squad_spin = sum(1 for p in bowling_xi if bowl_type.get(p) == "spin")

            target = (int(inn1_totals.get(match_id, 0)) + 1) if innings == 2 and match_id in inn1_totals else None

            runs_so_far = 0
            wickets_down = 0
            legal_balls = 0
            prev_over_runs = 0
            prev_over_boundaries = 0
            bowler_overs: dict[str, int] = {}
            batter_balls: dict[str, int] = {}

            for over_0, over_df in inn_df.groupby("Overs", sort=True):
                over_1 = int(over_0) + 1
                first_ball = over_df.iloc[0]
                bowler = str(first_ball["Bowler"]).strip()
                striker = str(first_ball["Batter"]).strip()

                b_type = bowl_type.get(bowler, "unknown")
                s_hand = bat_hand.get(striker, "unknown")

                pace_used = sum(cnt for name, cnt in bowler_overs.items() if bowl_type.get(name) == "pace")
                spin_used = sum(cnt for name, cnt in bowler_overs.items() if bowl_type.get(name) == "spin")
                pace_rem = max(0, max(squad_pace, 3) * 4 - pace_used)
                spin_rem = max(0, max(squad_spin, 2) * 4 - spin_used)

                balls_rem = max(1, 120 - legal_balls)
                if target is not None:
                    runs_req = max(0, target - runs_so_far)
                    req_rate = (runs_req * 6.0) / balls_rem
                    req_rate_excess = max(-4.0, min(10.0, req_rate - 8.5)) / 4.0
                else:
                    req_rate_excess = 0.0

                # Pre-decision rolling recent form from strictly prior matches (zero target-bowler leakage):
                # compare available spin vs pace bowlers' recent 5-match economy in the bowling XI
                avail_spin_econs = []
                avail_pace_econs = []
                for p_name in bowling_xi:
                    p_bt = bowl_type.get(p_name)
                    if p_bt not in ("spin", "pace"):
                        continue
                    if bowler_overs.get(p_name, 0) >= 4:
                        continue
                    ph = bowler_history[p_name]
                    if len(ph) > 0:
                        p_runs = sum(x[0] for x in ph)
                        p_ov = sum(x[1] for x in ph)
                        p_econ = (p_runs + 2.0 * g_econ) / (p_ov + 2.0)
                    else:
                        p_econ = g_econ
                    if p_bt == "spin":
                        avail_spin_econs.append(p_econ)
                    else:
                        avail_pace_econs.append(p_econ)

                mean_spin_econ = sum(avail_spin_econs) / len(avail_spin_econs) if avail_spin_econs else g_econ
                mean_pace_econ = sum(avail_pace_econs) / len(avail_pace_econs) if avail_pace_econs else g_econ
                avail_econ_diff = max(-2.0, min(2.0, (mean_spin_econ - mean_pace_econ) / 2.0))

                sh = batter_history[striker]
                if len(sh) > 0:
                    s_hist_runs = sum(x[0] for x in sh)
                    s_hist_balls = sum(x[1] for x in sh)
                    s_sr = ((s_hist_runs * 100.0) + 20.0 * g_sr) / (s_hist_balls + 20.0)
                    batter_sr_diff = max(-2.0, min(2.0, (s_sr - g_sr) / 30.0))
                else:
                    batter_sr_diff = 0.0

                phase = get_phase(over_1)
                phase_middle = 1.0 if phase == "middle" else 0.0
                phase_death = 1.0 if phase == "death" else 0.0
                striker_lhb = 1.0 if s_hand == "lhb" else 0.0
                quota_diff = max(-1.0, min(1.0, (spin_rem - pace_rem) / 8.0))
                prev_runs_high = max(0.0, prev_over_runs - 9.0) / 8.0 if over_1 > 1 else 0.0
                prev_bnd_scaled = min(4.0, float(prev_over_boundaries)) / 2.0 if over_1 > 1 else 0.0
                set_batter = max(0.0, float(batter_balls.get(striker, 0)) - 12.0) / 18.0

                include = True
                if require_known_matchup:
                    include = (b_type in ("pace", "spin")) and (s_hand in ("rhb", "lhb"))
                elif b_type not in ("pace", "spin"):
                    include = False

                if include:
                    records.append({
                        "match_id": int(match_id),
                        "match_date": match_date,
                        "innings": int(innings),
                        "over": over_1,
                        "phase": phase,
                        "bowler_type": b_type,
                        "y_spin": 1 if b_type == "spin" else 0,
                        "phase_middle": phase_middle,
                        "phase_death": phase_death,
                        "wickets_down": min(10, wickets_down) / 10.0,
                        "req_rate_excess": req_rate_excess,
                        "striker_lhb": striker_lhb,
                        "quota_spin_avail_diff": quota_diff,
                        "prev_over_runs_high": prev_runs_high,
                        "prev_over_boundaries": prev_bnd_scaled,
                        "set_batter_score": set_batter,
                        "venue_spin_share_diff": v_spin_share_diff,
                        "venue_spin_econ_diff": v_spin_econ_diff,
                        "avail_spin_vs_pace_econ_diff": avail_econ_diff,
                        "batter_recent_sr_diff": batter_sr_diff,
                    })

                over_runs = int(over_df["TotalRun"].sum())
                over_wkts = int(over_df["IsWicketDelivery"].sum())
                over_bnds = int(over_df["BatsmanRun"].isin([4, 6]).sum())

                extra_str = over_df["ExtraType"].fillna("").astype(str)
                is_legal = ~extra_str.str.contains("wides|noballs", regex=True)
                legal_balls += int(is_legal.sum())

                if b_type in ("pace", "spin"):
                    match_overs += 1
                    match_runs += over_runs
                    if b_type == "spin":
                        match_spin_overs += 1
                        match_spin_runs += over_runs
                    match_bowler_agg[bowler][0] += over_runs
                    match_bowler_agg[bowler][1] += 1.0

                for _, b_row in over_df.iterrows():
                    bat_name = str(b_row["Batter"]).strip()
                    et = "" if pd.isna(b_row["ExtraType"]) else str(b_row["ExtraType"])
                    bat_r = int(b_row["BatsmanRun"])
                    if "wides" not in et:
                        batter_balls[bat_name] = batter_balls.get(bat_name, 0) + 1
                        match_batter_agg[bat_name][1] += 1.0
                        match_balls_faced_total += 1
                    match_batter_agg[bat_name][0] += bat_r
                    match_batter_runs_total += bat_r

                runs_so_far += over_runs
                wickets_down += over_wkts
                bowler_overs[bowler] = bowler_overs.get(bowler, 0) + 1
                prev_over_runs = over_runs
                prev_over_boundaries = over_bnds

        # Update expanding stats AFTER the match completes
        global_overs += match_overs
        global_spin_overs += match_spin_overs
        global_runs += match_runs
        global_spin_runs += match_spin_runs
        global_batter_runs += match_batter_runs_total
        global_balls_faced += match_balls_faced_total

        vs["overs"] += match_overs
        vs["spin_overs"] += match_spin_overs
        vs["runs"] += match_runs
        vs["spin_runs"] += match_spin_runs

        for b_name, (r_sum, ov_sum) in match_bowler_agg.items():
            if ov_sum > 0:
                bowler_history[b_name].append((r_sum, ov_sum))
        for s_name, (r_sum, bl_sum) in match_batter_agg.items():
            if bl_sum > 0:
                batter_history[s_name].append((r_sum, bl_sum))

    return pd.DataFrame(records)


def fit_model_a(balls_2024: pd.DataFrame, bat_hand: dict[str, str], bowl_type: dict[str, str]) -> tuple[dict, dict]:
    df = balls_2024.copy()
    df["batter_hand"] = df["Batter"].astype(str).str.strip().map(bat_hand)
    df["bowler_type"] = df["Bowler"].astype(str).str.strip().map(bowl_type)
    df = df[df["batter_hand"].isin(["rhb", "lhb"]) & df["bowler_type"].isin(["pace", "spin"])].copy()

    df["over_1"] = df["Overs"].astype(int) + 1
    df["phase"] = df["over_1"].map(get_phase)
    df["outcome"] = df.apply(classify_ball_outcome, axis=1)

    train_df = df[df["match_date_dt"] < TEST_START_DATE]
    test_df = df[df["match_date_dt"] >= TEST_START_DATE]

    phase_baseline: dict[str, dict[str, float]] = {}
    for phase in ("powerplay", "middle", "death"):
        p_sub = train_df[train_df["phase"] == phase]
        vc = p_sub["outcome"].value_counts()
        total = float(len(p_sub))
        probs = {k: float((vc.get(k, 0) + 0.5) / (total + 0.5 * len(OUTCOME_CLASSES))) for k in OUTCOME_CLASSES}
        s = sum(probs.values())
        phase_baseline[phase] = {k: round(v / s, 6) for k, v in probs.items()}

    cells: dict[str, dict[str, float]] = {}
    cell_counts: dict[str, int] = {}
    for phase in ("powerplay", "middle", "death"):
        base = phase_baseline[phase]
        for bt in ("pace", "spin"):
            for bh in ("rhb", "lhb"):
                key = f"{phase}|{bt}|{bh}"
                sub = train_df[
                    (train_df["phase"] == phase)
                    & (train_df["bowler_type"] == bt)
                    & (train_df["batter_hand"] == bh)
                ]
                vc = sub["outcome"].value_counts()
                n = len(sub)
                cell_counts[key] = int(n)
                smoothed = {
                    k: (float(vc.get(k, 0)) + SMOOTHING_ALPHA * base[k]) / (n + SMOOTHING_ALPHA)
                    for k in OUTCOME_CLASSES
                }
                s = sum(smoothed.values())
                cells[key] = {k: round(v / s, 6) for k, v in smoothed.items()}

    def eval_multiclass_logloss(eval_df: pd.DataFrame, use_cells: bool) -> float:
        losses = []
        for _, row in eval_df.iterrows():
            phase = row["phase"]
            if use_cells:
                key = f"{phase}|{row['bowler_type']}|{row['batter_hand']}"
                p = cells[key][row["outcome"]]
            else:
                p = phase_baseline[phase][row["outcome"]]
            losses.append(-math.log(max(1e-9, p)))
        return float(np.mean(losses))

    test_ll_model = eval_multiclass_logloss(test_df, use_cells=True)
    test_ll_phase = eval_multiclass_logloss(test_df, use_cells=False)

    model_a_export = {
        "description": f"Empirical ball-outcome probabilities smoothed toward phase baseline (alpha={int(SMOOTHING_ALPHA)}), fitted on 2024-2025 balls.",
        "outcomes": OUTCOME_CLASSES,
        "smoothingAlpha": SMOOTHING_ALPHA,
        "phaseBaseline": phase_baseline,
        "cells": cells,
    }
    model_a_metrics = {
        "trainBalls": int(len(train_df)),
        "testBalls": int(len(test_df)),
        "testLogLoss": round(test_ll_model, 5),
        "phaseBaselineTestLogLoss": round(test_ll_phase, 5),
        "cellTrainCounts": cell_counts,
    }
    return model_a_export, model_a_metrics


def build_calibration_table(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 5) -> tuple[list[dict], int]:
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    rows = []
    omitted_small = 0
    for i in range(n_bins):
        lo, hi = edges[i], edges[i + 1]
        if i == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        cnt = int(mask.sum())
        if cnt == 0:
            continue
        if cnt < MIN_CALIBRATION_BIN_COUNT:
            omitted_small += 1
            continue
        mean_pred = float(y_prob[mask].mean())
        actual_rate = float(y_true[mask].mean())
        diff_pp = round((mean_pred - actual_rate) * 100.0, 2)
        rows.append({
            "binLabel": f"{int(lo * 100)}–{int(hi * 100)}%",
            "count": cnt,
            "meanPred": round(mean_pred, 4),
            "actualRate": round(actual_rate, 4),
            "diffPctPts": diff_pp,
            "flagOver5pp": bool(abs(mean_pred - actual_rate) > 0.05),
        })
    return rows, omitted_small


def bootstrap_ll_improvement_ci(
    match_ids: np.ndarray,
    y_true: np.ndarray,
    p_base: np.ndarray,
    p_cand: np.ndarray,
    n_boot: int = BOOTSTRAP_SAMPLES,
    seed: int = SEED,
) -> tuple[float, float, bool]:
    """Match-cluster bootstrap 95% CI for (log_loss_base - log_loss_cand)."""
    eps = 1e-15
    pb = np.clip(p_base, eps, 1.0 - eps)
    pc = np.clip(p_cand, eps, 1.0 - eps)
    ll_b = -(y_true * np.log(pb) + (1.0 - y_true) * np.log(1.0 - pb))
    ll_c = -(y_true * np.log(pc) + (1.0 - y_true) * np.log(1.0 - pc))
    diff_per_over = ll_b - ll_c

    unique_matches = np.unique(match_ids)
    match_sums = np.array([diff_per_over[match_ids == m].sum() for m in unique_matches])
    match_counts = np.array([(match_ids == m).sum() for m in unique_matches], dtype=float)

    rng = np.random.default_rng(seed)
    n_m = len(unique_matches)
    boot_deltas = np.empty(n_boot, dtype=float)
    for b in range(n_boot):
        idx = rng.integers(0, n_m, size=n_m)
        boot_deltas[b] = match_sums[idx].sum() / match_counts[idx].sum()

    lo = float(np.percentile(boot_deltas, 2.5))
    hi = float(np.percentile(boot_deltas, 97.5))
    excludes_zero = bool(lo > 0.0 or hi < 0.0)
    return round(lo, 5), round(hi, 5), excludes_zero


def fit_and_eval_subset(
    train_df: pd.DataFrame,
    test_df: pd.DataFrame,
    feature_cols: list[str],
    c_reg: float = 1.0,
) -> tuple[LogisticRegression, np.ndarray, float, float, float]:
    X_tr = train_df[feature_cols].to_numpy(dtype=float)
    y_tr = train_df["y_spin"].to_numpy(dtype=int)
    X_te = test_df[feature_cols].to_numpy(dtype=float)
    y_te = test_df["y_spin"].to_numpy(dtype=int)

    clf = LogisticRegression(C=c_reg, max_iter=1000, solver="lbfgs", random_state=SEED)
    clf.fit(X_tr, y_tr)
    p_te = clf.predict_proba(X_te)[:, 1]
    ll = float(log_loss(y_te, p_te, labels=[0, 1]))
    brier = float(brier_score_loss(y_te, p_te))
    acc = float(((p_te >= 0.5).astype(int) == y_te).mean())
    return clf, p_te, ll, brier, acc


def main() -> None:
    np.random.seed(SEED)
    balls, matches, players = load_raw_data()
    bat_hand, bowl_type = build_player_lookup(players)

    all_bat_known = balls["Batter"].astype(str).str.strip().isin(bat_hand)
    all_bowl_known = balls["Bowler"].astype(str).str.strip().map(lambda x: bowl_type.get(x) in ("pace", "spin"))
    all_both = all_bat_known & all_bowl_known

    balls_2024 = balls[balls["match_date_dt"] >= CUTOFF_2024].copy()
    b24_bat_known = balls_2024["Batter"].astype(str).str.strip().isin(bat_hand)
    b24_bowl_known = balls_2024["Bowler"].astype(str).str.strip().map(lambda x: bowl_type.get(x) in ("pace", "spin"))
    b24_both = b24_bat_known & b24_bowl_known

    print(f"\nCoverage all seasons ({len(balls):,} balls): both known = {all_both.mean()*100:.2f}%")
    print(f"Coverage 2024-03+    ({len(balls_2024):,} balls): both known = {b24_both.mean()*100:.2f}%")

    model_a_export, model_a_metrics = fit_model_a(balls_2024, bat_hand, bowl_type)

    overs_2024 = extract_over_decisions(balls_2024, bat_hand, bowl_type, require_known_matchup=True)
    train_overs = overs_2024[overs_2024["match_date"] < TEST_START_DATE].copy()
    test_overs = overs_2024[overs_2024["match_date"] >= TEST_START_DATE].copy()
    y_test = test_overs["y_spin"].to_numpy(dtype=int)

    # Ablation ladder requested: phase-only, + venue, + form, + both, plus full state+matchup model
    phase_cols = ["phase_middle", "phase_death"]
    _, p_phase, ll_phase, brier_phase, acc_phase = fit_and_eval_subset(train_overs, test_overs, phase_cols, c_reg=1e6)
    _, p_pv, ll_phase_venue, brier_pv, acc_pv = fit_and_eval_subset(train_overs, test_overs, phase_cols + VENUE_FEATURES)
    _, p_pf, ll_phase_form, brier_pf, acc_pf = fit_and_eval_subset(train_overs, test_overs, phase_cols + FORM_FEATURES)
    clf_pb, p_pb, ll_phase_both, brier_pb, acc_pb = fit_and_eval_subset(train_overs, test_overs, phase_cols + VENUE_FEATURES + FORM_FEATURES)

    _, p_core, ll_core, brier_core, acc_core = fit_and_eval_subset(train_overs, test_overs, CORE_FEATURES)
    clf_full, p_full, ll_full, brier_full, acc_full = fit_and_eval_subset(train_overs, test_overs, ALL_FEATURES)

    # All-seasons phase-only baseline
    overs_all = extract_over_decisions(balls, bat_hand, bowl_type, require_known_matchup=False)
    train_all = overs_all[overs_all["match_date"] < TEST_START_DATE]
    clf_phase_all = LogisticRegression(C=1e6, max_iter=500, solver="lbfgs", random_state=SEED)
    clf_phase_all.fit(train_all[phase_cols].to_numpy(dtype=float), train_all["y_spin"].to_numpy(dtype=int))
    p_phase_all = clf_phase_all.predict_proba(test_overs[phase_cols].to_numpy(dtype=float))[:, 1]
    ll_phase_all = float(log_loss(y_test, p_phase_all, labels=[0, 1]))

    test_match_ids = test_overs["match_id"].to_numpy(dtype=int)
    always_pace_acc = float((y_test == 0).mean())

    def ablation_row(ab_id: str, label: str, n_feat: int, p_cand: np.ndarray, ll: float, brier: float, acc: float) -> dict:
        delta = ll_phase - ll
        rel_pct = (delta / ll_phase) * 100.0 if ll_phase > 0 else 0.0
        if ab_id == "phase_only":
            ci_lo, ci_hi, ci_excl = 0.0, 0.0, False
        else:
            ci_lo, ci_hi, ci_excl = bootstrap_ll_improvement_ci(test_match_ids, y_test, p_phase, p_cand)
        return {
            "id": ab_id,
            "label": label,
            "featuresCount": n_feat,
            "testLogLoss": round(ll, 5),
            "testBrierScore": round(brier, 5),
            "testAccuracy": round(acc, 4),
            "deltaVsPhaseOnly": round(delta, 5),
            "relativeLiftPct": round(rel_pct, 3),
            "ci95Low": ci_lo,
            "ci95High": ci_hi,
            "ciExcludesZero": ci_excl,
        }

    ablation = [
        ablation_row("phase_only", "Phase only", len(phase_cols), p_phase, ll_phase, brier_phase, acc_phase),
        ablation_row("plus_venue", "Phase + venue tendency", len(phase_cols + VENUE_FEATURES), p_pv, ll_phase_venue, brier_pv, acc_pv),
        ablation_row("plus_form", "Phase + recent form", len(phase_cols + FORM_FEATURES), p_pf, ll_phase_form, brier_pf, acc_pf),
        ablation_row("plus_both", "Phase + venue + form", len(phase_cols + VENUE_FEATURES + FORM_FEATURES), p_pb, ll_phase_both, brier_pb, acc_pb),
        ablation_row("core_state_matchup", "Phase + state + matchup", len(CORE_FEATURES), p_core, ll_core, brier_core, acc_core),
        ablation_row("full_model", "Full model (state + matchup + venue + form)", len(ALL_FEATURES), p_full, ll_full, brier_full, acc_full),
    ]

    # Compare plus_both vs full_model on held-out log-loss
    better_model_id = "plus_both" if ll_phase_both < ll_full else "full_model"
    pb_vs_full_ci = bootstrap_ll_improvement_ci(test_match_ids, y_test, p_full, p_pb)

    calibration, omitted_cal_bins = build_calibration_table(y_test, p_full, n_bins=5)
    rel_lift_full = ((ll_phase - ll_full) / ll_phase) * 100.0 if ll_phase > 0 else 0.0

    features_dict = {
        name: round(float(coef), 6)
        for name, coef in zip(ALL_FEATURES, clf_full.coef_[0])
    }
    feature_means_dict = {
        name: round(float(train_overs[name].mean()), 6)
        for name in ALL_FEATURES
    }

    train_overs_count = int(len(train_overs))
    train_balls_count = int(model_a_metrics["trainBalls"])

    coefficients_export = {
        "schemaVersion": 3,
        "weightsSource": f"fitted on {train_overs_count:,} overs ({train_balls_count:,} balls)",
        "fitted": True,
        "fittedOnBalls": train_balls_count,
        "fittedOnDecisions": train_overs_count,
        "seed": SEED,
        "uiConfig": {
            "alternativeMinShare": ALTERNATIVE_MIN_SHARE,
            "dominantShareThreshold": DOMINANT_SHARE_THRESHOLD,
            "minPositiveContribution": MIN_POSITIVE_CONTRIBUTION,
            "minTotalPositiveContribution": MIN_TOTAL_POSITIVE_CONTRIBUTION,
            "recentFormMatches": RECENT_FORM_N_MATCHES,
        },
        "modelB": {
            "description": "Logistic regression predicting P(spin) vs P(pace) at over start (not individual bowler), fitted on 2024-2025 IPL-DATASET overs.",
            "activeModelId": "full_model",
            "modelSelectionNote": (
                "plus_both achieved slightly lower held-out log-loss than full_model, "
                "but the difference is tiny and full_model retains state/matchup/quota coefficients needed for per-factor attribution."
                if better_model_id == "plus_both"
                else "full_model achieved the lowest held-out log-loss."
            ),
            "intercept": round(float(clf_full.intercept_[0]), 6),
            "features": features_dict,
            "featureMeans": feature_means_dict,
            "reasonFeatureGroups": {
                "phase": ["phase_middle", "phase_death"],
                "matchup": ["striker_lhb"],
                "quota": ["quota_spin_avail_diff"],
                "recent_boundaries": ["prev_over_runs_high", "prev_over_boundaries"],
                "set_batter": ["set_batter_score", "wickets_down"],
                "venue": ["venue_spin_share_diff", "venue_spin_econ_diff"],
                "form": ["avail_spin_vs_pace_econ_diff", "batter_recent_sr_diff"],
            },
        },
        "modelA": model_a_export,
    }

    metrics_export = {
        "dataset": {
            "repo": "ritesh-ojha/IPL-DATASET",
            "license": "MIT",
            "provenance": "unconfirmed (upstream origin not stated in dataset README)",
            "totalBallsAllSeasons": int(len(balls)),
            "totalMatchesAllSeasons": int(matches["match_number"].nunique()),
            "dateRangeAllSeasons": [
                str(matches["match_date_dt"].min().date()),
                str(matches["match_date_dt"].max().date()),
            ],
            "bothKnownAllSeasonsPct": round(float(all_both.mean() * 100), 2),
            "totalBalls2024Plus": int(len(balls_2024)),
            "matches2024Plus": int(balls_2024["ID"].nunique()),
            "bothKnown2024PlusPct": round(float(b24_both.mean() * 100), 2),
            "recentFormWindowMatches": RECENT_FORM_N_MATCHES,
            "bowlingStylesMapping": BOWLING_STYLE_MAP,
        },
        "split": {
            "method": "chronological by match_date",
            "trainWindow": "2024-03-01 to 2025-12-31",
            "testWindow": "2026-01-01 onward",
            "allSeasonsBaselineTrainWindow": "2008-04-18 to 2025-12-31",
        },
        "modelA": model_a_metrics,
        "modelB": {
            "trainDecisions": train_overs_count,
            "trainBalls": train_balls_count,
            "testDecisions": int(len(test_overs)),
            "testBalls": int(model_a_metrics["testBalls"]),
            "allSeasonsPhaseBaselineTrainDecisions": int(len(train_all)),
            "testSpinRate": round(float(y_test.mean()), 4),
            "alwaysPaceAccuracy": round(always_pace_acc, 4),
            "testLogLoss": round(ll_full, 5),
            "baselineLogLoss": round(ll_phase, 5),
            "relativeImprovementPct": round(rel_lift_full, 3),
            "allSeasonsPhaseBaselineLogLoss": round(ll_phase_all, 5),
            "testBrierScore": round(brier_full, 5),
            "testAccuracy": round(acc_full, 4),
            "betterHeldOutModel": better_model_id,
            "plusBothVsFullCi95": [pb_vs_full_ci[0], pb_vs_full_ci[1]],
            "plusBothVsFullCiExcludesZero": pb_vs_full_ci[2],
            "ablation": ablation,
            "calibrationMinBinCount": MIN_CALIBRATION_BIN_COUNT,
            "calibrationOmittedSmallBins": omitted_cal_bins,
            "calibration": calibration,
        },
    }

    COEFF_PATH.parent.mkdir(parents=True, exist_ok=True)
    COEFF_PATH.write_text(json.dumps(coefficients_export, indent=2) + "\n", encoding="utf-8")
    METRICS_ROOT_PATH.write_text(json.dumps(metrics_export, indent=2) + "\n", encoding="utf-8")
    METRICS_WEB_PATH.write_text(json.dumps(metrics_export, indent=2) + "\n", encoding="utf-8")

    print("\n=== MODEL B HOLD-OUT ABLATION (2026 TEST SET) ===")
    for row in ablation:
        print(
            f"  {row['id']:20s}: LL={row['testLogLoss']:.5f} "
            f"(delta={row['deltaVsPhaseOnly']:+.5f}, 95% CI=[{row['ci95Low']:+.5f}, {row['ci95High']:+.5f}], "
            f"CI_excl_0={row['ciExcludesZero']}, acc={row['testAccuracy']:.4f})"
        )
    print(f"\nAlways-pace accuracy baseline={always_pace_acc:.4f}, Full model Acc={acc_full:.4f}, Brier={brier_full:.5f}")
    print(f"Better held-out log-loss model: {better_model_id} (plus_both vs full_model CI={pb_vs_full_ci})")
    print(f"Calibration table (bins >= {MIN_CALIBRATION_BIN_COUNT} samples; omitted {omitted_cal_bins} small bin(s)):")
    for row in calibration:
        flag = " [>5pp]" if row["flagOver5pp"] else ""
        print(f"  {row['binLabel']:8s} n={row['count']:4d} pred={row['meanPred']:.3f} actual={row['actualRate']:.3f} diff={row['diffPctPts']:+.2f}pp{flag}")
    print(f"Wrote {COEFF_PATH} ({COEFF_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
