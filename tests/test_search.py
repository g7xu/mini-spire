from dataclasses import replace

import numpy as np
import pytest

from minispire.agents import ForwardSearchAgent, TurnDFSAgent, make_agent
from minispire.agents.search import (
    card_outcomes,
    combat_value,
)
from minispire.engine.combat import legal_actions, step
from minispire.engine.rng import Rngs
from minispire.engine.run import new_run, run_step
from minispire.engine.state import EndTurn, PlayCard
from minispire.evaluate import evaluate


def brute_turn(data, state):
    """Independent path enumeration, including duplicate card copies, without a cache.

    Used only on hands without card draws, so every card transition is deterministic.
    """
    if state.done:
        return combat_value(data, state)
    return max(
        combat_value(data, state)
        if isinstance(action, EndTurn)
        else brute_turn(data, step(data, state, action, Rngs.from_seed(0)))
        for action in legal_actions(data, state)
    )


def test_dfs_matches_independent_exhaustive_paths_and_cache(data, make_state):
    state = make_state(hand=("bash", "strike", "strike", "defend"), enemy_hp=40)
    legal = legal_actions(data, state)
    expected = [
        combat_value(data, state)
        if isinstance(a, EndTurn)
        else brute_turn(data, step(data, state, a, Rngs.from_seed(0)))
        for a in legal
    ]
    cached, plain = TurnDFSAgent(), TurnDFSAgent(cache=False)
    assert cached.act(data, state, legal, np.random.default_rng(0)) == plain.act(
        data, state, legal, np.random.default_rng(999)
    )
    assert cached.action_values(data, state, legal) == pytest.approx(expected)
    assert plain.action_values(data, state, legal) == pytest.approx(expected)
    assert cached.cache_hits > 0
    assert cached.model_steps < plain.model_steps


@pytest.mark.parametrize("factory", [TurnDFSAgent, ForwardSearchAgent])
def test_search_prefers_kill_to_block(data, make_state, factory):
    state = make_state(
        hand=("strike", "defend"), energy=1, hp=5, enemy="assassin_raider", enemy_hp=6
    )
    legal = legal_actions(data, state)
    agent = factory()
    action = agent.act(data, state, legal, np.random.default_rng(0))
    assert state.player.hand[action.hand_index] == "strike"


def test_dfs_finds_bash_before_strike_lethal(data, make_state):
    state = make_state(hand=("bash", "strike"), energy=3, enemy_hp=17)
    agent = TurnDFSAgent()
    action = agent.act(data, state, legal_actions(data, state), np.random.default_rng(0))
    assert state.player.hand[action.hand_index] == "bash"


@pytest.mark.parametrize("reshuffle", [False, True])
def test_draw_probabilities_and_duplicate_cards(data, make_state, reshuffle):
    pile = ("strike", "strike", "defend")
    state = make_state(
        hand=("slimed",), draw=() if reshuffle else pile, discard=pile if reshuffle else ()
    )
    outcomes = card_outcomes(data, state, PlayCard(0))
    probabilities = {s.player.hand: p for p, s in outcomes}
    assert probabilities == pytest.approx({("strike",): 2 / 3, ("defend",): 1 / 3})
    assert sum(probabilities.values()) == pytest.approx(1)
    assert all(s.player.exhaust == ("slimed",) for _, s in outcomes)
    assert state.player.hand == ("slimed",)  # engine state was never mutated


def test_draw_can_be_followed_by_outcome_specific_decisions(data, make_state):
    state = make_state(
        hand=("slimed",),
        energy=2,
        hp=20,
        enemy="assassin_raider",
        enemy_hp=6,
        draw=("strike", "defend", "defend"),
    )
    agent = TurnDFSAgent()
    legal = legal_actions(data, state)
    assert agent.act(data, state, legal, np.random.default_rng(0)) == PlayCard(0)
    # Strike wins (1020); Defend leaves HP projection 15 and enemy HP 6 (11.4).
    # A max over random draws would incorrectly report 1020 instead of their mean.
    assert agent.action_values(data, state, legal)[0] == pytest.approx((1020 + 2 * 11.4) / 3)


