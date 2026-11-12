"""Run simulations conditioned on observed encounters."""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from minispire.data import GameData
from minispire.engine.combat import legal_actions, roll_lineup
from minispire.engine.rng import Rngs
from minispire.engine.run import run_step
from minispire.engine.state import RunState
from minispire.env import RewardConfig, potential, public_run


def sample_future(data: GameData, observed: RunState, rng: np.random.Generator):
    rngs = Rngs.from_seed(int(rng.integers(2**63)))
    prefix = observed.encounters[: observed.fight_index + 1]
    encounters = list(prefix)
    lineups = [()] * len(prefix)
    for i in range(len(prefix), len(observed.encounters)):
        candidates = [c for c in data.pools[data.fights[i]] if c not in encounters]
        enc = candidates[int(rngs.setup.integers(len(candidates)))]
        encounters.append(enc)
        lineups.append(roll_lineup(data, enc, rngs.setup))
    return replace(observed, encounters=tuple(encounters), lineups=tuple(lineups)), rngs


def leaf_value(data: GameData, run: RunState, rewards: RewardConfig) -> float:
    """Estimate progress at a nonterminal rollout cutoff."""
    if run.done:
        return 0.0
    return 0.5 * potential(data, run) - rewards.shaping * potential(data, run)


def rollout(data, run, rngs, rng, rewards, max_steps, policy, stats):
    total, discount = 0.0, 1.0
    for _ in range(max_steps):
        if run.done:
            return total
        legal = legal_actions(data, run.combat)
        action = policy.act_run(data, public_run(run), legal, rng)
        after = run_step(data, run, action, rngs)
        stats["model_steps"] += 1
        total += discount * rewards.reward(data, run, after)
        discount *= rewards.gamma
        run = after
    return total + discount * leaf_value(data, run, rewards)
