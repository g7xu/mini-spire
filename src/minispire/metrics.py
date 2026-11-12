"""Paired evaluation summaries and uncertainty intervals."""

from __future__ import annotations

import math

import numpy as np


def mean_interval(values):
    x = np.asarray(values, dtype=float)
    if not len(x):
        raise ValueError("at least one sample required")
    se = float(x.std(ddof=1) / math.sqrt(len(x))) if len(x) > 1 else None
    return {
        "n": len(x),
        "mean": float(x.mean()),
        "standard_error": se,
        "mean_ci95_normal": [float(x.mean() - 1.96 * se), float(x.mean() + 1.96 * se)]
        if se is not None
        else None,
    }


def wilson(wins, n):
    if n < 1:
        raise ValueError("positive sample count required")
    z, p = 1.96, wins / n
    center = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return [max(0.0, center - half), min(1.0, center + half)]


def summarize_rows(rows, max_hp=80, hp_weight=0.1):
    if not rows:
        raise ValueError("no evaluation rows")
    won = [r for r in rows if r["cleared"]]
    return {
        "n": len(rows),
        "clear_rate": len(won) / len(rows),
        "clear_rate_ci95_wilson": wilson(len(won), len(rows)),
        "final_hp_all": mean_interval([r["final_hp"] for r in rows]),
        "final_hp_wins": mean_interval([r["final_hp"] for r in won]) if won else None,
        "terminal_value": mean_interval(
            [r["cleared"] * (1 + hp_weight * r["final_hp"] / max_hp) for r in rows]
        ),
    }


def paired_comparison(a, b):
    aa, bb = {r["seed"]: r for r in a}, {r["seed"]: r for r in b}
    if len(aa) != len(a) or len(bb) != len(b) or aa.keys() != bb.keys() or not aa:
        raise ValueError("paired evaluation requires the same unique, nonempty seed set")
    seeds = sorted(aa)
    return {
        "a_only_cleared": sum(aa[s]["cleared"] > bb[s]["cleared"] for s in seeds),
        "b_only_cleared": sum(bb[s]["cleared"] > aa[s]["cleared"] for s in seeds),
        "clear_rate_difference": mean_interval(
            [aa[s]["cleared"] - bb[s]["cleared"] for s in seeds]
        ),
        "final_hp_difference": mean_interval(
            [aa[s]["final_hp"] - bb[s]["final_hp"] for s in seeds]
        ),
    }
