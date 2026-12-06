"""Reproducible, seeded Tier 2 training pipeline for Model A (ball outcomes)
and Model B (captain bowling-type choice).

Reads raw CSVs from pipeline/.raw_data/ (from ritesh-ojha/IPL-DATASET, MIT license)
and exports:
  - web/data/coefficients.json
  - metrics.json (repo root) and web/data/metrics.json (synced copy for web UI)
"""

from __future__ import annotations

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

FEATURE_NAMES = [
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
    # Rare 5 or 7 runs (overthrows): map to 4 or 6 to preserve 8-class support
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
    m_cols = ["match_number", "match_date_dt", "team1", "team2", "team1_players", "team2_players"]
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
    """Build per-over feature rows identically to web/engine/reasons.js extractFeatures()."""
    records = []

    # Precompute 1st innings totals per match for 2nd-innings target
    inn1_totals = (
        balls[balls["Innings"] == 1]
        .groupby("ID")["TotalRun"]
        .sum()
        .to_dict()
    )

    for (match_id, innings), inn_df in balls.groupby(["ID", "Innings"], sort=False):
        match_date = inn_df["match_date_dt"].iloc[0]
        batting_team = str(inn_df["BattingTeam"].iloc[0])
        team1 = str(inn_df["team1"].iloc[0])
        team2 = str(inn_df["team2"].iloc[0])

        # Identify bowling XI players for quota availability estimation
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
                })

            # Advance innings state through the over
            over_runs = int(over_df["TotalRun"].sum())
            over_wkts = int(over_df["IsWicketDelivery"].sum())
            over_bnds = int(over_df["BatsmanRun"].isin([4, 6]).sum())

            extra_str = over_df["ExtraType"].fillna("").astype(str)
            is_legal = ~extra_str.str.contains("wides|noballs", regex=True)
            legal_balls += int(is_legal.sum())

            for _, b_row in over_df.iterrows():
                bat_name = str(b_row["Batter"]).strip()
                et = "" if pd.isna(b_row["ExtraType"]) else str(b_row["ExtraType"])
                if "wides" not in et:
                    batter_balls[bat_name] = batter_balls.get(bat_name, 0) + 1

            runs_so_far += over_runs
            wickets_down += over_wkts
            bowler_overs[bowler] = bowler_overs.get(bowler, 0) + 1
            prev_over_runs = over_runs
            prev_over_boundaries = over_bnds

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

    # Phase baseline probabilities on train split
    phase_baseline: dict[str, dict[str, float]] = {}
    for phase in ("powerplay", "middle", "death"):
        p_sub = train_df[train_df["phase"] == phase]
        vc = p_sub["outcome"].value_counts()
        total = float(len(p_sub))
        # Tiny Laplace 1e-4 guard across all 8 outcomes
        probs = {k: float((vc.get(k, 0) + 0.5) / (total + 0.5 * len(OUTCOME_CLASSES))) for k in OUTCOME_CLASSES}
        s = sum(probs.values())
        phase_baseline[phase] = {k: round(v / s, 6) for k, v in probs.items()}

    # Smoothed cells: phase|bowlerType|batterHand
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

    # Evaluate 8-class log-loss on 2026 test balls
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


def build_calibration_table(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 5) -> list[dict]:
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    rows = []
    for i in range(n_bins):
        lo, hi = edges[i], edges[i + 1]
        if i == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        cnt = int(mask.sum())
        if cnt == 0:
            continue
        rows.append({
            "binLabel": f"{int(lo * 100)}–{int(hi * 100)}%",
            "count": cnt,
            "meanPred": round(float(y_prob[mask].mean()), 4),
            "actualRate": round(float(y_true[mask].mean()), 4),
        })
    return rows


