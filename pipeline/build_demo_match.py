"""Generate and validate the fictional scripted T20 2nd-innings demo match JSON."""

import json
from pathlib import Path

OUT_PATH = Path(__file__).resolve().parent.parent / "web" / "data" / "demo_match.json"

PLAYERS = {
    # Batting team: Coastal Strikers
    "Aarav Sethi": {"name": "Aarav Sethi", "team": "Coastal Strikers", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Devansh Malhotra": {"name": "Devansh Malhotra", "team": "Coastal Strikers", "battingHand": "lhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Ishaan Bedi": {"name": "Ishaan Bedi", "team": "Coastal Strikers", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Samarth Rao": {"name": "Samarth Rao", "team": "Coastal Strikers", "battingHand": "lhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Nikhil Joshi": {"name": "Nikhil Joshi", "team": "Coastal Strikers", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Farhan Siddiqui": {"name": "Farhan Siddiqui", "team": "Coastal Strikers", "battingHand": "lhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Karthik Pillai": {"name": "Karthik Pillai", "team": "Coastal Strikers", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    "Ritesh Chauhan": {"name": "Ritesh Chauhan", "team": "Coastal Strikers", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "batter"},
    # Bowling team: Deccan Hawks
    "Kabir Verma": {"name": "Kabir Verma", "team": "Deccan Hawks", "battingHand": "rhb", "bowlingType": "non-bowler", "bowlingStyleLabel": "none", "role": "captain/keeper"},
    "Rohan Deshmukh": {"name": "Rohan Deshmukh", "team": "Deccan Hawks", "battingHand": "rhb", "bowlingType": "pace", "bowlingStyleLabel": "right-arm fast", "role": "bowler"},
    "Zaid Qureshi": {"name": "Zaid Qureshi", "team": "Deccan Hawks", "battingHand": "lhb", "bowlingType": "pace", "bowlingStyleLabel": "left-arm fast-medium", "role": "bowler"},
    "Vikram Rathore": {"name": "Vikram Rathore", "team": "Deccan Hawks", "battingHand": "rhb", "bowlingType": "pace", "bowlingStyleLabel": "right-arm medium-fast", "role": "bowler"},
    "Pranav Kulkarni": {"name": "Pranav Kulkarni", "team": "Deccan Hawks", "battingHand": "rhb", "bowlingType": "spin", "bowlingStyleLabel": "right-arm offbreak", "role": "bowler"},
    "Tejas Nair": {"name": "Tejas Nair", "team": "Deccan Hawks", "battingHand": "lhb", "bowlingType": "spin", "bowlingStyleLabel": "slow left-arm orthodox", "role": "bowler"},
    "Arjun Menon": {"name": "Arjun Menon", "team": "Deccan Hawks", "battingHand": "rhb", "bowlingType": "spin", "bowlingStyleLabel": "legbreak googly", "role": "bowler"},
}

BATTING_ORDER = [
    "Aarav Sethi",
    "Devansh Malhotra",
    "Ishaan Bedi",
    "Samarth Rao",
    "Nikhil Joshi",
    "Farhan Siddiqui",
    "Karthik Pillai",
    "Ritesh Chauhan",
]

# Each over: (over_1based, bowler, list of (runs_batter, runs_extras, extra_type, is_wicket, wicket_kind))
OVERS_SCRIPT = [
    (1, "Rohan Deshmukh", [(0, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (4, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None)]),
    (2, "Zaid Qureshi", [(1, 0, None, False, None), (0, 0, None, True, "caught"), (4, 0, None, False, None), (0, 0, None, False, None), (2, 0, None, False, None), (2, 0, None, False, None)]),
    (3, "Rohan Deshmukh", [(1, 0, None, False, None), (0, 0, None, False, None), (4, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (4, "Zaid Qureshi", [(4, 0, None, False, None), (0, 1, "wide", False, None), (4, 0, None, False, None), (1, 0, None, False, None), (4, 0, None, False, None), (0, 0, None, False, None), (0, 0, None, False, None)]),
    (5, "Pranav Kulkarni", [(1, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (2, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None)]),
    (6, "Vikram Rathore", [(4, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, True, "bowled"), (1, 0, None, False, None), (4, 0, None, False, None), (0, 0, None, False, None)]),
    (7, "Pranav Kulkarni", [(1, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (2, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (8, "Tejas Nair", [(1, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None), (2, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None)]),
    (9, "Pranav Kulkarni", [(1, 0, None, False, None), (4, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None)]),
    (10, "Tejas Nair", [(6, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None), (6, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None)]),
    (11, "Arjun Menon", [(0, 0, None, True, "stumped"), (1, 0, None, False, None), (2, 0, None, False, None), (0, 0, None, False, None), (2, 0, None, False, None), (1, 0, None, False, None)]),
    (12, "Pranav Kulkarni", [(1, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (2, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (13, "Arjun Menon", [(1, 0, None, False, None), (4, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (14, "Vikram Rathore", [(1, 0, None, False, None), (2, 0, None, False, None), (1, 0, None, False, None), (4, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None)]),
    (15, "Arjun Menon", [(4, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, True, "caught"), (4, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (16, "Rohan Deshmukh", [(1, 0, None, False, None), (4, 0, None, False, None), (0, 1, "legbye", False, None), (2, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
    (17, "Zaid Qureshi", [(1, 0, None, False, None), (6, 0, None, False, None), (0, 0, None, True, "caught"), (1, 0, None, False, None), (4, 0, None, False, None), (0, 0, None, False, None)]),
    (18, "Rohan Deshmukh", [(1, 0, None, False, None), (0, 0, None, False, None), (4, 0, None, False, None), (0, 0, None, True, "bowled"), (2, 0, None, False, None), (1, 0, None, False, None)]),
    (19, "Zaid Qureshi", [(4, 0, None, False, None), (1, 0, None, False, None), (0, 1, "wide", False, None), (6, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None), (0, 0, None, False, None)]),
    (20, "Vikram Rathore", [(1, 0, None, False, None), (2, 0, None, False, None), (0, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None), (1, 0, None, False, None)]),
]

SCRIPTED_FIELD_SHUFFLES = [
    {
        "id": "shuffle-over-3",
        "afterOver": 2,
        "beforeOver": 3,
        "decisionType": "field_shuffle",
        "source": "demo-scripted",
        "title": "Deep square leg pushed to the boundary",
        "detail": "Captain Kabir Verma drops deep square leg back from the ring before over 3 after two early boundaries."
    },
    {
        "id": "shuffle-over-9",
        "afterOver": 8,
        "beforeOver": 9,
        "decisionType": "field_shuffle",
        "source": "demo-scripted",
        "title": "Mid-off brought inside the circle",
        "detail": "Captain Kabir Verma brings mid-off up into the circle to squeeze singles against spin in over 9."
    },
    {
        "id": "shuffle-over-19",
        "afterOver": 18,
        "beforeOver": 19,
        "decisionType": "field_shuffle",
        "source": "demo-scripted",
        "title": "Fine leg and third man dropped back",
        "detail": "Captain Kabir Verma stations both fine leg and third man on the boundary for wide-yorker protection in over 19."
    }
]


def main() -> None:
    events = []
    striker = BATTING_ORDER[0]
    non_striker = BATTING_ORDER[1]
    next_batter_idx = 2
    bowler_overs = {}
    prev_bowler = None
    seq = 0
    total_runs = 0
    wickets = 0

    for over_num, bowler, balls in OVERS_SCRIPT:
        assert bowler != prev_bowler, f"Consecutive overs by {bowler} in over {over_num}"
        bowler_overs[bowler] = bowler_overs.get(bowler, 0) + 1
        assert bowler_overs[bowler] <= 4, f"Bowler {bowler} exceeded 4-over quota"
        legal_ball = 0
        for rb, re, et, wk, wk_kind in balls:
            seq += 1
            is_wide_or_nb = et in ("wide", "noball")
            if not is_wide_or_nb:
                legal_ball += 1
            total_runs += rb + re
            player_out = None
            if wk:
                wickets += 1
                player_out = striker

            events.append({
                "seq": seq,
                "over": over_num,
                "ball": legal_ball if not is_wide_or_nb else legal_ball + 1,
                "isLegal": not is_wide_or_nb,
                "batter": striker,
                "nonStriker": non_striker,
                "bowler": bowler,
                "runsBatter": rb,
                "runsExtras": re,
                "extraType": et,
                "isWicket": wk,
                "wicketKind": wk_kind,
                "playerOut": player_out,
            })

            if wk:
                striker = BATTING_ORDER[next_batter_idx]
                next_batter_idx += 1
            else:
                # Strike rotation on odd runs (for legbye/bye/batter runs)
                runs_ran = rb + (re if et in ("bye", "legbye") else 0)
                if runs_ran % 2 == 1:
                    striker, non_striker = non_striker, striker

        assert legal_ball == 6, f"Over {over_num} has {legal_ball} legal balls"
        # End-of-over strike swap
        striker, non_striker = non_striker, striker
        prev_bowler = bowler

    match = {
        "matchId": "sim-dh-vs-cs-2026",
        "title": "Coastal Strikers vs Deccan Hawks (2nd Innings Chase)",
        "simulated": True,
        "innings": 2,
        "oversLimit": 20,
        "target": 176,
        "conditions": {
            "dew": "heavy",
            "wind": "breezy",
            "pitch": "dry",
            "source": "scripted for the demo",
        },
        "venueTendency": {
            "venueName": "Deccan Oval (Fictional)",
            "spinShareDiff": -0.02,
            "spinEconDiff": -0.25,
            "source": "scripted for the demo",
        },
        "recentForm": {
            "windowMatches": 5,
            "source": "scripted for the demo",
            "players": {
                "Rohan Deshmukh": {"economy": 7.6, "matches": 5},
                "Zaid Qureshi": {"economy": 8.4, "matches": 5},
                "Vikram Rathore": {"economy": 8.9, "matches": 5},
                "Pranav Kulkarni": {"economy": 6.8, "matches": 5},
                "Tejas Nair": {"economy": 7.3, "matches": 5},
                "Arjun Menon": {"economy": 7.1, "matches": 5},
                "Aarav Sethi": {"strikeRate": 134.0, "matches": 5},
                "Devansh Malhotra": {"strikeRate": 146.5, "matches": 5},
                "Ishaan Bedi": {"strikeRate": 139.2, "matches": 5},
                "Samarth Rao": {"strikeRate": 152.0, "matches": 5},
                "Nikhil Joshi": {"strikeRate": 128.4, "matches": 5},
                "Farhan Siddiqui": {"strikeRate": 144.8, "matches": 5},
                "Karthik Pillai": {"strikeRate": 122.5, "matches": 5},
            },
        },
        "teams": {
            "batting": {"name": "Coastal Strikers", "short": "CS"},
            "bowling": {"name": "Deccan Hawks", "short": "DH", "captain": "Kabir Verma"},
        },
        "players": PLAYERS,
        "scriptedFieldShuffles": SCRIPTED_FIELD_SHUFFLES,
        "events": events,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(match, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUT_PATH} ({len(events)} deliveries, final score {total_runs}/{wickets} in 20 overs, target 176)")


if __name__ == "__main__":
    main()
