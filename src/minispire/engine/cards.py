"""Card effects. Damage order: Strength adds, then multipliers, one floor at the end."""

from __future__ import annotations

from dataclasses import replace

from minispire.data import CardSpec
from minispire.engine.state import Creature, Enemy, Player

VULNERABLE_MULT = 1.5
SHRINK_MULT = 0.7


def card_damage(card: CardSpec, player: Player, target: Creature) -> int:
    if card.damage <= 0:
        return 0
    dmg = float(card.damage + player.strength)
    if player.shrink:
        dmg *= SHRINK_MULT
    if target.vulnerable > 0:
        dmg *= VULNERABLE_MULT
    return max(int(dmg), 0)


def deal_damage(target: Creature, amount: int) -> Creature:
    absorbed = min(target.block, amount)
    return replace(
        target, block=target.block - absorbed, hp=max(target.hp - (amount - absorbed), 0)
    )


def apply_card(card: CardSpec, player: Player, enemy: Enemy | None) -> tuple[Player, Enemy | None]:
    """Resolve one card against an optional target. Energy and hand bookkeeping live in combat."""
    if card.block:
        player = replace(player, block=player.block + card.block)
    if enemy is not None and card.damage:
        enemy = deal_damage(enemy, card_damage(card, player, enemy))
    if enemy is not None and card.vulnerable:
        enemy = replace(enemy, vulnerable=enemy.vulnerable + card.vulnerable)
    return player, enemy