def main() -> None:
    np.random.seed(SEED)
    balls, matches, players = load_raw_data()
    bat_hand, bowl_type = build_player_lookup(players)

    # Coverage measurements
    all_bat_known = balls["Batter"].astype(str).str.strip().isin(bat_hand)
    all_bowl_known = balls["Bowler"].astype(str).str.strip().map(lambda x: bowl_type.get(x) in ("pace", "spin"))
    all_both = all_bat_known & all_bowl_known

    balls_2024 = balls[balls["match_date_dt"] >= CUTOFF_2024].copy()
    b24_bat_known = balls_2024["Batter"].astype(str).str.strip().isin(bat_hand)
    b24_bowl_known = balls_2024["Bowler"].astype(str).str.strip().map(lambda x: bowl_type.get(x) in ("pace", "spin"))
    b24_both = b24_bat_known & b24_bowl_known

    print(f"\nCoverage all seasons ({len(balls):,} balls): both known = {all_both.mean()*100:.2f}%")
    print(f"Coverage 2024-03+    ({len(balls_2024):,} balls): both known = {b24_both.mean()*100:.2f}%")

    # Model A (2024+ balls)
    model_a_export, model_a_metrics = fit_model_a(balls_2024, bat_hand, bowl_type)

    # Model B (2024+ overs with known batter hand + pace/spin bowler)
    overs_2024 = extract_over_decisions(balls_2024, bat_hand, bowl_type, require_known_matchup=True)
    train_overs = overs_2024[overs_2024["match_date"] < TEST_START_DATE].copy()
    test_overs = overs_2024[overs_2024["match_date"] >= TEST_START_DATE].copy()

    X_train = train_overs[FEATURE_NAMES].to_numpy(dtype=float)
    y_train = train_overs["y_spin"].to_numpy(dtype=int)
    X_test = test_overs[FEATURE_NAMES].to_numpy(dtype=float)
    y_test = test_overs["y_spin"].to_numpy(dtype=int)

    clf = LogisticRegression(C=1.0, max_iter=1000, solver="lbfgs", random_state=SEED)
    clf.fit(X_train, y_train)
    p_test = clf.predict_proba(X_test)[:, 1]
    ll_model = float(log_loss(y_test, p_test, labels=[0, 1]))
    brier_model = float(brier_score_loss(y_test, p_test))
    acc_model = float(((p_test >= 0.5).astype(int) == y_test).mean())

    # Phase-only baseline fitted on 2024-2025 train split
    phase_cols = ["phase_middle", "phase_death"]
    clf_phase = LogisticRegression(C=1e6, max_iter=500, solver="lbfgs", random_state=SEED)
    clf_phase.fit(train_overs[phase_cols].to_numpy(dtype=float), y_train)
    p_phase_test = clf_phase.predict_proba(test_overs[phase_cols].to_numpy(dtype=float))[:, 1]
    ll_phase_2024 = float(log_loss(y_test, p_phase_test, labels=[0, 1]))

    # All-seasons phase-only baseline (2008-2025 overs where bowler type is known -> 2026 test)
    overs_all = extract_over_decisions(balls, bat_hand, bowl_type, require_known_matchup=False)
    train_all = overs_all[overs_all["match_date"] < TEST_START_DATE]
    clf_phase_all = LogisticRegression(C=1e6, max_iter=500, solver="lbfgs", random_state=SEED)
    clf_phase_all.fit(train_all[phase_cols].to_numpy(dtype=float), train_all["y_spin"].to_numpy(dtype=int))
    p_phase_all_test = clf_phase_all.predict_proba(test_overs[phase_cols].to_numpy(dtype=float))[:, 1]
    ll_phase_all = float(log_loss(y_test, p_phase_all_test, labels=[0, 1]))

    calibration = build_calibration_table(y_test, p_test, n_bins=5)

    fitted_balls_count = int(model_a_metrics["trainBalls"] + model_a_metrics["testBalls"])
    features_dict = {
        name: round(float(coef), 6)
        for name, coef in zip(FEATURE_NAMES, clf.coef_[0])
    }

    coefficients_export = {
        "schemaVersion": 1,
        "weightsSource": f"fitted on {model_a_metrics['trainBalls']:,} train balls (2024-2025)",
        "fitted": True,
        "fittedOnBalls": int(model_a_metrics["trainBalls"]),
        "fittedOnDecisions": int(len(train_overs)),
        "seed": SEED,
        "modelB": {
            "description": "Logistic regression predicting P(spin) vs P(pace) at over start, fitted on 2024-2025 IPL-DATASET overs.",
            "intercept": round(float(clf.intercept_[0]), 6),
            "temperature": 1.0,
            "features": features_dict,
            "reasonFeatureGroups": {
                "phase": ["phase_middle", "phase_death"],
                "matchup": ["striker_lhb"],
                "quota": ["quota_spin_avail_diff"],
                "recent_boundaries": ["prev_over_runs_high", "prev_over_boundaries"],
                "set_batter": ["set_batter_score", "wickets_down"],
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
            "trainDecisions": int(len(train_overs)),
            "testDecisions": int(len(test_overs)),
            "allSeasonsPhaseBaselineTrainDecisions": int(len(train_all)),
            "testSpinRate": round(float(y_test.mean()), 4),
            "testLogLoss": round(ll_model, 5),
            "baselineLogLoss": round(ll_phase_2024, 5),
            "allSeasonsPhaseBaselineLogLoss": round(ll_phase_all, 5),
            "testBrierScore": round(brier_model, 5),
            "testAccuracy": round(acc_model, 4),
            "calibration": calibration,
        },
    }

    COEFF_PATH.parent.mkdir(parents=True, exist_ok=True)
    COEFF_PATH.write_text(json.dumps(coefficients_export, indent=2) + "\n", encoding="utf-8")
    METRICS_ROOT_PATH.write_text(json.dumps(metrics_export, indent=2) + "\n", encoding="utf-8")
    METRICS_WEB_PATH.write_text(json.dumps(metrics_export, indent=2) + "\n", encoding="utf-8")

    print("\n=== MODEL B HOLD-OUT METRICS (2026 TEST SET) ===")
    print(f"Train decisions: {len(train_overs)}, Test decisions: {len(test_overs)}")
    print(f"Model B log-loss:                   {ll_model:.5f}")
    print(f"Phase-only baseline (2024-25) LL:   {ll_phase_2024:.5f}")
    print(f"Phase-only baseline (all-seasons) LL: {ll_phase_all:.5f}")
    print(f"Brier score: {brier_model:.5f}, Accuracy: {acc_model:.4f}")
    print("Coefficients:")
    print(f"  intercept: {clf.intercept_[0]:.4f}")
    for k, v in features_dict.items():
        print(f"  {k:24s}: {v:+.4f}")
    print("\nCalibration table:")
    for row in calibration:
        print(f"  {row['binLabel']:8s} n={row['count']:4d} pred={row['meanPred']:.3f} actual={row['actualRate']:.3f}")
    print(f"\nModel A 8-class test log-loss: {model_a_metrics['testLogLoss']:.5f} vs phase baseline {model_a_metrics['phaseBaselineTestLogLoss']:.5f}")
    print(f"Wrote {COEFF_PATH} ({COEFF_PATH.stat().st_size} bytes)")
    print(f"Wrote {METRICS_ROOT_PATH} and {METRICS_WEB_PATH}")


if __name__ == "__main__":
    main()
