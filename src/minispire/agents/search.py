"""Current-turn DFS and depth-limited Forward Search."""

from __future__ import annotations

from collections import defaultdict
from hashlib import blake2b
from math import isfinite
from time import perf_counter

import numpy as np

from minispire.agents.base import Agent
from minispire.engine.combat import incoming_damage, legal_actions, step
from minispire.engine.rng import Rngs
from minispire.engine.state import CombatState, EndTurn, PlayCard


def add_search_arguments(parser):
    parser.add_argument("--search-depth", type=int, default=4, help="forward search action depth")
    parser.add_argument("--chance-samples", type=int, default=3, help="samples per EndTurn")
    parser.add_argument("--damage-weight", type=float, default=0.6, help="leaf enemy-HP penalty")
    parser.add_argument("--rollout-policy", choices=("greedy", "random"), default="greedy")
    parser.add_argument(
        "--no-search-cache", action="store_true", help="disable equivalent-state merging"
    )


def action_key(state, action):
    """Copies of the same card against the same target have identical effects."""
    if isinstance(action, EndTurn):
        return ("end", None)
    return (state.player.hand[action.hand_index], action.target)


def unique_actions(data, state):
    actions = {}
    for action in legal_actions(data, state):
        actions.setdefault(action_key(state, action), action)
    return list(actions.values())


def combat_value(data, state: CombatState, damage_weight=0.6) -> float:
    """Score projected player HP and remaining non-minion HP."""
    if state.lost:
        return -1000.0
    if state.won:
        return 1000.0 + state.player.hp
    hp = state.player.hp - max(0, incoming_damage(data, state) - state.player.block)
    if hp <= 0:
        return -1000.0 + hp
    remaining = sum(e.hp for e in state.enemies if not e.minion)
    return hp - damage_weight * remaining


class _NeedDraw(Exception):
    def __init__(self, count):
        self.count = count


class _DrawChoices:
    """Replay chosen indices; request expansion when another draw is reached."""

    def __init__(self, indices):
        self.indices = iter(indices)

    def draw(self, turn, step=0):
        return self

    def integers(self, high):
        try:
            return next(self.indices)
        except StopIteration:
            raise _NeedDraw(high) from None

    def __getattr__(self, name):
        raise RuntimeError(f"unexpected random operation during card play: {name}")


def card_outcomes(data, state, action, stats=None):
    """Exact (probability, state) distribution of one PlayCard, including reshuffles.

    Replay the engine for each uniform draw-index choice, then aggregate equal
    resulting states. Thus drawing from [strike, strike, defend] has probabilities
    2/3 and 1/3. This also supports multiple draws without copying card mechanics.
    EndTurn is deliberately excluded: its joint outcome tree is much larger.
    """
    if not isinstance(action, PlayCard):
        raise TypeError("card_outcomes requires PlayCard")
    outcomes = defaultdict(float)
    pending = [((), 1.0)]
    while pending:
        indices, probability = pending.pop()
        rngs = _DrawChoices(indices)
        try:
            after = step(data, state, action, rngs)
        except _NeedDraw as draw:
            if stats is not None:
                stats.draw_replays += 1
            pending.extend((indices + (i,), probability / draw.count) for i in range(draw.count))
        else:
            if stats is not None:
                stats.model_steps += 1
            outcomes[after] += probability
    return [(p, s) for s, p in outcomes.items()]


