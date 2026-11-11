"""Per-purpose random streams, all seeded once at run start from the run seed.

Slay the Spire 2 keeps one generator per purpose (Shuffle, MonsterAi, the combat streams), each
seeded from the run seed plus a hash of its name, and rolls a run's encounters up front from a
run-level stream (https://tck.mn/blog/correlated-randomness-sts2/, v0.107.0). Mini-Spire does
the same with three streams so that one seed gives the same run setup however it is played:

- `setup`: every fight's encounter, its composition and its enemies' HP, all in `new_run`.
- `draw`: card draws and reshuffles.
- `ai`: enemy move choice, and the HP of an enemy summoned mid-fight.

Draws and moves still follow play: two players who reach turn 3 of fight 2 by different paths
have pulled different numbers from `draw` and `ai`. Setup never does.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# `default_rng([seed, key])`. Key 0 is unused (plain `default_rng(seed)` was the old shared
# stream); key 1 is the agent's, kept apart so an agent's choices never move the engine's.
AGENT_KEY = 1
SETUP_KEY = 2
DRAW_KEY = 3
AI_KEY = 4


@dataclass(frozen=True)
class Rngs:
    setup: np.random.Generator
    draw: np.random.Generator
    ai: np.random.Generator

    @classmethod
    def from_seed(cls, seed: int) -> Rngs:
        return cls(
            setup=np.random.default_rng([seed, SETUP_KEY]),
            draw=np.random.default_rng([seed, DRAW_KEY]),
            ai=np.random.default_rng([seed, AI_KEY]),
        )


def agent_rng(seed: int) -> np.random.Generator:
    return np.random.default_rng([seed, AGENT_KEY])
