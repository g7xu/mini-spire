"""Enemy intents as a function of the enemy's move history, plus intent damage."""

from __future__ import annotations

import numpy as np

from minispire.data import EnemySpec, Move
from minispire.engine.cards import VULNERABLE_MULT
from minispire.engine.state import Enemy, Player


def initial_intent(spec: EnemySpec) -> str:
    p = spec.pattern
    return p.opener if p.opener else p.moves[0]


def next_intent(spec: EnemySpec, history: tuple[str, ...], rng: np.random.Generator) -> str:
    p = spec.pattern
    if p.kind == "cycle":
        taken = len(history) - (1 if p.opener else 0)
        return p.moves[taken % len(p.moves)]
    if p.kind == "random_no_repeat":
        last = history[-1] if history else None
        spent = {m for m in p.once_per_fight if m in history}
        choices = [m for m in p.moves if m != last and m not in spent]
        return choices[int(rng.integers(len(choices)))]
    raise ValueError(f"unknown pattern kind {p.kind!r}")


def move_damage(move: Move, enemy: Enemy, player: Player) -> int:
    """Total damage the move would deal to the player before block."""
    if move.damage <= 0:
        return 0
    per_hit = float(move.damage + enemy.strength)
    if player.vulnerable > 0:
        per_hit *= VULNERABLE_MULT
    return max(int(per_hit), 0) * move.hits


def describe_intent(spec: EnemySpec, enemy: Enemy, player: Player) -> str:
    move = spec.moves[enemy.intent]
    parts = [move.name]
    if move.damage:
        per = move_damage(move, enemy, player) // move.hits
        parts.append(f"attack {per}" + (f"x{move.hits}" if move.hits > 1 else ""))
    if move.block:
        parts.append(f"block {move.block}")
    if move.strength:
        parts.append(f"+{move.strength} Str")
    if move.vulnerable:
        parts.append(f"{move.vulnerable} Vulnerable")
    if move.shrink:
        parts.append("Shrink")
    return " / ".join(parts)
