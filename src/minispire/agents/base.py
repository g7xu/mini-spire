from __future__ import annotations

import numpy as np

from minispire.data import GameData
from minispire.engine.state import Action, CombatState, RunState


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

    def act_run(
        self, data: GameData, run: RunState, legal: list[Action], rng: np.random.Generator
    ) -> Action:
        """Choose an action from the observable run state."""
        return self.act(data, run.combat, legal, rng)

    def action_values_run(
        self, data: GameData, run: RunState, legal: list[Action]
    ) -> list[float] | None:
        return self.action_values(data, run.combat, legal)
