"""Observation encoding, legal-action masks and shaped rewards."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, replace

import numpy as np

from minispire.data import MAX_ENEMIES, GameData
from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs
from minispire.engine.run import new_run, run_step
from minispire.engine.state import Action, EndTurn, RunState


def public_run(run: RunState) -> RunState:
    """Hide future encounters and lineups while preserving the observed prefix."""
    prefix = run.encounters[: run.fight_index + 1]
    return replace(
        run,
        encounters=prefix + ("",) * (len(run.encounters) - len(prefix)),
        lineups=((),) * len(run.encounters),
    )


def utility(run: RunState, hp_weight: float = 0.1) -> float:
    """Terminal objective: clear first, then prefer HP; death scores zero."""
    return float(run.won) * (1 + hp_weight * run.combat.player.hp / run.combat.player.max_hp)


def potential(data: GameData, run: RunState) -> float:
    if run.done:
        return 0.0
    s = run.combat
    foes = [e for e in s.enemies if not e.minion]
    total = sum(e.max_hp for e in foes)
    progress = 1 - sum(e.hp for e in foes) / max(total, 1)
    return (run.fight_index + progress) / len(data.fights) + 0.1 * s.player.hp / s.player.max_hp


@dataclass(frozen=True)
class RewardConfig:
    gamma: float = 1.0
    hp_weight: float = 0.1
    shaping: float = 0.2

    def __post_init__(self):
        if not 0 < self.gamma <= 1 or not 0 <= self.hp_weight < 1 or self.shaping < 0:
            raise ValueError("require 0 < gamma <= 1, 0 <= hp_weight < 1, shaping >= 0")

    def reward(self, data: GameData, before: RunState, after: RunState) -> float:
        terminal = utility(after, self.hp_weight) if after.done else 0.0
        return terminal + self.shaping * (
            self.gamma * potential(data, after) - potential(data, before)
        )


class Encoder:
    VERSION = 1

    def __init__(self, data: GameData):
        self.data = data
        self.cards = tuple(sorted(data.cards))
        self.kinds = tuple(sorted(data.enemies))
        self.moves = tuple(sorted((k, m) for k, e in data.enemies.items() for m in e.moves))
        self.encounters = tuple(sorted(data.encounters))
        self.n_actions = len(self.cards) * (MAX_ENEMIES + 1) + 1

    @property
    def n_observations(self) -> int:
        return (
            18
            + 4 * len(self.cards)
            + 2 * len(self.encounters)
            + MAX_ENEMIES * (12 + len(self.kinds) + 2 * len(self.moves))
        )

    @property
    def schema(self) -> dict:
        return {
            "version": self.VERSION,
            "cards": list(self.cards),
            "kinds": list(self.kinds),
            "moves": [list(m) for m in self.moves],
            "encounters": list(self.encounters),
            "fights": list(self.data.fights),
            "n_actions": self.n_actions,
        }

    def action_id(self, run: RunState, action: Action) -> int:
        if isinstance(action, EndTurn):
            return self.n_actions - 1
        cid = run.combat.player.hand[action.hand_index]
        target = MAX_ENEMIES if action.target is None else action.target
        return self.cards.index(cid) * (MAX_ENEMIES + 1) + target

    def actions(self, run: RunState) -> dict[int, Action]:
        if run.done:
            return {}
        out = {}
        for a in legal_actions(self.data, run.combat):
            out.setdefault(self.action_id(run, a), a)
        return out

    def mask(self, run: RunState) -> np.ndarray:
        out = np.zeros(self.n_actions, dtype=bool)
        out[list(self.actions(run))] = True
        return out

    def observe(self, run: RunState) -> np.ndarray:
        s, p = run.combat, run.combat.player
        x = [
            p.hp / p.max_hp,
            p.block / 100,
            p.energy / 3,
            p.strength / 20,
            p.vulnerable / 10,
            p.weak / 10,
            p.frail / 10,
            p.tangled / 10,
            s.turn / 100,
            run.fight_index / max(len(self.data.fights) - 1, 1),
        ]
        x += [float(p.shrink_from == i) for i in range(MAX_ENEMIES)]
        constrict = dict(p.constrict)
        x += [constrict.get(i, 0) / 20 for i in range(MAX_ENEMIES)]
        for pile in (p.hand, p.draw, p.discard, p.exhaust):
            counts = Counter(pile)
            x += [counts[c] / 10 for c in self.cards]
        # Encounter prefix records the without-replacement weak pool information.
        prefix = run.encounters[: run.fight_index + 1]
        x += [float(c in prefix) for c in self.encounters]
        x += [float(c == prefix[-1]) for c in self.encounters]
        for i in range(MAX_ENEMIES):
            e = s.enemies[i] if i < len(s.enemies) else None
            x += (
                [
                    1,
                    e.hp / 100,
                    e.max_hp / 100,
                    e.block / 100,
                    e.strength / 20,
                    e.vulnerable / 10,
                    e.weak / 10,
                    e.artifact / 5,
                    e.slippery / 5,
                    float(e.minion),
                    float(e.illusion),
                    float(e.down_since is not None and e.down_since < s.turn),
                ]
                if e
                else [0] * 12
            )
            x += [float(e is not None and e.kind == k) for k in self.kinds]
            x += [float(e is not None and (e.kind, e.intent) == m) for m in self.moves]
            # Once-per-fight constraints need memory even when the current intent matches.
            x += [float(e is not None and e.kind == k and m in e.history) for k, m in self.moves]
        return np.asarray(x, dtype=np.float32)


class MiniSpireEnv:
    def __init__(self, data: GameData, rewards: RewardConfig | None = None, max_steps: int = 2000):
        if max_steps < 1:
            raise ValueError("max_steps must be positive")
        self.data, self.encoder = data, Encoder(data)
        self.rewards = rewards or RewardConfig()
        self.max_steps = max_steps
        self.run: RunState | None = None
        self.steps = 0

    def reset(self, seed: int) -> tuple[np.ndarray, dict]:
        self.rngs = Rngs.from_seed(seed)
        self.run = new_run(self.data, self.rngs)
        self.steps = 0
        self.truncated = False
        return self.encoder.observe(self.run), {"action_mask": self.encoder.mask(self.run)}

    def step(self, action_id: int) -> tuple[np.ndarray, float, bool, bool, dict]:
        if self.run is None or self.run.done or self.truncated:
            raise ValueError("reset before stepping a finished or uninitialized environment")
        actions = self.encoder.actions(self.run)
        if action_id not in actions:
            raise ValueError(f"illegal action ID {action_id}")
        before = self.run
        self.run = run_step(self.data, before, actions[action_id], self.rngs)
        self.steps += 1
        self.truncated = self.steps >= self.max_steps and not self.run.done
        return (
            self.encoder.observe(self.run),
            self.rewards.reward(self.data, before, self.run),
            self.run.done,
            self.truncated,
            {"action_mask": self.encoder.mask(self.run)},
        )
