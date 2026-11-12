"""Checkpoint-backed DQN and REINFORCE policies."""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np

from minispire.agents.base import Agent
from minispire.env import Encoder


class NeuralAgent(Agent):
    def __init__(self, checkpoint=None):
        path = checkpoint or os.environ.get(f"MINISPIRE_{self.name.upper()}_CHECKPOINT")
        if not path:
            raise ValueError(
                f"{self.name} needs --checkpoint or MINISPIRE_{self.name.upper()}_CHECKPOINT"
            )
        from minispire.learning import load_checkpoint

        self.model, self.metadata = load_checkpoint(Path(path), self.name)
        self.encoder = None

    def scores(self, data, run):
        import torch

        if self.encoder is None:
            self.encoder = Encoder(data)
            if self.metadata["schema"] != self.encoder.schema:
                raise ValueError("checkpoint observation/action schema differs from game data")
        with torch.no_grad():
            return self.model(torch.from_numpy(self.encoder.observe(run))).numpy()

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
