from dataclasses import replace

import numpy as np
import pytest

from minispire.agents import MCTSAgent
from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs
from minispire.engine.run import new_run
from minispire.engine.state import EndTurn, PlayCard
from minispire.metrics import paired_comparison, summarize_rows, wilson
from minispire.planning import sample_future


def test_simulations_resample_future_without_reading_stored_setup(data):
    run = new_run(data, Rngs.from_seed(0))
    poisoned = replace(
        run, encounters=(run.encounters[0], "hidden", "hidden"), lineups=((), (), ())
    )
    a, _ = sample_future(data, run, np.random.default_rng(12))
    b, _ = sample_future(data, poisoned, np.random.default_rng(12))
    assert a == b
    assert a.combat == run.combat
    assert a.encounters[0] != a.encounters[1]
    assert len(a.lineups[-1]) >= 1


def test_mcts_prefers_lethal_over_block_and_is_reproducible(data, make_state, make_enemy):
    run = new_run(data, Rngs.from_seed(0))
    combat = make_state(
        hand=("strike", "defend"), energy=1, hp=5, enemies=[make_enemy("assassin_raider", hp=6)]
    )
    # Test the last fight so a lethal is an actual run clear.
    run = replace(run, combat=combat, fight_index=2, hp_at_fight_start=5)
    legal = legal_actions(data, combat)
    agent = MCTSAgent(simulations=32, horizon=20)
    action = agent.act_run(data, run, legal, np.random.default_rng(5))
    assert isinstance(action, PlayCard) and combat.player.hand[action.hand_index] == "strike"
    assert action == MCTSAgent(32, 20).act_run(data, run, legal, np.random.default_rng(5))
    assert len(agent.action_values_run(data, run, legal)) == len(legal)
    assert agent.decisions == 1 and agent.search_simulations == 32
    assert 0 < agent.model_steps <= 32 * 20


def test_paired_metrics():
    a = [{"seed": 0, "cleared": 1, "final_hp": 20}, {"seed": 1, "cleared": 0, "final_hp": 0}]
    b = [{"seed": 1, "cleared": 1, "final_hp": 10}, {"seed": 0, "cleared": 0, "final_hp": 0}]
    paired = paired_comparison(a, b)
    assert paired["a_only_cleared"] == paired["b_only_cleared"] == 1
    assert paired["final_hp_difference"]["mean"] == 5
    assert summarize_rows(a)["clear_rate"] == 0.5
    with pytest.raises(ValueError, match="same unique"):
        paired_comparison(a, b[:1])


def test_mcts_never_uses_real_future(data):
    run = new_run(data, Rngs.from_seed(0))
    poisoned = replace(
        run, encounters=(run.encounters[0], "hidden", "hidden"), lineups=((), (), ())
    )
    legal = legal_actions(data, run.combat)
    a, b = MCTSAgent(4, 8), MCTSAgent(4, 8)
    assert a.act_run(data, run, legal, np.random.default_rng(9)) == b.act_run(
        data, poisoned, legal, np.random.default_rng(9)
    )
    assert a.action_values_run(data, run, legal) == b.action_values_run(data, poisoned, legal)


def test_single_endturn_is_legal(data):
    run = new_run(data, Rngs.from_seed(0))
    run = replace(run, combat=replace(run.combat, player=replace(run.combat.player, energy=0)))
    agent = MCTSAgent(2, 4)
    assert agent.act_run(data, run, [EndTurn()], np.random.default_rng(0)) == EndTurn()
    assert agent.decisions == 1 and agent.model_steps == 0 and agent.search_simulations == 0


def test_proportion_intervals_stay_in_probability_range():
    for wins in (0, 10):
        low, high = wilson(wins, 10)
        assert 0 <= low <= wins / 10 <= high <= 1
