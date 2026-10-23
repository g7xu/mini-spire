from itertools import pairwise

import numpy as np

from minispire.engine.combat import step
from minispire.engine.enemies import initial_intent, next_intent
from minispire.engine.state import EndTurn


def intents_over(data, enemy, turns, rng):
    spec = data.enemies[enemy]
    history: tuple[str, ...] = ()
    seq = [initial_intent(spec)]
    for _ in range(turns - 1):
        history = history + (seq[-1],)
        seq.append(next_intent(spec, history, rng))
    return seq


def test_nibbit_cycles(data, rng):
    assert intents_over(data, "nibbit", 7, rng) == [
        "butt",
        "hesitant_slice",
        "hiss",
        "butt",
        "hesitant_slice",
        "hiss",
        "butt",
    ]


def test_beetle_opens_with_shrinker_then_alternates(data, rng):
    assert intents_over(data, "shrinker_beetle", 6, rng) == [
        "shrinker",
        "chomp",
        "stomp",
        "chomp",
        "stomp",
        "chomp",
    ]


def test_wurm_cycle_and_strength_carries(data, make_state, rng):
    assert intents_over(data, "fuzzy_wurm_crawler", 7, rng) == [
        "acid_goop",
        "inhale",
        "acid_goop",
        "acid_goop",
        "inhale",
        "acid_goop",
        "acid_goop",
    ]
    s = make_state(
        enemy="fuzzy_wurm_crawler", hand=("strike",) * 5, draw=("defend",) * 4 + ("bash",)
    )
    s = step(data, s, EndTurn(), rng)  # Acid Goop 4
    s = step(data, s, EndTurn(), rng)  # Inhale +7
    s = step(data, s, EndTurn(), rng)  # Acid Goop 11
    assert s.enemies[0].strength == 7
    assert s.player.hp == 80 - 4 - 11


def test_mawler_opens_with_claw_never_repeats_and_roars_at_most_once(data):
    for seed in range(200):
        seq = intents_over(data, "mawler", 30, np.random.default_rng(seed))
        assert seq[0] == "claw"
        assert all(a != b for a, b in pairwise(seq))
        assert seq.count("roar") <= 1


def test_mawler_uses_every_move_across_seeds(data):
    seen = set()
    for seed in range(50):
        seen.update(intents_over(data, "mawler", 10, np.random.default_rng(seed)))
    assert seen == {"claw", "rip_and_tear", "roar"}
