from dataclasses import replace

import pytest

from minispire.engine.combat import legal_actions, step
from minispire.engine.state import EndTurn, PlayCard
from tests.conftest import idx


def test_strike_deals_6(data, make_state, rng):
    s = make_state()
    s2 = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s2.enemies[0].hp == 44
    assert s2.player.energy == 2
    assert s2.player.discard == ("strike",)


def test_defend_blocks_5(data, make_state, rng):
    s = make_state()
    s2 = step(data, s, PlayCard(idx(s, "defend")), rng)
    assert s2.player.block == 5


def test_bash_deals_8_and_applies_2_vulnerable(data, make_state, rng):
    s = make_state()
    s2 = step(data, s, PlayCard(idx(s, "bash"), 0), rng)
    assert s2.enemies[0].hp == 42
    assert s2.enemies[0].vulnerable == 2
    assert s2.player.energy == 1


def test_vulnerable_strike_deals_9(data, make_state, rng):
    s = make_state()
    s = step(data, s, PlayCard(idx(s, "bash"), 0), rng)
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 42 - 9


def test_shrunk_strike_deals_4(data, make_state, rng):
    s = make_state(shrink_from=0)
    s2 = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s2.enemies[0].hp == 50 - 4  # floor(6 * 0.7) = 4


def test_shrunk_and_vulnerable_floors_once(data, make_state, rng):
    s = make_state(shrink_from=0)
    s = replace(s, enemies=(replace(s.enemies[0], vulnerable=1),))
    s2 = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s2.enemies[0].hp == 50 - 6  # floor(6 * 0.7 * 1.5) = floor(6.3) = 6


def test_block_absorbs_before_hp(data, make_state, rng):
    s = make_state()
    s = replace(s, enemies=(replace(s.enemies[0], block=4),))
    s2 = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s2.enemies[0].block == 0
    assert s2.enemies[0].hp == 48


def test_energy_is_enforced(data, make_state, rng):
    s = make_state(energy=1)
    legal = legal_actions(data, s)
    assert all(
        not (isinstance(a, PlayCard) and s.player.hand[a.hand_index] == "bash") for a in legal
    )
    with pytest.raises(ValueError):
        step(data, s, PlayCard(idx(s, "bash"), 0), rng)


def test_attack_needs_target_and_skill_refuses_one(data, make_state, rng):
    s = make_state()
    with pytest.raises(ValueError):
        step(data, s, PlayCard(idx(s, "strike")), rng)
    with pytest.raises(ValueError):
        step(data, s, PlayCard(idx(s, "defend"), 0), rng)


def test_end_turn_always_legal(data, make_state):
    s = make_state(energy=0)
    assert legal_actions(data, s) == [EndTurn()]
