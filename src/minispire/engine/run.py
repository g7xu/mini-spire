"""A run: the fights in `data.fights`, HP carried between them, relic heal after each win."""

from __future__ import annotations

from dataclasses import replace

import numpy as np

from minispire.data import GameData
from minispire.engine.combat import new_combat, step
from minispire.engine.state import Action, FightResult, RunState


def new_run(data: GameData, rng: np.random.Generator) -> RunState:
    remaining = {pool: list(members) for pool, members in data.pools.items()}
    encounters = []
    for pool in data.fights:
        members = remaining[pool]
        encounters.append(members.pop(int(rng.integers(len(members)))))
    max_hp = data.player.max_hp
    combat = new_combat(data, encounters[0], hp=max_hp, max_hp=max_hp, rng=rng)
    return RunState(encounters=tuple(encounters), combat=combat, hp_at_fight_start=max_hp)


def run_step(data: GameData, run: RunState, action: Action, rng: np.random.Generator) -> RunState:
    if run.done:
        raise ValueError("run is over")
    combat = step(data, run.combat, action, rng)
    if not combat.done:
        return replace(run, combat=combat)

    result = FightResult(
        encounter=run.encounters[run.fight_index],
        hp_lost=run.hp_at_fight_start - max(combat.player.hp, 0),
        turns=combat.turn,
    )
    results = run.results + (result,)
    if combat.lost:
        return replace(run, combat=combat, results=results, done=True, won=False)

    max_hp = combat.player.max_hp
    hp = min(combat.player.hp + data.player.relic_heal, max_hp)
    nxt = run.fight_index + 1
    if nxt == len(run.encounters):
        healed = replace(combat, player=replace(combat.player, hp=hp))
        return replace(run, combat=healed, results=results, done=True, won=True)
    return replace(
        run,
        combat=new_combat(data, run.encounters[nxt], hp=hp, max_hp=max_hp, rng=rng),
        fight_index=nxt,
        hp_at_fight_start=hp,
        results=results,
    )
