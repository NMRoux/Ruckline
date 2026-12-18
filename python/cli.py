"""
Ruckline Python 3.11 Analytics & ML CLI Entrypoint
Invoked safely via JSON stdin -> JSON stdout from the Express orchestrator.
"""

from __future__ import annotations
import json
import sys
from typing import Any, Dict

from scoring_engine import (
    DEFAULT_SCORING_WEIGHTS,
    POSITION_GROUP_LABELS,
    score_batch_and_normalize,
)
from ml_engine import (
    ALGORITHMS_CATALOG,
    optimize_hyperparameters,
    predict_upcoming_matches,
    run_backtest,
)
from feeds_ingest import (
    fetch_espn_live_and_upcoming,
    fetch_rss_articles,
)


def handle_command(cmd: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    if cmd == "catalog":
        return {
            "algorithms": ALGORITHMS_CATALOG,
            "default_weights": DEFAULT_SCORING_WEIGHTS,
            "position_group_labels": POSITION_GROUP_LABELS,
        }

    if cmd == "score_batch":
        return score_batch_and_normalize(
            player_stats=payload.get("player_stats") or [],
            matches=payload.get("matches") or [],
            teams=payload.get("teams") or [],
            weights_by_group=payload.get("weights"),
        )

    if cmd == "backtest":
        return run_backtest(
            algorithm=str(payload.get("algorithm") or "elo_dynamic"),
            matches=payload.get("matches") or [],
            teams=payload.get("teams") or [],
            scope=str(payload.get("scope") or "all"),
            train_ratio=float(payload.get("train_ratio") or 0.72),
            hyperparameters=payload.get("hyperparameters") or {},
        )

    if cmd == "optimize":
        return optimize_hyperparameters(
            algorithm=str(payload.get("algorithm") or "gradient_boosting"),
            matches=payload.get("matches") or [],
            teams=payload.get("teams") or [],
            scope=str(payload.get("scope") or "all"),
            train_ratio=float(payload.get("train_ratio") or 0.72),
            objective=str(payload.get("objective") or "log_loss"),
        )

    if cmd == "train_defaults":
        matches = payload.get("matches") or []
        teams = payload.get("teams") or []
        default_specs = [
            ("elo_dynamic", "Elo Dynamic (Baseline)", "all"),
            ("dixon_coles_poisson", "Dixon-Coles Bivariate Poisson", "all"),
            ("gradient_boosting", "Gradient Boosted Trees (GBDT)", "all"),
            ("stacked_ensemble", "Stacked Meta-Ensemble (5-Model)", "all"),
        ]
        trained = []
        for algo, label, scope in default_specs:
            res = run_backtest(algo, matches, teams, scope=scope, train_ratio=0.72)
            trained.append({"name": label, **res})
        return {"models": trained}

    if cmd == "predict":
        return predict_upcoming_matches(
            upcoming_fixtures=payload.get("upcoming_fixtures") or [],
            completed_matches=payload.get("completed_matches") or [],
            teams=payload.get("teams") or [],
            saved_models=payload.get("saved_models") or [],
        )

    if cmd == "fetch_feeds":
        entities = payload.get("known_entities") or []
        include_live = bool(payload.get("include_live", True))
        articles = fetch_rss_articles(entities, limit_per_feed=int(payload.get("limit_per_feed", 12)))
        live_fixtures = fetch_espn_live_and_upcoming() if include_live else []
        return {
            "articles": articles,
            "live_fixtures": live_fixtures,
        }

    raise ValueError(f"Unknown Python analytics command: {cmd}")


def main() -> None:
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: python3 cli.py <command>\n")
        sys.exit(2)
    cmd = sys.argv[1].strip()
    raw_in = sys.stdin.read().strip()
    payload = json.loads(raw_in) if raw_in else {}
    try:
        result = handle_command(cmd, payload)
        sys.stdout.write(json.dumps(result))
    except Exception as exc:
        sys.stderr.write(str(exc))
        sys.exit(1)


if __name__ == "__main__":
    main()
