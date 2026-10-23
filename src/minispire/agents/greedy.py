"""Block the incoming attack, then Bash, then Strike. Deliberately ignores that killing an
enemy before it acts also removes its damage; that gap is what a learned agent should find."""

from __future__ import annotations

import numpy as np

from minispire.agents.base import Agent
from minispire.data import GameData
from minispire.engine.cards import card_damage
from minispire.engine.combat import incoming_damage
from minispire.engine.state import Action, CombatState, EndTurn, PlayCard


class GreedyAgent(Agent):
    name = "greedy"

    def act(
        self, data: GameData, s: CombatState, legal: list[Action], rng: np.random.Generator
    ) -> Action:
        p = s.player
        plays = [a for a in legal if isinstance(a, PlayCard)]

        def of(card_id: str) -> list[PlayCard]:
            return [a for a in plays if p.hand[a.hand_index] == card_id]

        if p.block < incoming_damage(data, s):
            defends = of("defend")
            if defends:
                return defends[0]

        bashes = of("bash")
        if bashes:
            return max(bashes, key=lambda a: s.enemies[a.target].hp)

        strikes = of("strike")
        if strikes:
            strike = data.cards["strike"]

            def killable(a: PlayCard) -> bool:
                e = s.enemies[a.target]
                return card_damage(strike, p, e) >= e.hp + e.block

            lethal = [a for a in strikes if killable(a)]
            pool = lethal or strikes
            return min(pool, key=lambda a: s.enemies[a.target].hp)

        return EndTurn()
