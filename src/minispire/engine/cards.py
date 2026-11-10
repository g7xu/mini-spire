"""Damage, block and status rules shared by cards and enemy moves.

Damage order: base + Strength, then every multiplier, one floor at the end, per hit.
"""

from __future__ import annotations

from dataclasses import replace

from minispire.data import CardSpec
from minispire.engine.state import Creature, Enemy, Player

VULNERABLE_MULT = 1.5
WEAK_MULT = 0.75
SHRINK_MULT = 0.7
FRAIL_MULT = 0.75

DEBUFFS = {"vulnerable", "weak", "frail", "tangled"}


def card_cost(card: CardSpec, player: Player) -> int:
    return card.cost + (1 if card.type == "attack" and player.tangled > 0 else 0)


def card_damage(card: CardSpec, player: Player, target: Creature) -> int:
    if card.damage <= 0:
        return 0
    dmg = float(card.damage + player.strength)
    if player.shrink:
        dmg *= SHRINK_MULT
    if player.weak > 0:
        dmg *= WEAK_MULT
    if target.vulnerable > 0:
        dmg *= VULNERABLE_MULT
    return max(int(dmg), 0)


def card_block(card: CardSpec, player: Player) -> int:
    if card.block <= 0:
        return 0
    blk = float(card.block)
    if player.frail > 0:
        blk *= FRAIL_MULT
    return max(int(blk), 0)


def deal_damage(target: Creature, amount: int) -> Creature:
    """One hit: block absorbs first; Slippery turns any HP loss into exactly 1."""
    absorbed = min(target.block, amount)
    loss = amount - absorbed
    target = replace(target, block=target.block - absorbed)
    if loss > 0 and isinstance(target, Enemy) and target.slippery > 0:
        loss = 1
        target = replace(target, slippery=target.slippery - 1)
    return replace(target, hp=max(target.hp - loss, 0))


def apply_debuff(target: Creature, name: str, stacks: int) -> Creature:
    """Add stacks of a debuff, unless Artifact negates this application."""
    if stacks <= 0:
        return target
    if isinstance(target, Enemy) and target.artifact > 0:
        return replace(target, artifact=target.artifact - 1)
    return replace(target, **{name: getattr(target, name) + stacks})


def apply_card(card: CardSpec, player: Player, enemy: Enemy | None) -> tuple[Player, Enemy | None]:
    """Resolve one card's block, damage and debuffs. Piles, energy and draw live in combat."""
    if card.block:
        player = replace(player, block=player.block + card_block(card, player))
    if enemy is not None and card.damage:
        enemy = deal_damage(enemy, card_damage(card, player, enemy))
    if enemy is not None and card.vulnerable:
        enemy = apply_debuff(enemy, "vulnerable", card.vulnerable)
    return player, enemy
