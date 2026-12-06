"""Verify IPL-DATASET CSV files and report exact schema, coverage, and style mappings."""

from pathlib import Path
import pandas as pd

RAW_DIR = Path(__file__).resolve().parent / ".raw_data"

BOWLING_STYLE_MAP = {
    # Pace (8 styles)
    "rf": "pace",
    "rfm": "pace",
    "rmf": "pace",
    "rm": "pace",
    "lf": "pace",
    "lfm": "pace",
    "lmf": "pace",
    "lm": "pace",
    # Spin (5 styles)
    "ob": "spin",
    "sla": "spin",
    "lb": "spin",
    "lbg": "spin",
    "lws": "spin",
    # Non-bowler (1 value)
    "Na": "non-bowler",
}


def main() -> None:
    balls_path = RAW_DIR / "Ball_By_Ball_Match_Data.csv"
    matches_path = RAW_DIR / "Match_Info.csv"
    players_path = RAW_DIR / "2024_players_details.csv"

    for p in (balls_path, matches_path, players_path):
        if not p.exists():
            raise FileNotFoundError(f"Missing required dataset file: {p}")

    balls = pd.read_csv(balls_path)
    matches = pd.read_csv(matches_path)
    players = pd.read_csv(players_path)

    print("=== SHAPES & COLUMNS ===")
    print(f"Ball_By_Ball_Match_Data.csv: {balls.shape[0]:,} rows x {balls.shape[1]} cols")
    print("  Columns:", list(balls.columns))
    print(f"Match_Info.csv: {matches.shape[0]:,} rows x {matches.shape[1]} cols")
    print("  Columns:", list(matches.columns))
    print(f"2024_players_details.csv: {players.shape[0]:,} rows x {players.shape[1]} cols")
    print("  Columns:", list(players.columns))

    print("\n=== PLAYER DETAILS ===")
    print("Head (3 rows):")
    print(players.head(3).to_string())

    # Check uniqueness of player names
    name_col = "Player" if "Player" in players.columns else players.columns[0]
    for col in players.columns:
        if "name" in col.lower() or "player" in col.lower():
            print(f"  Col '{col}': {players[col].nunique(dropna=True)} unique / {len(players)} rows")

    print("\nDistinct battingStyles (or similar):")
    for col in players.columns:
        if "bat" in col.lower() or "bowl" in col.lower() or "style" in col.lower():
            vc = players[col].fillna("<NA>").value_counts()
            print(f"  [{col}] ({len(vc)} distinct):")
            for val, cnt in vc.items():
                print(f"    {val!r}: {cnt}")

    print("\n=== BOWLING STYLE MAPPING ===")
    distinct_styles = set(players["bowlingStyles"].fillna("Na").astype(str))
    unmapped = distinct_styles - set(BOWLING_STYLE_MAP.keys())
    if unmapped:
        raise ValueError(f"Unmapped bowlingStyles found: {unmapped}")
    style_counts = players["bowlingStyles"].fillna("Na").astype(str).value_counts()
    long_map = (
        players[["bowlingStyles", "longBowlingStyles"]]
        .fillna("Na")
        .drop_duplicates()
        .set_index("bowlingStyles")["longBowlingStyles"]
        .to_dict()
    )
    for style in sorted(BOWLING_STYLE_MAP.keys(), key=lambda s: (BOWLING_STYLE_MAP[s], -int(style_counts.get(s, 0)))):
        cnt = int(style_counts.get(style, 0))
        print(f"  {style!r:6s} ({long_map.get(style, 'Na'):24s}) -> {BOWLING_STYLE_MAP[style]:10s} (n={cnt})")

    print("\n=== MATCH INFO ===")
    print("Head (2 rows):")
    print(matches.head(2).to_string())

    # Find date column in matches
    date_cols = [c for c in matches.columns if "date" in c.lower()]
    print("Date columns:", date_cols)
    id_col_m = "match_number" if "match_number" in matches.columns else matches.columns[0]
    for c in matches.columns:
        if c.lower() in ("id", "match_id", "match_number"):
            print(f"  Matches ID candidate '{c}': {matches[c].nunique()} unique")

    # Join balls with matches
    ball_id_col = "ID" if "ID" in balls.columns else balls.columns[0]
    match_id_col = None
    for c in ("match_number", "ID", "id", "match_id"):
        if c in matches.columns:
            overlap = set(balls[ball_id_col].unique()) & set(matches[c].unique())
            print(f"  Overlap balls.{ball_id_col} & matches.{c}: {len(overlap)} matches")
            if len(overlap) > 0 and match_id_col is None:
                match_id_col = c

    if match_id_col and date_cols:
        dcol = date_cols[0]
        matches["_parsed_date"] = pd.to_datetime(matches[dcol], errors="coerce")
        print(
            f"  Match date range: {matches['_parsed_date'].min().date()} to "
            f"{matches['_parsed_date'].max().date()} "
            f"(nulls: {matches['_parsed_date'].isna().sum()})"
        )
        m_dates = matches[[match_id_col, "_parsed_date"]].drop_duplicates(subset=[match_id_col])
        balls = balls.merge(m_dates, left_on=ball_id_col, right_on=match_id_col, how="left")
        print(f"  Balls with parsed match date: {balls['_parsed_date'].notna().sum():,} / {len(balls):,}")

    print("\n=== BALLS VALUE RANGES ===")
    print("Innings values:", sorted(balls["Innings"].dropna().unique().tolist()))
    print("Overs min/max:", balls["Overs"].min(), balls["Overs"].max())
    print("BallNumber min/max:", balls["BallNumber"].min(), balls["BallNumber"].max())
    print("ExtraType values:", balls["ExtraType"].fillna("<NONE>").value_counts().to_dict())
    print("Kind (wicket) values:", balls["Kind"].fillna("<NONE>").value_counts().to_dict())

    # Check player matching against players table
    print("\n=== PLAYER MATCH COVERAGE ===")
    # Identify player key column in 2024_players_details.csv
    candidate_keys = [c for c in players.columns if "name" in c.lower() or "player" in c.lower()]
    for pk in candidate_keys:
        p_set = set(players[pk].dropna().astype(str).str.strip())
        bat_known = balls["Batter"].astype(str).str.strip().isin(p_set)
        bowl_known = balls["Bowler"].astype(str).str.strip().isin(p_set)
        both_known = bat_known & bowl_known
        print(
            f"Using key '{pk}' ({len(p_set)} names): "
            f"batter={bat_known.mean()*100:.2f}%, "
            f"bowler={bowl_known.mean()*100:.2f}%, "
            f"both={both_known.mean()*100:.2f}%"
        )

        if "_parsed_date" in balls.columns:
            mask_2024 = balls["_parsed_date"] >= pd.Timestamp("2024-03-01")
            b24 = balls[mask_2024]
            bat24 = b24["Batter"].astype(str).str.strip().isin(p_set)
            bowl24 = b24["Bowler"].astype(str).str.strip().isin(p_set)
            both24 = bat24 & bowl24
            print(
                f"  From 2024-03-01 onward ({len(b24):,} balls, "
                f"{b24[ball_id_col].nunique()} matches): "
                f"batter={bat24.mean()*100:.2f}%, "
                f"bowler={bowl24.mean()*100:.2f}%, "
                f"both={both24.mean()*100:.2f}%"
            )


if __name__ == "__main__":
    main()
