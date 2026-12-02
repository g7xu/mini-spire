import builtins
import json

import numpy as np
import pytest

from minispire.agents import AGENTS, available_agents, make_agent
from minispire.board.server import live_records, replay_records


@pytest.mark.parametrize("algorithm", ["dqn", "reinforce"])
def test_bundled_policy_replay_and_live_play_without_torch(data, monkeypatch, algorithm):
    monkeypatch.delenv(f"MINISPIRE_{algorithm.upper()}_CHECKPOINT", raising=False)
    original_import = builtins.__import__

    def without_torch(name, *args, **kwargs):
        if name == "torch" or name.startswith("torch."):
            raise AssertionError("bundled inference must not import torch")
        return original_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", without_torch)
    assert algorithm in available_agents()
    replay = replay_records(data, algorithm, 100000)
    assert replay[-1]["done"]
    assert all(np.isfinite(r["values"]).all() for r in replay if r["values"])
    taken, live = live_records(data, algorithm, 100000, [], auto="turn")
    assert taken == [r["chosen"] for r in replay[: len(taken)]]
    assert json.loads(json.dumps(live[-1]["state"])) == replay[len(taken)]["state"]


@pytest.mark.parametrize("algorithm", ["dqn", "reinforce"])
def test_checkpoint_override_and_explicit_path(monkeypatch, tmp_path, algorithm):
    bundled = AGENTS[algorithm].checkpoint_path()
    monkeypatch.setenv(f"MINISPIRE_{algorithm.upper()}_CHECKPOINT", str(tmp_path / "missing.npz"))
    assert algorithm not in available_agents()
    with pytest.raises(FileNotFoundError):
        make_agent(algorithm)
    assert make_agent(algorithm, checkpoint=bundled).metadata["algorithm"] == algorithm


def test_bundled_checkpoint_rejects_the_wrong_algorithm(monkeypatch):
    monkeypatch.delenv("MINISPIRE_REINFORCE_CHECKPOINT", raising=False)
    with pytest.raises(ValueError, match="wrong algorithm"):
        make_agent("dqn", checkpoint=AGENTS["reinforce"].checkpoint_path())
