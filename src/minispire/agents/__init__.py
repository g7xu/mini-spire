from minispire.agents.base import Agent
from minispire.agents.greedy import GreedyAgent
from minispire.agents.mcts import MCTSAgent
from minispire.agents.neural import DQNAgent, ReinforceAgent
from minispire.agents.random_agent import RandomAgent
from minispire.agents.search import ForwardSearchAgent, TurnDFSAgent

AGENTS: dict[str, type[Agent]] = {
    agent.name: agent
    for agent in (
        RandomAgent,
        GreedyAgent,
        TurnDFSAgent,
        ForwardSearchAgent,
        MCTSAgent,
        DQNAgent,
        ReinforceAgent,
    )
}


def available_agents() -> list[str]:
    """Show baselines and project methods with configured neural checkpoints."""
    import os
    from pathlib import Path

    return sorted(
        name
        for name in AGENTS
        if name not in ("mcts", "forward_search")
        and (
            name not in ("dqn", "reinforce")
            or Path(os.environ.get(f"MINISPIRE_{name.upper()}_CHECKPOINT", "")).is_file()
        )
    )


def make_agent(
    name: str,
    checkpoint=None,
    simulations=64,
    horizon=160,
    *,
    search_depth=4,
    chance_samples=3,
    search_cache=True,
    damage_weight=0.6,
    rollout_policy="greedy",
):
    if name in ("dqn", "reinforce"):
        return AGENTS[name](checkpoint=checkpoint)
    if checkpoint is not None:
        raise ValueError("--checkpoint is only valid for dqn/reinforce")
    if name == "mcts":
        return MCTSAgent(simulations=simulations, horizon=horizon, rollout_policy=rollout_policy)
    if name == "turn_dfs":
        return AGENTS[name](cache=search_cache, damage_weight=damage_weight)
    if name == "forward_search":
        return ForwardSearchAgent(
            search_depth, chance_samples, cache=search_cache, damage_weight=damage_weight
        )
    return AGENTS[name]()


__all__ = [
    "AGENTS",
    "Agent",
    "DQNAgent",
    "ForwardSearchAgent",
    "GreedyAgent",
    "MCTSAgent",
    "RandomAgent",
    "ReinforceAgent",
    "TurnDFSAgent",
    "available_agents",
    "make_agent",
]
