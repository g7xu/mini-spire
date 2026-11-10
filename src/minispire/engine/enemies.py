"""Enemy intents as a function of the last move taken, plus intent damage."""

from __future__ import annotations

import numpy as np

from minispire.data import Choice, EnemySpec, Move
from minispire.engine.cards import VULNERABLE_MULT, WEAK_MULT
from minispire.engine.state import Enemy, Player


def choose(
    spec: EnemySpec, choice: Choice, history: tuple[str, ...], rng: np.random.Generator
) -> str:
    """Pick from a weighted choice after dropping moves the pattern's constraints forbid, and
    renormalising the rest. Draws from `rng` only when more than one move remains."""
    p = spec.pattern
    last = history[-1] if history else None
    allowed = [
        (m, w)
        for m, w in choice.weights
        if not (m == last and m in p.no_repeat) and not (m in p.once_per_fight and m in history)
    ]
    if not allowed:
        raise ValueError(f"{spec.id}: every move after {last!r} is forbidden")
    if len(allowed) == 1:
        return allowed[0][0]
    total = sum(w for _, w in allowed)
    r = rng.random() * total
    for m, w in allowed:
        r -= w
        if r < 0:
            return m
    return allowed[-1][0]


def initial_intent(spec: EnemySpec, rng: np.random.Generator, opener: str | None = None) -> str:
    return opener if opener is not None else choose(spec, spec.pattern.start, (), rng)


def next_intent(spec: EnemySpec, history: tuple[str, ...], rng: np.random.Generator) -> str:
    return choose(spec, spec.pattern.next[history[-1]], history, rng)


def move_damage_per_hit(move: Move, enemy: Enemy, player: Player) -> int:
    if move.damage <= 0:
        return 0
    per_hit = float(move.damage + enemy.strength)
    if enemy.weak > 0:
        per_hit *= WEAK_MULT
    if player.vulnerable > 0:
        per_hit *= VULNERABLE_MULT
    return max(int(per_hit), 0)


def move_damage(move: Move, enemy: Enemy, player: Player) -> int:
    """Total damage the move would deal to the player before block."""
    return move_damage_per_hit(move, enemy, player) * move.hits


def describe_intent(spec: EnemySpec, enemy: Enemy, player: Player) -> str:
    move = spec.moves[enemy.intent]
    parts = [move.name]
    if move.damage:
        per = move_damage_per_hit(move, enemy, player)
        parts.append(f"attack {per}" + (f"x{move.hits}" if move.hits > 1 else ""))
    if move.block:
        parts.append(f"block {move.block}")
    if move.strength:
        parts.append(f"+{move.strength} Str")
    for name in ("vulnerable", "weak", "frail", "constrict", "tangled"):
        n = getattr(move, name)
        if n:
            parts.append(f"{n} {name.capitalize()}")
    if move.shrink:
        parts.append("Shrink")
    for cid, n in move.add_cards:
        parts.append(f"+{n} {cid.capitalize()}")
    if move.summon:
        parts.append(f"summon {move.summon.replace('_', ' ')}")
    return " / ".join(parts)
