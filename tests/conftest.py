from __future__ import annotations

import numpy as np
import pytest

from minispire.data import load_data
from minispire.engine.combat import new_combat, roll_lineup
from minispire.engine.enemies import initial_intent
from minispire.engine.rng import Rngs
from minispire.engine.state import CombatState, Enemy, Player


@pytest.fixture(scope="session")
def data():
    return load_data()


@pytest.fixture
def rng():
    return Rngs.from_seed(0)


@pytest.fixture
def make_enemy(data):
    """An enemy with a fixed HP, its spec's powers, and its first intent."""

    def _make(kind: str, hp: int = 50, opener: str | None = None, **kw) -> Enemy:
        spec = data.enemies[kind]
        return Enemy(
            hp=hp,
            max_hp=hp,
            kind=kind,
            intent=initial_intent(spec, np.random.default_rng(0), opener),
            artifact=spec.artifact,
            slippery=spec.slippery,
            minion=spec.minion,
            illusion=spec.illusion,
            **kw,
        )

    return _make


@pytest.fixture
def make_state(make_enemy):
    """Hand-built fight: a chosen hand against one enemy (or `enemies`), no draw pile unless
    given."""

    def _make(
        hand=("strike", "strike", "defend", "defend", "bash"),
        energy=3,
        hp=80,
        enemy="nibbit",
        enemy_hp=50,
        enemies=None,
        draw=(),
        discard=(),
        **player_kw,
    ) -> CombatState:
        foes = tuple(enemies) if enemies is not None else (make_enemy(enemy, enemy_hp),)
        p = Player(
            hp=hp,
            max_hp=80,
            energy=energy,
            hand=tuple(sorted(hand)),
            draw=tuple(sorted(draw)),
            discard=tuple(sorted(discard)),
            **player_kw,
        )
        return CombatState(player=p, enemies=foes)

    return _make


def fight(data, encounter: str, rngs: Rngs, hp: int = 80, max_hp: int = 80) -> CombatState:
    """A fresh fight of `encounter`, its lineup rolled from `rngs.setup` as `new_run` would."""
    return new_combat(data, roll_lineup(data, encounter, rngs.setup), hp, max_hp, rngs)


def idx(s: CombatState, card: str) -> int:
    return s.player.hand.index(card)
