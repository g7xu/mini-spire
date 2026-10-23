from __future__ import annotations

import numpy as np
import pytest

from minispire.data import load_data
from minispire.engine.enemies import initial_intent
from minispire.engine.state import CombatState, Enemy, Player


@pytest.fixture(scope="session")
def data():
    return load_data()


@pytest.fixture
def rng():
    return np.random.default_rng(0)


@pytest.fixture
def make_state(data):
    """Hand-built fight: a chosen hand against one enemy, no draw pile unless given."""

    def _make(
        hand=("strike", "strike", "defend", "defend", "bash"),
        energy=3,
        hp=80,
        enemy="nibbit",
        enemy_hp=50,
        draw=(),
        discard=(),
        **player_kw,
    ) -> CombatState:
        spec = data.enemies[enemy]
        e = Enemy(hp=enemy_hp, max_hp=enemy_hp, kind=enemy, intent=initial_intent(spec))
        p = Player(
            hp=hp,
            max_hp=80,
            energy=energy,
            hand=tuple(sorted(hand)),
            draw=tuple(sorted(draw)),
            discard=tuple(sorted(discard)),
            **player_kw,
        )
        return CombatState(player=p, enemies=(e,))

    return _make


def idx(s: CombatState, card: str) -> int:
    return s.player.hand.index(card)
