from minispire.agents.base import Agent
from minispire.agents.greedy import GreedyAgent
from minispire.agents.random_agent import RandomAgent

AGENTS: dict[str, type[Agent]] = {
    RandomAgent.name: RandomAgent,
    GreedyAgent.name: GreedyAgent,
}

__all__ = ["AGENTS", "Agent", "GreedyAgent", "RandomAgent"]
