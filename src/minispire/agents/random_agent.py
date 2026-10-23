from __future__ import annotations

import numpy as np

from minispire.agents.base import Agent
from minispire.data import GameData
from minispire.engine.state import Action, CombatState


class RandomAgent(Agent):
    name = "random"

    def act(
        self, data: GameData, s: CombatState, legal: list[Action], rng: np.random.Generator
    ) -> Action:
        return legal[int(rng.integers(len(legal)))]
