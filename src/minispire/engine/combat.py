"""One fight. `step` is pure; all randomness comes through the `rng` argument."""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from minispire.data import GameData
from minispire.engine.cards import apply_card, deal_damage
from minispire.engine.enemies import initial_intent, move_damage, next_intent
from minispire.engine.state import Action, CombatState, EndTurn, Enemy, PlayCard, Player


def new_combat(
    data: GameData, encounter: str, hp: int, max_hp: int, rng: np.random.Generator
) -> CombatState:
    spec = data.enemies[encounter]
    lo, hi = spec.hp
    enemy_hp = int(rng.integers(lo, hi + 1))
    enemy = Enemy(hp=enemy_hp, max_hp=enemy_hp, kind=spec.id, intent=initial_intent(spec))
    deck = [cid for cid, n in data.player.deck.items() for _ in range(n)]
    player = Player(hp=hp, max_hp=max_hp, draw=tuple(sorted(deck)))
    state = CombatState(player=player, enemies=(enemy,))
    return _start_player_turn(data, state, rng)


def legal_actions(data: GameData, s: CombatState) -> list[Action]:
    if s.done:
        return []
    actions: list[Action] = []
    for i, cid in enumerate(s.player.hand):
        card = data.cards[cid]
        if card.cost > s.player.energy:
            continue
        if card.type == "attack":
            actions.extend(PlayCard(i, t) for t, e in enumerate(s.enemies) if e.alive)
        else:
            actions.append(PlayCard(i))
    actions.append(EndTurn())
    return actions


def step(data: GameData, s: CombatState, action: Action, rng: np.random.Generator) -> CombatState:
    if s.done:
        raise ValueError("combat is over")
    if isinstance(action, EndTurn):
        return _end_turn(data, s, rng)
    return _play_card(data, s, action)


def incoming_damage(data: GameData, s: CombatState) -> int:
    """Damage the player would take this turn with zero block."""
    total = 0
    for e in s.enemies:
        if e.alive:
            total += move_damage(data.enemies[e.kind].moves[e.intent], e, s.player)
    return total


def _play_card(data: GameData, s: CombatState, a: PlayCard) -> CombatState:
    p = s.player
    if not 0 <= a.hand_index < len(p.hand):
        raise ValueError(f"no card at hand index {a.hand_index}")
    card = data.cards[p.hand[a.hand_index]]
    if card.cost > p.energy:
        raise ValueError(f"{card.name} costs {card.cost}, have {p.energy}")
    enemies = list(s.enemies)
    target = None
    if card.type == "attack":
        if a.target is None or not (0 <= a.target < len(enemies)) or not enemies[a.target].alive:
            raise ValueError(f"{card.name} needs a living target")
        target = enemies[a.target]
    elif a.target is not None:
        raise ValueError(f"{card.name} takes no target")

    hand = list(p.hand)
    hand.pop(a.hand_index)
    p = replace(
        p,
        energy=p.energy - card.cost,
        hand=tuple(hand),
        discard=tuple(sorted(p.discard + (card.id,))),
    )
    p, target = apply_card(card, p, target)
    if target is not None:
        enemies[a.target] = target
        if not target.alive and p.shrink_from == a.target:
            p = replace(p, shrink_from=None)
    return replace(s, player=p, enemies=tuple(enemies))


def _end_turn(data: GameData, s: CombatState, rng: np.random.Generator) -> CombatState:
    p = s.player
    p = replace(p, hand=(), discard=tuple(sorted(p.discard + p.hand)))
    # Statuses tick at the end of the round, after enemies act, except on the round they
    # were applied: Roar's 3 Vulnerable covers the next three enemy attacks, not two.
    vulnerable_before = p.vulnerable
    enemies = list(s.enemies)
    for i, e in enumerate(enemies):
        if not e.alive:
            continue
        spec = data.enemies[e.kind]
        move = spec.moves[e.intent]
        e = replace(e, block=0)
        if move.damage:
            for _ in range(move.hits):
                p = deal_damage(p, move_damage(move, e, p) // move.hits)
        if move.block:
            e = replace(e, block=e.block + move.block)
        if move.strength:
            e = replace(e, strength=e.strength + move.strength)
        if move.vulnerable:
            p = replace(p, vulnerable=p.vulnerable + move.vulnerable)
        if move.shrink:
            p = replace(p, shrink_from=i)
        history = e.history + (e.intent,)
        e = replace(
            e,
            history=history,
            intent=next_intent(spec, history, rng),
            vulnerable=max(e.vulnerable - 1, 0),
        )
        enemies[i] = e
        if not p.alive:
            return replace(s, player=p, enemies=tuple(enemies))
    if p.vulnerable == vulnerable_before:
        p = replace(p, vulnerable=max(p.vulnerable - 1, 0))
    s = replace(s, player=p, enemies=tuple(enemies), turn=s.turn + 1)
    return _start_player_turn(data, s, rng)


def _start_player_turn(data: GameData, s: CombatState, rng: np.random.Generator) -> CombatState:
    p = replace(s.player, block=0, energy=data.player.energy)
    return replace(s, player=_draw(p, data.player.draw, rng))


def _draw(p: Player, n: int, rng: np.random.Generator) -> Player:
    hand, draw, discard = list(p.hand), list(p.draw), list(p.discard)
    for _ in range(n):
        if not draw:
            if not discard:
                break
            draw, discard = discard, []
        hand.append(draw.pop(int(rng.integers(len(draw)))))
    return replace(
        p, hand=tuple(sorted(hand)), draw=tuple(sorted(draw)), discard=tuple(sorted(discard))
    )
