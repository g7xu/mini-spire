# ruff: noqa: E402
import json

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from minispire.agents import DQNAgent, ReinforceAgent
from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs
from minispire.engine.run import new_run
from minispire.learning import TrainConfig, discounted_returns, dqn_targets, network, train


@pytest.mark.parametrize("agent_type", [DQNAgent, ReinforceAgent])
def test_bundled_numpy_inference_matches_pytorch(data, monkeypatch, agent_type):
    monkeypatch.delenv(f"MINISPIRE_{agent_type.name.upper()}_CHECKPOINT", raising=False)
    agent = agent_type()
    meta = agent.metadata
    reference = network(meta["inputs"], meta["outputs"], meta["hidden"])
    with np.load(agent_type.checkpoint_path(), allow_pickle=False) as saved:
        reference.load_state_dict(
            {key: torch.from_numpy(saved[key]) for key in saved.files if key != "metadata"}
        )
    for seed in range(5):
        run = new_run(data, Rngs.from_seed(seed))
        actual = agent.scores(data, run)
        with torch.no_grad():
            expected = reference(torch.from_numpy(agent.encoder.observe(run))).numpy()
        np.testing.assert_allclose(actual, expected, rtol=1e-5, atol=1e-6)


def test_bootstrap_excludes_illegal_actions_and_terminal_empty_mask():
    q = torch.tensor([[999.0, 2.0], [999.0, 999.0]])
    masks = torch.tensor([[False, True], [False, False]])
    target = dqn_targets(torch.tensor([1.0, 3.0]), torch.tensor([False, True]), masks, q, 0.5)
    torch.testing.assert_close(target, torch.tensor([2.0, 3.0]))
    assert discounted_returns([1, 2, 3], 0.5) == [2.75, 3.5, 3.0]


@pytest.mark.parametrize("algorithm,agent_type", [("dqn", DQNAgent), ("reinforce", ReinforceAgent)])
def test_training_checkpoint_and_masked_inference(
    data, tmp_path, monkeypatch, algorithm, agent_type
):
    cfg = TrainConfig(
        algorithm=algorithm,
        episodes=3,
        seed=42,
        hidden=16,
        batch_size=4,
        warmup=4,
        replay_capacity=32,
        target_update=2,
        train_every=1,
        validation_every=2,
        validation_n=2,
    )
    path, log = tmp_path / "policy.pt", tmp_path / "train.csv"
    rows = train(data, cfg, path, log)
    assert rows[-1]["updates"] > 0
    assert all(0 <= r["game_seed"] < 90000 for r in rows)
    assert all(not r["truncated"] for r in rows)
    assert path.exists() and log.exists()
    assert path.with_suffix(".best.pt").exists()
    assert len(path.with_suffix(".validation.jsonl").read_text().splitlines()) == 2
    agent = agent_type(path)
    run = new_run(data, Rngs.from_seed(90000))
    legal = legal_actions(data, run.combat)
    action = agent.act_run(data, run, legal, np.random.default_rng(0))
    assert action in legal
    values = agent.action_values_run(data, run, legal)
    assert len(values) == len(legal) and np.isfinite(values).all()
    restored = agent_type(path)
    assert restored.metadata["progress"]["episodes_completed"] == 3
    assert action == restored.act_run(data, run, legal, np.random.default_rng(0))

    # The board reconstructs a policy's RNG stream at every request. Following its suggestions
    # must agree with the command-line replay, including stochastic REINFORCE.
    from minispire.agents import available_agents
    from minispire.board.server import live_records, replay_records

    monkeypatch.setenv(f"MINISPIRE_{algorithm.upper()}_CHECKPOINT", str(path))
    assert algorithm in available_agents()
    taken, records = live_records(data, algorithm, 90000, [], auto="turn")
    replay = replay_records(data, algorithm, 90000)
    assert taken == [r["chosen"] for r in replay[: len(taken)]]
    assert json.loads(json.dumps(records[-1]["state"])) == replay[len(taken)]["state"]


def test_training_rejects_held_out_seed():
    with pytest.raises(ValueError, match="training seed"):
        TrainConfig(seed=100000).validate()
