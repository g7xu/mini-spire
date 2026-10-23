from dataclasses import replace

import numpy as np

from minispire.agents import GreedyAgent, RandomAgent
from minispire.engine.run import new_run, run_step
from minispire.engine.state import PlayCard
from minispire.evaluate import play_run, summarize


def test_run_picks_two_distinct_weak_then_one_normal(data):
    normals = set()
    for seed in range(300):
        run = new_run(data, np.random.default_rng(seed))
        a, b, c = run.encounters
        assert a != b
        assert {a, b} <= set(data.pools["weak"])
        assert c in data.pools["normal"]
        normals.add(c)
    assert normals == set(data.pools["normal"])


def test_hp_carries_and_heals_capped(data, rng):
    run = new_run(data, rng)
    # Force a win of fight 1 at 78 HP: heal 6 is capped at 80, not 84.
    combat = run.combat
    combat = replace(
        combat,
        player=replace(combat.player, hp=78, hand=("strike",), energy=3),
        enemies=tuple(
            replace(e, hp=1 if i == 0 else 0, block=0, slippery=0)
            for i, e in enumerate(combat.enemies)
        ),
    )
    run = replace(run, combat=combat)
    run = run_step(data, run, PlayCard(0, 0), rng)
    assert run.fight_index == 1
    assert run.combat.player.hp == 80
    assert run.results[0].hp_lost == 2
    assert run.hp_at_fight_start == 80


def test_loss_ends_run(data, rng):
    run = new_run(data, rng)
    combat = replace(run.combat, player=replace(run.combat.player, hp=1, hand=(), energy=0))
    run = replace(run, combat=combat)
    from minispire.engine.state import EndTurn

    run = run_step(data, run, EndTurn(), rng)
    assert run.done and not run.won
    assert len(run.results) == 1


def test_same_seed_reproduces_identical_run(data):
    rows = [summarize(play_run(data, GreedyAgent(), 123), 123, "greedy", 3) for _ in range(2)]
    assert rows[0] == rows[1]
    rows = [summarize(play_run(data, RandomAgent(), 123), 123, "random", 3) for _ in range(2)]
    assert rows[0] == rows[1]


def test_runs_terminate(data):
    for seed in range(20):
        run = play_run(data, RandomAgent(), seed)
        assert run.done
