"""MCDA (Weighted Scoring Model) and TOPSIS stability verification using NumPy."""

from __future__ import annotations

from typing import Any

import numpy as np

CRITERIA_KEYS = [
    "expected_results",
    "time_fit",
    "cost_efficiency",
    "feasibility",
    "resources_fit",
    "risk_safety",
]

DEFAULT_MCDA_WEIGHTS: dict[str, float] = {
    "expected_results": 0.25,
    "time_fit": 0.18,
    "cost_efficiency": 0.15,
    "feasibility": 0.18,
    "resources_fit": 0.12,
    "risk_safety": 0.12,
}


def normalize_weights(weights: dict[str, float] | None) -> dict[str, float]:
    """Normalize criteria weights so they sum to 1.0."""
    raw = {k: max(0.0, float((weights or {}).get(k, DEFAULT_MCDA_WEIGHTS[k]))) for k in CRITERIA_KEYS}
    total = sum(raw.values())
    if total <= 0:
        return dict(DEFAULT_MCDA_WEIGHTS)
    return {k: round(v / total, 4) for k, v in raw.items()}


def assign_tier(rank_index: int, score_100: float) -> str:
    """Assign Tier 1 / Tier 2 / Tier 3 label as defined in Proposal Section 7."""
    if rank_index == 0 and score_100 >= 55.0:
        return "Tier 1 (Most Suitable)"
    if rank_index <= 1 and score_100 >= 55.0:
        return "Tier 2 (Good Alternative)"
    return "Tier 3 (Possible but Limited)"


def rank_plans_mcda(
    plans: list[dict[str, Any]],
    weights: dict[str, float] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Rank candidate plans via Weighted Scoring (0-100) and verify stability with TOPSIS."""
    if not plans:
        return [], {"weights": normalize_weights(weights), "ranking_stable": True, "method": "MCDA + TOPSIS"}

    norm_weights = normalize_weights(weights)
    w_vec = np.array([norm_weights[k] for k in CRITERIA_KEYS], dtype=float)

    # Decision matrix: rows = plans, cols = criteria (each 0..10, all benefit criteria where higher = better)
    matrix = np.array(
        [[float(p.get("scores", {}).get(k, 5.0)) for k in CRITERIA_KEYS] for p in plans],
        dtype=float,
    )
    matrix = np.clip(matrix, 0.0, 10.0)

    # 1. Weighted Scoring Model (0-100 scale)
    weighted_scores_100 = (matrix / 10.0) @ w_vec * 100.0

    # 2. TOPSIS (Technique for Order of Preference by Similarity to Ideal Solution)
    col_norms = np.linalg.norm(matrix, axis=0)
    col_norms = np.where(col_norms == 0, 1.0, col_norms)
    norm_matrix = matrix / col_norms
    weighted_norm = norm_matrix * w_vec

    ideal_best = np.max(weighted_norm, axis=0)
    ideal_worst = np.min(weighted_norm, axis=0)

    dist_best = np.linalg.norm(weighted_norm - ideal_best, axis=1)
    dist_worst = np.linalg.norm(weighted_norm - ideal_worst, axis=1)
    denom = dist_best + dist_worst
    topsis_scores = np.where(denom == 0, 0.5, dist_worst / denom)

    # Order indices descending by weighted score (tie-break by TOPSIS)
    wsm_order = list(np.argsort(-weighted_scores_100, kind="mergesort"))
    topsis_order = list(np.argsort(-topsis_scores, kind="mergesort"))

    ranked_plans: list[dict[str, Any]] = []
    for rank_idx, orig_idx in enumerate(wsm_order):
        plan_copy = dict(plans[orig_idx])
        wsm_val = round(float(weighted_scores_100[orig_idx]), 1)
        topsis_val = round(float(topsis_scores[orig_idx]), 3)
        topsis_rank = topsis_order.index(orig_idx) + 1

        contributions = {
            k: round((float(matrix[orig_idx, c_idx]) / 10.0) * norm_weights[k] * 100.0, 1)
            for c_idx, k in enumerate(CRITERIA_KEYS)
        }

        plan_copy["mcda_score"] = wsm_val
        plan_copy["topsis_score"] = topsis_val
        plan_copy["rank"] = rank_idx + 1
        plan_copy["topsis_rank"] = topsis_rank
        plan_copy["tier"] = assign_tier(rank_idx, wsm_val)
        plan_copy["score_breakdown"] = contributions
        ranked_plans.append(plan_copy)

    top_match = wsm_order[0] == topsis_order[0]
    full_match = wsm_order == topsis_order

    metadata = {
        "weights": norm_weights,
        "method": "Weighted Scoring (NumPy) + TOPSIS verification",
        "top_choice_stable": bool(top_match),
        "full_order_stable": bool(full_match),
        "wsm_order": [plans[i].get("id") for i in wsm_order],
        "topsis_order": [plans[i].get("id") for i in topsis_order],
    }
    return ranked_plans, metadata