@pytest.mark.parametrize("depth", [1, 2, 3, 4])
def test_forward_matches_deterministic_depth_limited_oracle(data, make_state, depth):
    # Only Strikes can ever be drawn, and Assassin's move is deterministic.
    state = make_state(hand=("strike",), energy=1, enemy="assassin_raider", enemy_hp=30)

    def value(current, remaining):
        if remaining == 0 or current.done:
            return combat_value(data, current)
        return max(
            value(step(data, current, a, Rngs.from_seed(0)), remaining - 1)
            for a in legal_actions(data, current)
        )

    legal = legal_actions(data, state)
    expected = [value(step(data, state, a, Rngs.from_seed(0)), depth - 1) for a in legal]
    agent = ForwardSearchAgent(depth=depth, chance_samples=2)
    agent.act(data, state, legal, np.random.default_rng(0))
    assert agent.action_values(data, state, legal) == pytest.approx(expected)


def test_forward_cache_changes_work_not_samples_or_values(data):
    state = new_run(data, Rngs.from_seed(3)).combat
    legal = legal_actions(data, state)
    cached = ForwardSearchAgent(depth=4, chance_samples=2)
    plain = ForwardSearchAgent(depth=4, chance_samples=2, cache=False)
    assert cached.act(data, state, legal, np.random.default_rng(9)) == plain.act(
        data, state, legal, np.random.default_rng(9)
    )
    assert cached.action_values(data, state, legal) == pytest.approx(
        plain.action_values(data, state, legal)
    )
    assert cached.model_steps < plain.model_steps


@pytest.mark.parametrize("factory", [TurnDFSAgent, ForwardSearchAgent])
def test_search_ignores_private_future_and_records_duplicate_values(data, factory):
    run = new_run(data, Rngs.from_seed(0))
    poisoned = replace(run, encounters=("invalid",), lineups=(), results=())
    legal = legal_actions(data, run.combat)
    a, b = factory(), factory()
    assert a.act_run(data, run, legal, np.random.default_rng(0)) == b.act_run(
        data, poisoned, legal, np.random.default_rng(0)
    )
    assert a.action_values_run(data, run, legal) == b.action_values_run(data, poisoned, legal)
    pairs = [
        (i, j)
        for i, x in enumerate(legal)
        for j, y in enumerate(legal)
        if isinstance(x, PlayCard)
        and isinstance(y, PlayCard)
        and run.combat.player.hand[x.hand_index] == run.combat.player.hand[y.hand_index]
        and x.target == y.target
    ]
    values = a.action_values_run(data, run, legal)
    assert all(values[i] == values[j] for i, j in pairs)


@pytest.mark.parametrize("factory", [TurnDFSAgent, ForwardSearchAgent])
def test_single_action_skips_search(data, make_state, factory):
    state = make_state(hand=(), energy=0)
    agent = factory()
    assert agent.act(data, state, [EndTurn()], np.random.default_rng(0)) == EndTurn()
    assert agent.model_steps == 0 and agent.decisions == 1


def test_registry_and_per_run_search_counters(data):
    agent = make_agent("turn_dfs", search_cache=False)
    assert not agent.cache
    assert make_agent("forward_search", search_depth=2, chance_samples=1).depth == 2
    rows = evaluate(data, TurnDFSAgent(), [90000, 90000])
    assert rows[0]["model_steps"] > 0
    assert rows[0]["model_steps"] == rows[1]["model_steps"]
    assert rows[0]["decisions"] == rows[1]["decisions"]


@pytest.mark.parametrize("name", ["turn_dfs", "forward_search"])
def test_board_reconstruction_matches_agent_stream(data, name):
    from minispire.board.server import board_agent, live_records
    from minispire.engine.rng import agent_rng

    rngs, stream = Rngs.from_seed(90000), agent_rng(90000)
    run = new_run(data, rngs)
    agent = board_agent(name)
    actions = []
    for _ in range(3):
        legal = legal_actions(data, run.combat)
        chosen = legal.index(agent.act_run(data, run, legal, stream))
        _, records = live_records(data, name, 90000, actions)
        assert records[-1]["suggestion"] == chosen
        assert records[-1]["values"] == agent.action_values_run(data, run, legal)
        actions.append(chosen)
        run = run_step(data, run, legal[chosen], rngs)


def test_invalid_search_configuration():
    with pytest.raises(ValueError):
        ForwardSearchAgent(depth=0)
    with pytest.raises(ValueError):
        ForwardSearchAgent(chance_samples=0)
