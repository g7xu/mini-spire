"""Checkpoint-backed DQN and REINFORCE policies."""

from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np

from minispire.agents.base import Agent
from minispire.env import Encoder


class NeuralAgent(Agent):
    @classmethod
    def checkpoint_path(cls, checkpoint=None):
        return Path(
            checkpoint
            or os.environ.get(f"MINISPIRE_{cls.name.upper()}_CHECKPOINT")
            or Path(__file__).with_name("models") / f"{cls.name}.npz"
        )

    def __init__(self, checkpoint=None):
        path = self.checkpoint_path(checkpoint)
        self.model = None
        if path.suffix == ".npz":
            with np.load(path, allow_pickle=False) as saved:
                self.metadata = json.loads(str(saved["metadata"]))
                self.weights = [(saved[f"{i}.weight"], saved[f"{i}.bias"]) for i in (0, 2, 4)]
            if self.metadata.get("format") != 1 or self.metadata.get("algorithm") != self.name:
                raise ValueError("unsupported checkpoint format or wrong algorithm")
        else:
            from minispire.learning import load_checkpoint

            self.model, self.metadata = load_checkpoint(path, self.name)
        self.encoder = None

    def scores(self, data, run):
        if self.encoder is None:
            self.encoder = Encoder(data)
            if self.metadata["schema"] != self.encoder.schema:
                raise ValueError("checkpoint observation/action schema differs from game data")
        x = self.encoder.observe(run)
        if self.model is None:
            for i, (weight, bias) in enumerate(self.weights):
                x = weight @ x + bias
                if i < len(self.weights) - 1:
                    x = np.maximum(x, 0)
            return x
        import torch

        with torch.no_grad():
            return self.model(torch.from_numpy(x)).numpy()

    def act_run(self, data, run, legal, rng):
        scores = self.scores(data, run)
        actions = self.encoder.actions(run)
        ids = list(actions)
        if self.name == "reinforce":
            logits = scores[ids]
            probs = np.exp(logits - logits.max())
            aid = int(rng.choice(ids, p=probs / probs.sum()))
        else:
            aid = max(ids, key=lambda i: scores[i])
        return actions[aid]

    def action_values_run(self, data, run, legal):
        scores = self.scores(data, run)
        return [float(scores[self.encoder.action_id(run, a)]) for a in legal]


class DQNAgent(NeuralAgent):
    name = "dqn"


class ReinforceAgent(NeuralAgent):
    name = "reinforce"
