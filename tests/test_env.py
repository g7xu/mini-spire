from dataclasses import replace

import numpy as np
import pytest

from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs
from minispire.engine.run import new_run, run_step
from minispire.engine.state import EndTurn
from minispire.env import Encoder, MiniSpireEnv, RewardConfig, potential, public_run, utility


def test_action_mapping_groups_copies_and_preserves_all_legal_choices(data):
    env = MiniSpireEnv(data)
    for seed in range(5):
        obs, info = env.reset(seed)
        assert obs.shape == (env.encoder.n_observations,)
        for _ in range(30):
            run = env.run
            actions = env.encoder.actions(run)
            expected = {env.encoder.action_id(run, a) for a in legal_actions(data, run.combat)}
            assert set(actions) == expected == set(np.flatnonzero(info["action_mask"]))
            assert all(a in legal_actions(data, run.combat) for a in actions.values())
            obs, _, done, truncated, info = env.step(next(iter(actions)))
            assert np.isfinite(obs).all()
            if done or truncated:
                break


def test_no_future_setup_leaks_into_observation(data):
    run = new_run(data, Rngs.from_seed(7))
    enc = Encoder(data)
    poisoned = replace(
        run, encounters=(run.encounters[0], "secret", "secret"), lineups=((), (), ())
    )
    np.testing.assert_array_equal(enc.observe(run), enc.observe(poisoned))
    assert enc.actions(run) == enc.actions(poisoned)


def test_public_run_removes_private_setup_without_changing_observation(data):
    run = new_run(data, Rngs.from_seed(7))
    visible = public_run(run)
    assert visible.encounters == (run.encounters[0], "", "")
    assert visible.lineups == ((), (), ()) and visible.combat is run.combat
    assert any(run.lineups)
    np.testing.assert_array_equal(Encoder(data).observe(run), Encoder(data).observe(visible))


def test_evaluation_passes_only_sanitized_states(data):
    from minispire.agents import GreedyAgent
    from minispire.evaluate import play_run

    class InspectAgent(GreedyAgent):
        def act_run(self, data, run, legal, rng):
            assert not any(run.lineups)
            assert not any(run.encounters[run.fight_index + 1 :])
            return super().act_run(data, run, legal, rng)

    assert play_run(data, InspectAgent(), 90000) == play_run(data, GreedyAgent(), 90000)


def test_evaluation_time_limit_does_not_become_a_loss(data):
    from minispire.agents import GreedyAgent
    from minispire.evaluate import play_run

    with pytest.raises(RuntimeError, match="no loss was recorded"):
        play_run(data, GreedyAgent(), 90000, max_steps=1)


def test_history_summary_preserves_current_pattern_transitions(data, make_state, make_enemy):
    from minispire.agents.search import unique_actions
    from minispire.engine.combat import step

    run = new_run(data, Rngs.from_seed(0))
    enemy = make_enemy("mawler", hp=40, opener="claw")
    # Synthetic histories test the transition dependency, not reachability of these histories.
    a = replace(run, combat=make_state(enemies=[replace(enemy, history=("roar", "claw"))]))
    b = replace(
        a, combat=replace(a.combat, enemies=(replace(enemy, history=("claw", "roar", "claw")),))
    )
    enc = Encoder(data)
    np.testing.assert_array_equal(enc.observe(a), enc.observe(b))
    for action in unique_actions(data, a.combat):
        for seed in range(10):
            aa = replace(a, combat=step(data, a.combat, action, Rngs.from_seed(seed)))
            bb = replace(b, combat=step(data, b.combat, action, Rngs.from_seed(seed)))
            np.testing.assert_array_equal(enc.observe(aa), enc.observe(bb))
            np.testing.assert_array_equal(enc.mask(aa), enc.mask(bb))


@pytest.mark.parametrize("divisor", [3, 10, 20, 80, 100])
def test_normalization_distinguishes_bounded_integer_features(divisor):
    values = (np.arange(100001, dtype=np.float64) / divisor).astype(np.float32)
    assert np.all(values[1:] > values[:-1])


def test_pattern_memory_and_fight_progress_are_observable(data, make_state, make_enemy):
    run = new_run(data, Rngs.from_seed(0))
    e = make_enemy("mawler", opener="claw")
    run = replace(run, combat=make_state(enemies=[e]))
    with_roar = replace(run, combat=replace(run.combat, enemies=(replace(e, history=("roar",)),)))
    enc = Encoder(data)
    assert not np.array_equal(enc.observe(run), enc.observe(with_roar))
    assert not np.array_equal(enc.observe(run), enc.observe(replace(run, fight_index=1)))


@pytest.mark.parametrize("gamma", [1.0, 0.97])
def test_shaping_telescopes_to_same_terminal_objective(data, gamma):
    rngs, cfg = Rngs.from_seed(1), RewardConfig(gamma=gamma)
    run = new_run(data, rngs)
    initial = potential(data, run)
    value, discount = 0.0, 1.0
    while not run.done:
        after = run_step(data, run, EndTurn(), rngs)
        value += discount * cfg.reward(data, run, after)
        last_discount = discount
        discount *= gamma
        run = after
    assert value == pytest.approx(last_discount * utility(run) - cfg.shaping * initial)


def test_time_limit_is_distinct_from_death_and_illegal_actions_fail(data):
    env = MiniSpireEnv(data, max_steps=1)
    _, info = env.reset(0)
    invalid = int(np.flatnonzero(~info["action_mask"])[0])
    with pytest.raises(ValueError, match="illegal"):
        env.step(invalid)
    _, _, terminated, truncated, _ = env.step(env.encoder.n_actions - 1)
    assert not terminated and truncated and not env.run.done
    with pytest.raises(ValueError, match="reset"):
        env.step(env.encoder.n_actions - 1)
