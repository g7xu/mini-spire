"""Open-loop UCT with resampled transitions and policy rollouts."""

from __future__ import annotations

from dataclasses import dataclass, field
from math import log, sqrt
from time import perf_counter

from minispire.agents.base import Agent
from minispire.agents.greedy import GreedyAgent
from minispire.agents.random_agent import RandomAgent
from minispire.engine.run import run_step
from minispire.env import Encoder, RewardConfig
from minispire.planning import leaf_value, rollout, sample_future


@dataclass
class Node:
    visits: int = 0
    total: float = 0.0
    children: dict[int, Node] = field(default_factory=dict)


class MCTSAgent(Agent):
    name = "mcts"

    def __init__(
        self, simulations=64, horizon=160, tree_depth=24, exploration=0.7, rollout_policy="greedy"
    ):
        if min(simulations, horizon, tree_depth) < 1 or exploration < 0:
            raise ValueError("search budgets must be positive and exploration nonnegative")
        self.simulations, self.horizon = simulations, horizon
        self.tree_depth, self.exploration = tree_depth, exploration
        if rollout_policy not in ("greedy", "random"):
            raise ValueError("rollout_policy must be greedy or random")
        self.rollout_policy = GreedyAgent() if rollout_policy == "greedy" else RandomAgent()
        self._last_run, self._values = None, None
        self.decisions = 0
        self.search_simulations = 0
        self.model_steps = 0
        self.search_seconds = 0.0

    def act_run(self, data, run, legal, rng):
        started = perf_counter()
        self.decisions += 1
        enc, rewards, root = Encoder(data), RewardConfig(), Node()
        root_actions = enc.actions(run)
        if not root_actions:
            raise ValueError("no legal actions")
        if len(root_actions) == 1:
            self._last_run, self._values = run, [0.0] * len(legal)
            self.search_seconds += perf_counter() - started
            return next(iter(root_actions.values()))
        # Visit every unique root action at least once, even with a tiny requested budget.
        for _ in range(max(self.simulations, len(root_actions))):
            self.search_simulations += 1
            sim, rngs = sample_future(data, run, rng)
            node, path = root, []
            for depth in range(min(self.tree_depth, self.horizon)):
                if sim.done:
                    break
                actions = enc.actions(sim)
                untried = [a for a in actions if a not in node.children]
                expanded = bool(untried)
                if expanded:
                    aid = untried[int(rng.integers(len(untried)))]
                    node.children[aid] = Node()
                else:

                    def score(a, node=node):
                        child = node.children[a]
                        return child.total / child.visits + self.exploration * sqrt(
                            log(max(node.visits, 1) + 1) / child.visits
                        )

                    aid = max(actions, key=score)
                after = run_step(data, sim, actions[aid], rngs)
                self.model_steps += 1
                child = node.children[aid]
                path.append((node, child, rewards.reward(data, sim, after)))
                sim, node = after, child
                if expanded:
                    break
            remaining = self.horizon - len(path)
            stats = {"model_steps": 0}
            value = (
                rollout(
                    data,
                    sim,
                    rngs,
                    rng,
                    rewards,
                    remaining,
                    policy=self.rollout_policy,
                    stats=stats,
                )
                if remaining
                else leaf_value(data, sim, rewards)
            )
            self.model_steps += stats["model_steps"]
            for parent, child, reward in reversed(path):
                value = reward + rewards.gamma * value
                child.total += value
                child.visits += 1
            root.visits += 1
            # Other node visit counts are the counts accumulated on their incoming edges.
        means = {a: n.total / n.visits for a, n in root.children.items()}
        self._last_run = run
        self._values = [means[enc.action_id(run, a)] for a in legal]
        best = max(root.children, key=lambda a: (root.children[a].visits, means[a]))
        self.search_seconds += perf_counter() - started
        return root_actions[best]

    def action_values_run(self, data, run, legal):
        return self._values if run == self._last_run else None
