"""
Ruckline Python Scoring & Rating Engine
Computes position-weighted 0-100 personal player scores, match-level normalized
team scores (raw_sum / recorded_player_count), Elo ratings, and Glicko-2 ratings.
"""

from __future__ import annotations
import math
from typing import Any, Dict, List, Tuple

POSITION_GROUPS = [
    "front_row",
    "second_row",
    "back_row",
    "halfback",
    "center",
    "back_three",
]

POSITION_GROUP_LABELS = {
    "front_row": "Front Row (1–3)",
    "second_row": "Second Row (4–5)",
    "back_row": "Back Row (6–8)",
    "halfback": "Halfbacks (9–10)",
    "center": "Centres (12–13)",
    "back_three": "Back Three (11, 14, 15)",
}

# Position-specific KPI weights (customizable by user and persisted in PostgreSQL)
DEFAULT_SCORING_WEIGHTS: Dict[str, Dict[str, float]] = {
    "front_row": {
        "tries": 6.0,
        "try_assists": 2.5,
        "points": 0.4,
        "carries": 1.4,
        "meters_run": 0.14,
        "clean_breaks": 2.8,
        "defenders_beaten": 2.0,
        "offloads": 1.6,
        "passes": 0.12,
        "kicks_from_hand": 0.05,
        "tackles_made": 1.7,
        "tackles_missed": -2.2,
        "turnovers_won": 4.2,
        "lineouts_won": 1.2,
        "scrums_won": 2.6,
        "penalties_conceded": -3.2,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
    "second_row": {
        "tries": 6.0,
        "try_assists": 2.5,
        "points": 0.4,
        "carries": 1.3,
        "meters_run": 0.15,
        "clean_breaks": 2.8,
        "defenders_beaten": 1.9,
        "offloads": 1.8,
        "passes": 0.14,
        "kicks_from_hand": 0.05,
        "tackles_made": 1.6,
        "tackles_missed": -2.1,
        "turnovers_won": 3.8,
        "lineouts_won": 2.8,
        "scrums_won": 1.0,
        "penalties_conceded": -3.0,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
    "back_row": {
        "tries": 6.5,
        "try_assists": 3.0,
        "points": 0.4,
        "carries": 1.3,
        "meters_run": 0.16,
        "clean_breaks": 3.0,
        "defenders_beaten": 2.2,
        "offloads": 2.1,
        "passes": 0.16,
        "kicks_from_hand": 0.1,
        "tackles_made": 1.5,
        "tackles_missed": -2.0,
        "turnovers_won": 4.8,
        "lineouts_won": 1.5,
        "scrums_won": 0.8,
        "penalties_conceded": -2.8,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
    "halfback": {
        "tries": 6.0,
        "try_assists": 4.8,
        "points": 0.75,
        "carries": 0.9,
        "meters_run": 0.16,
        "clean_breaks": 3.4,
        "defenders_beaten": 2.4,
        "offloads": 2.0,
        "passes": 0.24,
        "kicks_from_hand": 0.95,
        "tackles_made": 1.2,
        "tackles_missed": -1.9,
        "turnovers_won": 3.2,
        "lineouts_won": 0.1,
        "scrums_won": 0.2,
        "penalties_conceded": -2.8,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
    "center": {
        "tries": 6.8,
        "try_assists": 4.2,
        "points": 0.5,
        "carries": 1.15,
        "meters_run": 0.19,
        "clean_breaks": 3.6,
        "defenders_beaten": 2.6,
        "offloads": 2.3,
        "passes": 0.25,
        "kicks_from_hand": 0.45,
        "tackles_made": 1.4,
        "tackles_missed": -2.3,
        "turnovers_won": 3.5,
        "lineouts_won": 0.1,
        "scrums_won": 0.1,
        "penalties_conceded": -2.8,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
    "back_three": {
        "tries": 7.5,
        "try_assists": 4.0,
        "points": 0.45,
        "carries": 1.0,
        "meters_run": 0.21,
        "clean_breaks": 3.8,
        "defenders_beaten": 2.7,
        "offloads": 2.2,
        "passes": 0.2,
        "kicks_from_hand": 0.7,
        "tackles_made": 1.15,
        "tackles_missed": -2.2,
        "turnovers_won": 3.0,
        "lineouts_won": 0.1,
        "scrums_won": 0.0,
        "penalties_conceded": -2.8,
        "yellow_cards": -9.0,
        "red_cards": -22.0,
    },
}

# Benchmark raw point totals per 80 mins corresponding to an average (62/100) performance
GROUP_BASELINES: Dict[str, Tuple[float, float]] = {
    "front_row": (28.0, 14.0),
    "second_row": (30.0, 14.5),
    "back_row": (34.0, 15.5),
    "halfback": (35.0, 16.0),
    "center": (32.0, 15.5),
    "back_three": (33.0, 16.0),
}


def classify_position_group(position_label: str) -> str:
    label = (position_label or "").strip().lower()
    if any(k in label for k in ["prop", "hooker", "loosehead", "tighthead", "front", "pr", "hk"]):
        return "front_row"
    if any(k in label for k in ["lock", "second row", "second_row", "lk", "sr"]):
        return "second_row"
    if any(k in label for k in ["flanker", "number 8", "no. 8", "no 8", "eight", "back row", "back_row", "fl", "n8"]):
        return "back_row"
    if any(k in label for k in ["scrum", "fly", "half", "sh", "fh", "10", "9"]):
        return "halfback"
    if any(k in label for k in ["centre", "center", "ce", "12", "13"]):
        return "center"
    if any(k in label for k in ["wing", "fullback", "full-back", "wg", "fb", "11", "14", "15"]):
        return "back_three"
    return "back_row"


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-min(x, 40.0))
        return 1.0 / (1.0 + z)
    z = math.exp(max(x, -40.0))
    return z / (1.0 + z)


def compute_player_personal_score(
    stat: Dict[str, Any],
    weights_by_group: Dict[str, Dict[str, float]] | None = None,
) -> Tuple[float, Dict[str, float]]:
    """
    Computes a position-weighted 0-100 personal rating and 4 sub-scores
    (attack, defense, set_piece, discipline) for a single player appearance.
    """
    weights_map = weights_by_group or DEFAULT_SCORING_WEIGHTS
    pos_group = stat.get("position_group") or classify_position_group(stat.get("position_label", ""))
    if pos_group not in DEFAULT_SCORING_WEIGHTS:
        pos_group = "back_row"

    w = {**DEFAULT_SCORING_WEIGHTS[pos_group], **(weights_map.get(pos_group) or {})}
    minutes = max(10.0, min(90.0, float(stat.get("minutes_played") or 80.0)))
    # Mild pace normalization so impactful bench finishers aren't unfairly crushed,
    # while still rewarding full-80 volume.
    pace_factor = math.pow(80.0 / minutes, 0.35)

    def g(key: str) -> float:
        return float(stat.get(key) or 0.0)

    attack_raw = (
        g("tries") * w["tries"]
        + g("try_assists") * w["try_assists"]
        + g("points") * w["points"]
        + g("carries") * w["carries"]
        + g("meters_run") * w["meters_run"]
        + g("clean_breaks") * w["clean_breaks"]
        + g("defenders_beaten") * w["defenders_beaten"]
        + g("offloads") * w["offloads"]
        + g("passes") * w["passes"]
        + g("kicks_from_hand") * w["kicks_from_hand"]
    ) * pace_factor

    defense_raw = (
        g("tackles_made") * w["tackles_made"]
        + g("tackles_missed") * w["tackles_missed"]
        + g("turnovers_won") * w["turnovers_won"]
    ) * pace_factor

    set_piece_raw = (
        g("lineouts_won") * w["lineouts_won"]
        + g("scrums_won") * w["scrums_won"]
    ) * pace_factor

    discipline_raw = (
        g("penalties_conceded") * w["penalties_conceded"]
        + g("yellow_cards") * w["yellow_cards"]
        + g("red_cards") * w["red_cards"]
    )

    total_raw = attack_raw + defense_raw + set_piece_raw + discipline_raw
    mean_base, spread = GROUP_BASELINES.get(pos_group, (32.0, 15.0))
    z = (total_raw - mean_base) / max(spread, 1.0)
    # Map z to smooth 22..99 scale centered around ~64
    personal_score = 18.0 + 81.0 * _sigmoid(0.72 * z + 0.25)
    personal_score = round(max(12.0, min(99.5, personal_score)), 2)

    sub_scores = {
        "attack": round(max(15.0, min(99.0, 50.0 + 48.0 * _sigmoid((attack_raw - 16.0) / 10.0) - 24.0 + 24.0)), 1),
        "defense": round(max(15.0, min(99.0, 20.0 + 78.0 * _sigmoid((defense_raw - 10.0) / 8.0))), 1),
        "set_piece": round(max(20.0, min(99.0, 40.0 + 58.0 * _sigmoid((set_piece_raw - 4.0) / 5.0))), 1),
        "discipline": round(max(5.0, min(100.0, 96.0 + discipline_raw * 2.2)), 1),
    }
    # Cleaner attack scaling
    sub_scores["attack"] = round(max(15.0, min(99.0, 18.0 + 80.0 * _sigmoid((attack_raw - 17.0) / 11.0))), 1)

    return personal_score, sub_scores


def score_batch_and_normalize(
    player_stats: List[Dict[str, Any]],
    matches: List[Dict[str, Any]],
    teams: List[Dict[str, Any]],
    weights_by_group: Dict[str, Dict[str, float]] | None = None,
) -> Dict[str, Any]:
    """
    Recalculates personal_score for every player_match_stat, aggregates
    normalized match team scores (raw_sum / recorded_player_count), and updates
    Elo & Glicko-2 team ratings chronologically.
    """
    updated_player_stats: List[Dict[str, Any]] = []
    # (match_id, team_id) -> [scores]
    team_match_buckets: Dict[Tuple[Any, Any], List[float]] = {}

    for row in player_stats:
        score, sub_scores = compute_player_personal_score(row, weights_by_group)
        updated_player_stats.append({
            "id": row.get("id"),
            "match_id": row.get("match_id"),
            "player_id": row.get("player_id"),
            "team_id": row.get("team_id"),
            "personal_score": score,
            "sub_scores": sub_scores,
        })
        key = (row.get("match_id"), row.get("team_id"))
        team_match_buckets.setdefault(key, []).append(score)

    # Aggregate normalized team scores for each match
    match_normalizations: List[Dict[str, Any]] = []
    for m in matches:
        mid = m.get("id")
        hid = m.get("home_team_id")
        aid = m.get("away_team_id")
        h_scores = team_match_buckets.get((mid, hid), [])
        a_scores = team_match_buckets.get((mid, aid), [])

        h_count = len(h_scores)
        a_count = len(a_scores)
        h_sum = round(sum(h_scores), 2) if h_count > 0 else None
        a_sum = round(sum(a_scores), 2) if a_count > 0 else None
        h_norm = round(h_sum / h_count, 2) if h_count > 0 and h_sum is not None else m.get("home_normalized_score")
        a_norm = round(a_sum / a_count, 2) if a_count > 0 and a_sum is not None else m.get("away_normalized_score")

        match_normalizations.append({
            "match_id": mid,
            "home_raw_score_sum": h_sum,
            "home_recorded_players": h_count,
            "home_normalized_score": h_norm,
            "away_raw_score_sum": a_sum,
            "away_recorded_players": a_count,
            "away_normalized_score": a_norm,
        })

    # Compute chronological Elo, Glicko-2, and Attack/Defense strength per team
    team_ratings = compute_chronological_team_ratings(teams, matches)

    return {
        "updated_player_stats": updated_player_stats,
        "match_normalizations": match_normalizations,
        "team_ratings": team_ratings,
    }


def compute_chronological_team_ratings(
    teams: List[Dict[str, Any]],
    matches: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    elo: Dict[Any, float] = {}
    glicko_r: Dict[Any, float] = {}
    glicko_rd: Dict[Any, float] = {}
    points_for: Dict[Any, List[float]] = {}
    points_against: Dict[Any, List[float]] = {}

    for t in teams:
        tid = t["id"]
        base = 1560.0 if t.get("team_type") == "national" else 1500.0
        elo[tid] = base
        glicko_r[tid] = base
        glicko_rd[tid] = 160.0
        points_for[tid] = []
        points_against[tid] = []

    completed = [
        m for m in matches
        if m.get("status") == "completed"
        and m.get("home_score") is not None
        and m.get("away_score") is not None
    ]
    completed.sort(key=lambda x: str(x.get("match_date") or ""))

    q = math.log(10.0) / 400.0
    home_adv = 48.0

    for m in completed:
        h = m["home_team_id"]
        a = m["away_team_id"]
        hs = float(m["home_score"])
        as_ = float(m["away_score"])
        if h not in elo:
            elo[h] = 1500.0
            glicko_r[h] = 1500.0
            glicko_rd[h] = 160.0
            points_for[h] = []
            points_against[h] = []
        if a not in elo:
            elo[a] = 1500.0
            glicko_r[a] = 1500.0
            glicko_rd[a] = 160.0
            points_for[a] = []
            points_against[a] = []

        points_for[h].append(hs)
        points_against[h].append(as_)
        points_for[a].append(as_)
        points_against[a].append(hs)

        if hs > as_:
            actual_h = 1.0
        elif hs < as_:
            actual_h = 0.0
        else:
            actual_h = 0.5

        # Elo update with margin-of-victory multiplier (World Rugby style dampener)
        margin = abs(hs - as_)
        mov_mult = 1.5 if margin >= 15 else (1.0 + 0.35 * min(margin / 15.0, 1.0))
        exp_h = 1.0 / (1.0 + math.pow(10.0, -(elo[h] + home_adv - elo[a]) / 400.0))
        k = 28.0 * mov_mult
        delta = k * (actual_h - exp_h)
        elo[h] += delta
        elo[a] -= delta

        # Glicko-2 simplified update
        g_a = 1.0 / math.sqrt(1.0 + 3.0 * (q * q) * (glicko_rd[a] ** 2) / (math.pi ** 2))
        g_h = 1.0 / math.sqrt(1.0 + 3.0 * (q * q) * (glicko_rd[h] ** 2) / (math.pi ** 2))
        e_h = 1.0 / (1.0 + math.pow(10.0, -g_a * (glicko_r[h] + home_adv - glicko_r[a]) / 400.0))
        e_a = 1.0 - e_h

        d2_h = 1.0 / max(1e-6, (q * q) * (g_a * g_a) * e_h * (1.0 - e_h))
        d2_a = 1.0 / max(1e-6, (q * q) * (g_h * g_h) * e_a * (1.0 - e_a))

        inv_rd_h = 1.0 / (glicko_rd[h] ** 2) + 1.0 / d2_h
        inv_rd_a = 1.0 / (glicko_rd[a] ** 2) + 1.0 / d2_a

        glicko_r[h] += (q / inv_rd_h) * g_a * (actual_h - e_h)
        glicko_r[a] += (q / inv_rd_a) * g_h * ((1.0 - actual_h) - e_a)
        glicko_rd[h] = max(45.0, min(220.0, math.sqrt(1.0 / inv_rd_h) + 1.5))
        glicko_rd[a] = max(45.0, min(220.0, math.sqrt(1.0 / inv_rd_a) + 1.5))

    league_avg_pts = 23.5
    all_pts = [p for arr in points_for.values() for p in arr]
    if all_pts:
        league_avg_pts = max(12.0, sum(all_pts) / len(all_pts))

    out: List[Dict[str, Any]] = []
    for t in teams:
        tid = t["id"]
        pf = points_for.get(tid, [])
        pa = points_against.get(tid, [])
        # Shrink toward league average for small samples
        atk = ((sum(pf) + 3.0 * league_avg_pts) / (len(pf) + 3.0)) / league_avg_pts
        dfn = ((sum(pa) + 3.0 * league_avg_pts) / (len(pa) + 3.0)) / league_avg_pts
        out.append({
            "team_id": tid,
            "elo_rating": round(elo.get(tid, 1500.0), 1),
            "glicko_rating": round(glicko_r.get(tid, 1500.0), 1),
            "glicko_rd": round(glicko_rd.get(tid, 160.0), 1),
            "attack_strength": round(atk, 3),
            "defense_strength": round(dfn, 3),
        })
    return out
