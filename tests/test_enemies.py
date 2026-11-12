from collections import Counter
from itertools import pairwise

import numpy as np
import pytest

from minispire.engine.combat import step
from minispire.engine.enemies import initial_intent, next_intent
from minispire.engine.state import EndTurn


def intents_over(data, enemy, turns, rng, opener=None):
    spec = data.enemies[enemy]
    seq = [initial_intent(spec, rng, opener)]
    for _ in range(turns - 1):
        seq.append(next_intent(spec, tuple(seq), rng))
    return seq


def names(data, enemy, seq):
    return [data.enemies[enemy].moves[m].name for m in seq]


DETERMINISTIC = {
    "nibbit": ["Butt", "Hesitant Slice", "Hiss", "Butt", "Hesitant Slice", "Hiss", "Butt"],
    "shrinker_beetle": ["Shrinker", "Chomp", "Stomp", "Chomp", "Stomp", "Chomp"],
    "fuzzy_wurm_crawler": ["Acid Goop", "Inhale", "Acid Goop", "Acid Goop", "Inhale", "Acid Goop"],
    "leaf_slime_m": ["Sticky Shot", "Clump Shot", "Sticky Shot", "Clump Shot"],
    "twig_slime_s": ["Tackle"] * 4,
    "axe_raider": ["Swing", "Swing", "Big Swing", "Swing", "Swing", "Big Swing"],
    "assassin_raider": ["Killshot"] * 4,
    "brute_raider": ["Beat", "Roar", "Beat", "Roar"],
    "crossbow_raider": ["Reload", "Fire!", "Reload", "Fire!"],
    "tracker_raider": ["Track"] + ["Unleash the Hounds"] * 5,
    "snapping_jaxfruit": ["Energy Orb"] * 4,
    "eye_with_teeth": ["Distract"] * 4,
    "cubex_construct": [
        "Charge Up", "Repeater Blast", "Repeater Blast", "Expel Blast", "Repeater Blast",
        "Repeater Blast", "Expel Blast",
    ],
    "vine_shambler": ["Swipe", "Grasping Vines", "Chomp", "Swipe", "Grasping Vines", "Chomp"],
}  # fmt: skip


@pytest.mark.parametrize("enemy", sorted(DETERMINISTIC))
def test_deterministic_patterns(data, rng, enemy):
    want = DETERMINISTIC[enemy]
    assert names(data, enemy, intents_over(data, enemy, len(want), rng.ai(0, 0))) == want


def test_pair_nibbit_openers(data, rng):
    front = names(data, "nibbit", intents_over(data, "nibbit", 3, rng.ai(0, 0), "hesitant_slice"))
    back = names(data, "nibbit", intents_over(data, "nibbit", 3, rng.ai(0, 1), "hiss"))
    assert front == ["Hesitant Slice", "Hiss", "Butt"]
    assert back == ["Hiss", "Butt", "Hesitant Slice"]
    assert all(not (a == b == "Butt") for a, b in zip(front, back, strict=True))


def sequences(data, enemy, turns=30, seeds=1000, opener=None):
    return [
        intents_over(data, enemy, turns, np.random.default_rng(s), opener) for s in range(seeds)
    ]


def test_wurm_strength_carries(data, make_state, rng):
    s = make_state(
        enemy="fuzzy_wurm_crawler", hand=("strike",) * 5, draw=("defend",) * 4 + ("bash",)
    )
    s = step(data, s, EndTurn(), rng)  # Acid Goop 4
    s = step(data, s, EndTurn(), rng)  # Inhale +7
    s = step(data, s, EndTurn(), rng)  # Acid Goop 11
    assert s.enemies[0].strength == 7
    assert s.player.hp == 80 - 4 - 11


def test_mawler_opens_with_claw_never_repeats_and_roars_at_most_once(data):
    seqs = sequences(data, "mawler", seeds=200)
    for seq in seqs:
        assert seq[0] == "claw"
        assert all(a != b for a, b in pairwise(seq))
        assert seq.count("roar") <= 1
    assert set().union(*seqs) == {"claw", "rip_and_tear", "roar"}


def test_leaf_slime_s_opens_either_way_then_alternates(data):
    seqs = sequences(data, "leaf_slime_s", turns=8)
    firsts = Counter(seq[0] for seq in seqs)
    assert abs(firsts["tackle"] / 1000 - 0.5) < 0.05
    for seq in seqs:
        assert all(a != b for a, b in pairwise(seq))


def test_twig_slime_m_weights_and_no_double_sticky(data):
    after_chomp = Counter()
    for seq in sequences(data, "twig_slime_m"):
        assert seq[0] == "sticky_shot" and seq[1] == "chomp"
        assert not any(a == b == "sticky_shot" for a, b in pairwise(seq))
        after_chomp.update(b for a, b in pairwise(seq) if a == "chomp")
    assert abs(after_chomp["chomp"] / after_chomp.total() - 2 / 3) < 0.03


def test_inklet_alternates_jab_with_a_random_attack(data):
    for opener in (None, "whirlwind"):
        for seq in sequences(data, "inklet", turns=10, seeds=200, opener=opener):
            assert seq[0] == (opener or "jab")
            for a, b in pairwise(seq):
                assert (a == "jab") != (b == "jab")


def test_flyconid_weights_and_no_repeat(data):
    firsts, later = Counter(), Counter()
    for seq in sequences(data, "flyconid"):
        firsts[seq[0]] += 1
        assert all(a != b for a, b in pairwise(seq))
        later.update(b for a, b in pairwise(seq) if a == "smash")
    assert abs(firsts["frail_spores"] / 1000 - 2 / 3) < 0.04
    assert "weakening_spores" not in firsts
    # after Smash, Smash is forbidden: Spores 3 vs Frail 2 renormalise to 0.6 / 0.4
    assert abs(later["weakening_spores"] / later.total() - 0.6) < 0.03


def test_fogmog_summons_then_thwacks_and_never_headbutts_twice(data):
    after = Counter()
    for seq in sequences(data, "fogmog"):
        assert seq[:2] == ["illusory_spores", "thwack"]
        assert seq.count("illusory_spores") == 1
        for a, b in pairwise(seq):
            assert not (a == b == "headbutt")
            if a == "thwack_random":
                assert b == "headbutt"
            if a == "headbutt":
                assert b == "thwack"
        after.update(b for a, b in pairwise(seq) if a == "thwack")
    assert abs(after["headbutt"] / after.total() - 0.6) < 0.03


def test_strangler_constricts_between_every_attack(data):
    attacks = Counter()
    for seq in sequences(data, "slithering_strangler"):
        assert seq[0::2] == ["constrict"] * len(seq[0::2])
        attacks.update(seq[1::2])
    assert set(attacks) == {"thwack", "lash"}
    assert abs(attacks["thwack"] / attacks.total() - 0.5) < 0.02
