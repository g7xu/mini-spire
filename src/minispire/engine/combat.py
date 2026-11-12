"""One fight. `step` is pure; all randomness comes through the `rngs` argument."""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from minispire.data import GameData
from minispire.engine.cards import apply_card, apply_debuff, card_cost, deal_damage
from minispire.engine.enemies import initial_intent, move_damage, move_damage_per_hit, next_intent
from minispire.engine.rng import Rngs
from minispire.engine.state import (
    Action,
    CombatState,
    EndTurn,
    Enemy,
    PlayCard,
    Player,
    SlotRoll,
)


def expand_encounter(
    data: GameData, encounter: str, rng: np.random.Generator
) -> list[tuple[str, str | None]]:
    """The encounter's enemies as (enemy id, opener) in slot order, with random members
    resolved."""
    out: list[tuple[str, str | None]] = []

    def walk(entries) -> None:
        for e in entries:
            if "enemy" in e:
                out.append((e["enemy"], e["opener"]))
            elif "sample" in e:
                picks = rng.choice(len(e["sample"]), size=e["k"], replace=False)
                out.extend((e["sample"][i], None) for i in sorted(picks))
            else:
                walk(e["one_of"][int(rng.integers(len(e["one_of"])))])

    walk(data.encounters[encounter].enemies)
    return out


def roll_hp(data: GameData, kind: str, rng: np.random.Generator) -> int:
    lo, hi = data.enemies[kind].hp
    return int(rng.integers(lo, hi + 1))


def roll_lineup(data: GameData, encounter: str, rng: np.random.Generator) -> tuple[SlotRoll, ...]:
    """Resolve the encounter's members, then roll each one's HP, all from `rng` (the setup
    stream in a run)."""
    return tuple(
        SlotRoll(kind, roll_hp(data, kind, rng), opener)
        for kind, opener in expand_encounter(data, encounter, rng)
    )


def spawn(data: GameData, roll: SlotRoll, ai: np.random.Generator) -> Enemy:
    """A rolled enemy entering the fight; `ai` chooses its first intent."""
    spec = data.enemies[roll.kind]
    return Enemy(
        hp=roll.hp,
        max_hp=roll.hp,
        kind=roll.kind,
        intent=initial_intent(spec, ai, roll.opener),
        artifact=spec.artifact,
        slippery=spec.slippery,
        minion=spec.minion,
        illusion=spec.illusion,
    )


def new_combat(
    data: GameData, lineup: tuple[SlotRoll, ...], hp: int, max_hp: int, rngs: Rngs
) -> CombatState:
    enemies = tuple(spawn(data, roll, rngs.ai(0, slot)) for slot, roll in enumerate(lineup))
    deck = [cid for cid, n in data.player.deck.items() for _ in range(n)]
    player = Player(hp=hp, max_hp=max_hp, draw=tuple(sorted(deck)))
    state = CombatState(player=player, enemies=enemies)
    return _start_player_turn(data, state, rngs)


def legal_actions(data: GameData, s: CombatState) -> list[Action]:
    if s.done:
        return []
    actions: list[Action] = []
    for i, cid in enumerate(s.player.hand):
        card = data.cards[cid]
        if card.unplayable or card_cost(card, s.player) > s.player.energy:
            continue
        if card.type == "attack":
            actions.extend(PlayCard(i, t) for t, e in enumerate(s.enemies) if e.alive)
        else:
            actions.append(PlayCard(i))
    actions.append(EndTurn())
    return actions


def step(data: GameData, s: CombatState, action: Action, rngs: Rngs) -> CombatState:
    if s.done:
        raise ValueError("combat is over")
    if isinstance(action, EndTurn):
        return _end_turn(data, s, rngs)
    return _play_card(data, s, action, rngs)


def incoming_damage(data: GameData, s: CombatState) -> int:
    """Damage the player would take before their next turn with zero block: Constrict at the
    end of this turn plus every acting enemy's attack."""
    total = sum(n for slot, n in s.player.constrict if s.enemies[slot].alive)
    for e in s.enemies:
        if e.alive:
            total += move_damage(data.enemies[e.kind].moves[e.intent], e, s.player)
    return total


