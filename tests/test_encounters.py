from collections import Counter

import numpy as np

from minispire.data import MAX_ENEMIES
from minispire.engine.combat import expand_encounter, new_combat


def expansions(data, encounter, seeds=300):
    return [expand_encounter(data, encounter, np.random.default_rng(s)) for s in range(seeds)]


def test_every_encounter_expands_within_the_enemy_limit(data):
    for enc in data.encounters:
        for members in expansions(data, enc, seeds=50):
            assert 1 <= len(members) <= MAX_ENEMIES


def test_pools_hold_every_overgrowth_encounter(data):
    assert len(data.pools["weak"]) == 4
    assert len(data.pools["normal"]) == 12


def test_ruby_raiders_are_three_distinct_and_all_five_appear(data):
    seen = Counter()
    for members in expansions(data, "ruby_raiders"):
        kinds = [k for k, _ in members]
        assert len(kinds) == 3 == len(set(kinds))
        seen.update(kinds)
    assert len(seen) == 5


def test_group_of_slimes_has_one_medium(data):
    mediums = Counter()
    for members in expansions(data, "group_of_slimes"):
        kinds = [k for k, _ in members]
        assert kinds[0] == "leaf_slime_s" and kinds[2] == "twig_slime_s"
        mediums[kinds[1]] += 1
    assert set(mediums) == {"leaf_slime_m", "twig_slime_m"}


def test_strangler_friend_options(data):
    friends = Counter()
    for members in expansions(data, "strangler_and_friend"):
        kinds = tuple(k for k, _ in members)
        assert kinds[0] == "slithering_strangler"
        friends[kinds[1:]] += 1
    assert set(friends) == {
        ("snapping_jaxfruit",),
        ("leaf_slime_m",),
        ("twig_slime_m",),
        ("leaf_slime_s", "twig_slime_s"),
    }


def test_slot_openers(data, rng):
    s = new_combat(data, "pair_of_nibbits", 80, 80, rng)
    assert [e.intent for e in s.enemies] == ["hesitant_slice", "hiss"]
    s = new_combat(data, "inklets", 80, 80, rng)
    assert [e.intent for e in s.enemies] == ["jab", "whirlwind", "jab"]
    assert all(e.slippery == 1 for e in s.enemies)


def test_powers_are_set_at_spawn(data, rng):
    assert new_combat(data, "cubex_construct", 80, 80, rng).enemies[0].artifact == 1
