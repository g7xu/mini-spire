from collections import Counter
from dataclasses import replace

import numpy as np

from minispire.engine.combat import incoming_damage, new_combat, step
from minispire.engine.state import EndTurn, PlayCard
from tests.conftest import idx


def test_new_combat_draws_five_from_ten(data, rng):
    s = new_combat(data, "nibbit", hp=80, max_hp=80, rng=rng)
    assert len(s.player.hand) == 5
    assert len(s.player.draw) == 5
    assert s.player.energy == 3
    assert Counter(s.player.hand + s.player.draw) == Counter(
        {"strike": 5, "defend": 4, "bash": 1}
    )


def test_discard_reshuffles_into_draw(data, rng):
    s = new_combat(data, "fuzzy_wurm_crawler", hp=80, max_hp=80, rng=rng)
    s = step(data, s, EndTurn(), rng)  # turn 2: draw pile now empty
    assert len(s.player.draw) == 0 and len(s.player.discard) == 5
    s = step(data, s, EndTurn(), rng)  # turn 3: reshuffle
    assert len(s.player.hand) == 5
    assert len(s.player.draw) == 5
    assert len(s.player.discard) == 0


def test_player_block_resets_at_turn_start(data, make_state, rng):
    s = make_state(enemy="fuzzy_wurm_crawler")
    s = step(data, s, PlayCard(idx(s, "defend")), rng)
    s = step(data, s, PlayCard(idx(s, "defend")), rng)
    assert s.player.block == 10
    s = step(data, s, EndTurn(), rng)  # Acid Goop for 4 is fully absorbed
    assert s.player.hp == 80
    assert s.player.block == 0


def test_enemy_attack_hits_hp_through_block(data, make_state, rng):
    s = make_state(enemy="nibbit")  # Butt for 12
    s = step(data, s, PlayCard(idx(s, "defend")), rng)
    s = step(data, s, EndTurn(), rng)
    assert s.player.hp == 80 - 7


def test_enemy_block_lasts_through_player_turn(data, make_state, rng):
    s = make_state(enemy="nibbit", enemy_hp=50)
    s = step(data, s, EndTurn(), rng)  # Butt
    s = step(data, s, EndTurn(), rng)  # Hesitant Slice: +5 block
    assert s.enemies[0].block == 5
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 49 and s.enemies[0].block == 0


def test_vulnerable_on_enemy_ticks_at_end_of_its_turn(data, make_state, rng):
    s = make_state(enemy="fuzzy_wurm_crawler", hand=("bash",) * 1, draw=("strike",) * 9)
    s = step(data, s, PlayCard(idx(s, "bash"), 0), rng)
    assert s.enemies[0].vulnerable == 2
    s = step(data, s, EndTurn(), rng)
    assert s.enemies[0].vulnerable == 1
    s = step(data, s, EndTurn(), rng)
    assert s.enemies[0].vulnerable == 0


def test_vulnerable_on_player_increases_enemy_damage(data, make_state, rng):
    s = make_state(enemy="nibbit", vulnerable=1)  # Butt 12 -> 18
    assert incoming_damage(data, s) == 18
    s = step(data, s, EndTurn(), rng)
    assert s.player.hp == 80 - 18
    assert s.player.vulnerable == 0


def test_multi_hit_applies_block_per_hit(data, make_state, rng):
    s = make_state(enemy="mawler")  # Claw 4x2
    s = step(data, s, PlayCard(idx(s, "defend")), rng)  # block 5
    s = step(data, s, EndTurn(), rng)
    assert s.player.hp == 80 - 3  # hit 1: 4 absorbed, 1 block left; hit 2: 1 absorbed, 3 through


def test_killed_enemy_does_not_act(data, make_state, rng):
    s = make_state(enemy="nibbit", enemy_hp=6)
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.won and s.done


def test_shrink_is_removed_when_beetle_dies(data, make_state, rng):
    s = make_state(enemy="shrinker_beetle", enemy_hp=40, hand=("strike",) * 5)
    s = step(data, s, EndTurn(), rng)  # Shrinker
    assert s.player.shrink
    s = replace(s, enemies=(replace(s.enemies[0], hp=4),))
    s = step(data, s, PlayCard(0, 0), rng)
    assert s.won and not s.player.shrink


def test_same_seed_same_fight(data):
    a = new_combat(data, "mawler", 80, 80, np.random.default_rng(7))
    b = new_combat(data, "mawler", 80, 80, np.random.default_rng(7))
    assert a == b