def _play_card(data: GameData, s: CombatState, a: PlayCard, rngs: Rngs) -> CombatState:
    p = s.player
    if not 0 <= a.hand_index < len(p.hand):
        raise ValueError(f"no card at hand index {a.hand_index}")
    card = data.cards[p.hand[a.hand_index]]
    if card.unplayable:
        raise ValueError(f"{card.name} cannot be played")
    cost = card_cost(card, p)
    if cost > p.energy:
        raise ValueError(f"{card.name} costs {cost}, have {p.energy}")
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
    pile = "exhaust" if card.exhaust else "discard"
    p = replace(p, energy=p.energy - cost, hand=tuple(hand))
    p = replace(p, **{pile: tuple(sorted(getattr(p, pile) + (card.id,)))})
    p, target = apply_card(card, p, target)
    if card.draw:
        # The piles a card has left for grow with every play, so each play this turn gets its
        # own draw.
        p = _draw(p, card.draw, rngs.draw(s.turn, 1 + len(p.discard) + len(p.exhaust)))
    if target is not None:
        enemies[a.target] = target
        if not target.alive:
            p, enemies[a.target] = _on_enemy_death(p, target, a.target, s.turn)
    return replace(s, player=p, enemies=tuple(enemies))


def _on_enemy_death(p: Player, e: Enemy, slot: int, turn: int) -> tuple[Player, Enemy]:
    if e.illusion:
        e = replace(e, down_since=turn)
    if p.shrink_from == slot:
        p = replace(p, shrink_from=None)
    if any(src == slot for src, _ in p.constrict):
        p = replace(p, constrict=tuple((src, n) for src, n in p.constrict if src != slot))
    return p, e


def _end_turn(data: GameData, s: CombatState, rngs: Rngs) -> CombatState:
    p = s.player
    ethereal = tuple(c for c in p.hand if data.cards[c].ethereal)
    kept = tuple(c for c in p.hand if not data.cards[c].ethereal)
    p = replace(
        p,
        hand=(),
        discard=tuple(sorted(p.discard + kept)),
        exhaust=tuple(sorted(p.exhaust + ethereal)),
    )

    # End of the player's turn: Constrict hits (block absorbs it), then Frail and Tangled tick.
    for slot, n in p.constrict:
        if s.enemies[slot].alive:
            p = deal_damage(p, n)
    if not p.alive:
        return replace(s, player=p)
    p = replace(p, frail=max(p.frail - 1, 0), tangled=max(p.tangled - 1, 0))

    # Vulnerable and Weak on the player tick at the end of the round, after enemies act, but not
    # on the round they were applied: Roar's 3 Vulnerable covers the next three enemy attacks.
    vulnerable_before, weak_before = p.vulnerable, p.weak
    enemies = list(s.enemies)
    acting = len(enemies)  # an enemy summoned this round first acts next round
    for i in range(acting):
        e = enemies[i]
        if e.illusion and not e.alive:
            if e.down_since is None or e.down_since >= s.turn:
                continue
            e = replace(e, hp=e.max_hp, down_since=None)
        elif not e.alive:
            continue
        spec = data.enemies[e.kind]
        move = spec.moves[e.intent]
        e = replace(e, block=0)
        per_hit = move_damage_per_hit(move, e, p)
        for _ in range(move.hits if move.damage else 0):
            p = deal_damage(p, per_hit)
        if move.block:
            e = replace(e, block=e.block + move.block)
        if move.strength:
            e = replace(e, strength=e.strength + move.strength)
        for name in ("vulnerable", "weak", "frail", "tangled"):
            p = apply_debuff(p, name, getattr(move, name))
        if move.constrict:
            stacks = dict(p.constrict)
            stacks[i] = stacks.get(i, 0) + move.constrict
            p = replace(p, constrict=tuple(sorted(stacks.items())))
        if move.shrink:
            p = replace(p, shrink_from=i)
        if move.add_cards:
            added = tuple(cid for cid, n in move.add_cards for _ in range(n))
            p = replace(p, discard=tuple(sorted(p.discard + added)))
        if move.summon:
            kind = move.summon
            rng = rngs.summon(s.turn, len(enemies))
            enemies.append(spawn(data, SlotRoll(kind, roll_hp(data, kind, rng)), rng))
        history = e.history + (e.intent,)
        e = replace(
            e,
            history=history,
            intent=next_intent(spec, history, rngs.ai(s.turn, i)),
            vulnerable=max(e.vulnerable - 1, 0),
            weak=max(e.weak - 1, 0),
        )
        enemies[i] = e
        if not p.alive:
            return replace(s, player=p, enemies=tuple(enemies))
    if p.vulnerable == vulnerable_before:
        p = replace(p, vulnerable=max(p.vulnerable - 1, 0))
    if p.weak == weak_before:
        p = replace(p, weak=max(p.weak - 1, 0))
    s = replace(s, player=p, enemies=tuple(enemies), turn=s.turn + 1)
    return _start_player_turn(data, s, rngs)


def _start_player_turn(data: GameData, s: CombatState, rngs: Rngs) -> CombatState:
    p = replace(s.player, block=0, energy=data.player.energy)
    return replace(s, player=_draw(p, data.player.draw, rngs.draw(s.turn)))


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