class TurnDFSAgent(Agent):
    """Enumerate current-turn plays and score EndTurn before the enemy phase."""

    name = "turn_dfs"

    def __init__(self, cache=True, damage_weight=0.6):
        if not isfinite(damage_weight) or damage_weight < 0:
            raise ValueError("damage_weight must be finite and nonnegative")
        self.cache = cache
        self.damage_weight = damage_weight
        self.decisions = 0
        self.model_steps = 0
        self.draw_replays = 0
        self.expanded_states = 0
        self.cache_hits = 0
        self.chance_outcomes = 0
        self.search_seconds = 0.0
        self._last_state, self._values = None, None

    def _outcomes(self, data, state, action, depth, seed):
        outcomes = card_outcomes(data, state, action, self)
        self.chance_outcomes += len(outcomes)
        return outcomes

    def _action_value(self, data, state, action, depth, seed, visit):
        if isinstance(action, EndTurn):
            return self._leaf(data, state)
        return sum(
            probability * visit(after, depth)
            for probability, after in self._outcomes(data, state, action, depth, seed)
        )

    def _cutoff(self, state, depth):
        return state.done

    def _next_depth(self, depth):
        return depth

    def _decision_seed(self, rng):
        return 0

    def _leaf(self, data, state):
        return combat_value(data, state, self.damage_weight)

    def act(self, data, state, legal, rng):
        if not legal:
            raise ValueError("no legal actions")
        started = perf_counter()
        self.decisions += 1
        self._last_state = state
        if len(legal) == 1:
            self._values = [self._leaf(data, state)]
            self.search_seconds += perf_counter() - started
            return legal[0]
        memo = {}
        # DFS itself needs no random stream. Forward search samples independently
        # of engine RNG, and uses a stable per-state key for reproducible caching.
        seed = self._decision_seed(rng)

        def visit(current, depth):
            if self._cutoff(current, depth):
                return self._leaf(data, current)
            key = (current, depth)
            if self.cache and key in memo:
                self.cache_hits += 1
                return memo[key]
            self.expanded_states += 1
            value = -float("inf")
            for action in unique_actions(data, current):
                candidate = self._action_value(
                    data, current, action, self._next_depth(depth), seed, visit
                )
                value = max(value, candidate)
            if self.cache:
                memo[key] = value
            return value

        depth = getattr(self, "depth", 0)
        self.expanded_states += 1
        root_values = {
            action_key(state, action): self._action_value(
                data, state, action, self._next_depth(depth), seed, visit
            )
            for action in unique_actions(data, state)
        }
        self._values = [root_values[action_key(state, a)] for a in legal]
        self.search_seconds += perf_counter() - started
        return legal[max(range(len(legal)), key=self._values.__getitem__)]

    def action_values(self, data, state, legal):
        return self._values if state == self._last_state else None


class ForwardSearchAgent(TurnDFSAgent):
    """MAX/CHANCE search with a primitive-action depth limit.

    Card draws are enumerated exactly; EndTurn successors are sampled.
    """

    name = "forward_search"

    def __init__(self, depth=4, chance_samples=3, cache=True, damage_weight=0.6):
        if depth < 1 or chance_samples < 1:
            raise ValueError("depth and chance_samples must be positive")
        super().__init__(cache=cache, damage_weight=damage_weight)
        self.depth, self.chance_samples = depth, chance_samples

    def _cutoff(self, state, depth):
        return state.done or depth == 0

    def _next_depth(self, depth):
        return depth - 1

    def _decision_seed(self, rng):
        return int(rng.integers(2**63))

    def _outcomes(self, data, state, action, depth, seed):
        if not isinstance(action, EndTurn):
            return super()._outcomes(data, state, action, depth, seed)
        # Python's hash is process-randomized. A stable digest makes the same
        # decision/state/action/depth sample-identical with or without the cache.
        digest = blake2b(repr((state, depth)).encode(), digest_size=16).digest()
        sample_rng = np.random.default_rng([seed, int.from_bytes(digest, "little")])
        outcomes = defaultdict(float)
        for _ in range(self.chance_samples):
            rngs = Rngs.from_seed(int(sample_rng.integers(2**63)))
            after = step(data, state, action, rngs)
            self.model_steps += 1
            outcomes[after] += 1 / self.chance_samples
        self.chance_outcomes += len(outcomes)
        return [(p, s) for s, p in outcomes.items()]

    def _action_value(self, data, state, action, depth, seed, visit):
        return sum(
            probability * visit(after, depth)
            for probability, after in self._outcomes(data, state, action, depth, seed)
        )
