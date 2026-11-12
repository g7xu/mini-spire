from dataclasses import replace

from minispire.agents import GreedyAgent, RandomAgent
from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs, agent_rng
from minispire.engine.run import new_run, run_step
from minispire.engine.state import PlayCard
from minispire.evaluate import play_run, summarize


def test_run_picks_two_distinct_weak_then_one_normal(data):
    normals = set()
    for seed in range(300):
        run = new_run(data, Rngs.from_seed(seed))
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


def fight_starts(data, agent, seed):
    """Play `seed` with `agent` and return each fight's (encounter, [(kind, max_hp)]) as the
    player first sees it, plus the turns each fight took. The player gets 9999 HP at every
    fight start so even a random agent reaches all three; that changes play, not setup."""
    rngs, agent_stream = Rngs.from_seed(seed), agent_rng(seed)
    run = new_run(data, rngs)
    seen, fight = [], -1
    while not run.done:
        if run.fight_index != fight:
            fight = run.fight_index
            run = replace(
                run, combat=replace(run.combat, player=replace(run.combat.player, hp=9999))
            )
            seen.append((run.encounters[fight], [(e.kind, e.max_hp) for e in run.combat.enemies]))
        legal = legal_actions(data, run.combat)
        run = run_step(data, run, agent.act(data, run.combat, legal, agent_stream), rngs)
    return seen, [r.turns for r in run.results]


def test_setup_does_not_depend_on_play(data):
    """Two agents on one seed meet the same encounters, enemy kinds and enemy HP in every
    fight, though they play, draw and take turns differently (STS2 rolls setup up front)."""
    turns_differ = 0
    for seed in range(100_000, 100_020):
        greedy, greedy_turns = fight_starts(data, GreedyAgent(), seed)
        rand, rand_turns = fight_starts(data, RandomAgent(), seed)
        assert len(greedy) == len(rand) == len(data.fights)
        assert greedy == rand
        run = new_run(data, Rngs.from_seed(seed))
        assert [[(r.kind, r.hp) for r in lineup] for lineup in run.lineups] == [
            kinds for _, kinds in greedy
        ]
        turns_differ += greedy_turns != rand_turns
    assert turns_differ > 0  # the two really did play differently


def test_setup_stream_is_used_only_at_run_start(data):
    rngs = Rngs.from_seed(5)
    run = new_run(data, rngs)
    after_setup = rngs.setup.bit_generator.state
    while not run.done:
        run = run_step(data, run, legal_actions(data, run.combat)[-1], rngs)  # always end turn
    assert rngs.setup.bit_generator.state == after_setup


def turn_starts(data, agent, seed):
    """Play `seed` with `agent` on 9999 HP and return, per (fight, turn), what the player sees as
    the turn opens: the hand, the piles it was drawn from, and each enemy's intent and past."""
    rngs, agent_stream = Rngs.from_seed(seed), agent_rng(seed)
    run = new_run(data, rngs)
    seen, fight = {}, -1
    while not run.done:
        if run.fight_index != fight:
            fight = run.fight_index
            run = replace(
                run, combat=replace(run.combat, player=replace(run.combat.player, hp=9999))
            )
        c = run.combat
        if (fight, c.turn) not in seen:
            p = c.player
            seen[fight, c.turn] = {
                "hand": p.hand,
                "piles": (tuple(sorted(p.hand + p.draw)), p.discard),
                "intents": tuple(e.intent for e in c.enemies),
                "enemies": tuple((e.kind, e.history, e.alive) for e in c.enemies),
            }
        legal = legal_actions(data, c)
        run = run_step(data, run, agent.act(data, c, legal, agent_stream), rngs)
    return seen, [r.turns for r in run.results]


def test_two_players_on_one_seed_draw_the_same_cards(data):
    """At the same turn of the same fight, two players whose piles match hold the same hand, and
    enemies with the same past intend the same move, even after fights of different lengths."""
    hands = intents = later_fights = 0
    for seed in range(100_000, 100_020):
        greedy, greedy_turns = turn_starts(data, GreedyAgent(), seed)
        rand, rand_turns = turn_starts(data, RandomAgent(), seed)
        for key in greedy.keys() & rand.keys():
            a, b = greedy[key], rand[key]
            # Turn 1 has not been touched by either player, so it must match outright.
            if key[1] == 1:
                assert a == b, (seed, key)
            # A reshuffle mid-draw mixes the discard in, so only compare untouched draw piles.
            if a["piles"] == b["piles"] and len(a["piles"][0]) > len(a["hand"]):
                assert a["hand"] == b["hand"], (seed, key)
                hands += 1
            if a["enemies"] == b["enemies"]:
                assert a["intents"] == b["intents"], (seed, key)
                intents += 1
        later_fights += greedy_turns[0] != rand_turns[0] and (1, 1) in rand
    assert hands > 100 and intents > 100
    assert later_fights > 0  # fight 2 was reached after first fights of different lengths
