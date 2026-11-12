"""Per-purpose randomness, all derived from the run seed.

Slay the Spire 2 keeps one generator per purpose (Shuffle, MonsterAi, the combat streams), each
seeded from the run seed plus a hash of its name, and rolls a run's encounters up front from a
run-level stream (https://tck.mn/blog/correlated-randomness-sts2/, v0.107.0). Mini-Spire keeps
the purposes and goes one step further, so that two players on one seed can be compared turn by
turn:

- `setup`: every fight's encounter, its composition and its enemies' HP, all in `new_run`.
- `draw(turn, step)`: the card draws of one moment in a fight.
- `ai(turn, slot)`: one enemy's move choice for one turn.
- `summon(turn, slot)`: the HP and first intent of an enemy summoned mid-fight.

`setup` is one stream read once. The other three are not streams: each call builds a fresh
generator from the seed, the fight and the moment, so what is drawn at turn 3 of fight 2 does not
depend on how many numbers were pulled on the way there. Two players who reach that turn by
different paths draw the same hand from the same piles and face the same enemy choices; their
games differ only where their own decisions changed the piles or the enemies.
"""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

# `default_rng([seed, key, ...])`. Key 1 is the agent's, kept apart so an agent's choices never
# move the engine's.
AGENT_KEY = 1
SETUP_KEY = 2
DRAW_KEY = 3
AI_KEY = 4
SUMMON_KEY = 5


@dataclass(frozen=True)
class Rngs:
    seed: int
    setup: np.random.Generator
    # Which fight `draw`, `ai` and `summon` are keyed to; `in_fight` moves it.
    fight: int = 0

    @classmethod
    def from_seed(cls, seed: int) -> Rngs:
        return cls(seed=seed, setup=np.random.default_rng([seed, SETUP_KEY]))

    def in_fight(self, fight: int) -> Rngs:
        return replace(self, fight=fight)

    def draw(self, turn: int, step: int = 0) -> np.random.Generator:
        """`step` tells apart the draws within one turn: 0 for the turn's opening hand, and a
        different positive number for each card played that draws."""
        return np.random.default_rng([self.seed, DRAW_KEY, self.fight, turn, step])

    def ai(self, turn: int, slot: int) -> np.random.Generator:
        """Turn 0 is the first intent, chosen as the fight starts."""
        return np.random.default_rng([self.seed, AI_KEY, self.fight, turn, slot])

    def summon(self, turn: int, slot: int) -> np.random.Generator:
        return np.random.default_rng([self.seed, SUMMON_KEY, self.fight, turn, slot])


def agent_rng(seed: int) -> np.random.Generator:
    return np.random.default_rng([seed, AGENT_KEY])
