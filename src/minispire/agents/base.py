from __future__ import annotations

import numpy as np

from minispire.data import GameData
from minispire.engine.state import Action, CombatState


class Agent:
    name = "base"

    def act(
        self, data: GameData, s: CombatState, legal: list[Action], rng: np.random.Generator
    ) -> Action:
        raise NotImplementedError

    def action_values(
        self, data: GameData, s: CombatState, legal: list[Action]
    ) -> list[float] | None:
        """One score per legal action, for logs and the board. None when the agent has none."""
        return None
