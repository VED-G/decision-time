"""Unit tests for the Tier 2 Python pipeline outputs and mappings."""

import json
from pathlib import Path
import sys

PIPELINE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = PIPELINE_DIR.parent
sys.path.insert(0, str(PIPELINE_DIR))

from train import BOWLING_STYLE_MAP, OUTCOME_CLASSES, classify_ball_outcome, get_phase


def test_bowling_style_map_covers_pace_spin_non_bowler():
    assert set(BOWLING_STYLE_MAP.values()) == {"pace", "spin", "non-bowler"}
    assert BOWLING_STYLE_MAP["rf"] == "pace"
    assert BOWLING_STYLE_MAP["ob"] == "spin"
    assert BOWLING_STYLE_MAP["lws"] == "spin"
    assert BOWLING_STYLE_MAP["Na"] == "non-bowler"


def test_classify_ball_outcome_and_phase():
    assert get_phase(1) == "powerplay"
    assert get_phase(6) == "powerplay"
    assert get_phase(7) == "middle"
    assert get_phase(15) == "middle"
    assert get_phase(16) == "death"
    assert get_phase(20) == "death"

    assert classify_ball_outcome({"IsWicketDelivery": 1, "ExtrasRun": 0, "BatsmanRun": 0}) == "wicket"
    assert classify_ball_outcome({"IsWicketDelivery": 0, "ExtrasRun": 1, "BatsmanRun": 0}) == "extra"
    assert classify_ball_outcome({"IsWicketDelivery": 0, "ExtrasRun": 0, "BatsmanRun": 4}) == "4"


def test_exported_coefficients_and_metrics_are_valid_and_small():
    coeff_path = REPO_ROOT / "web" / "data" / "coefficients.json"
    metrics_path = REPO_ROOT / "metrics.json"
    assert coeff_path.exists()
    assert metrics_path.exists()
    assert coeff_path.stat().st_size < 50_000, "coefficients.json must remain a small KB export"

    coeff = json.loads(coeff_path.read_text(encoding="utf-8"))
    assert coeff["fitted"] is True
    assert coeff["fittedOnBalls"] > 0
    assert coeff["modelA"]["outcomes"] == OUTCOME_CLASSES
    for cell_probs in coeff["modelA"]["cells"].values():
        assert abs(sum(cell_probs.values()) - 1.0) < 1e-4

    metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    assert metrics["modelB"]["trainDecisions"] > 0
    assert metrics["modelB"]["testDecisions"] > 0
    assert len(metrics["modelB"]["calibration"]) >= 3
