"""A run: the fights in `data.fights`, HP carried between them, relic heal after each win."""

from __future__ import annotations

from dataclasses import replace

from minispire.data import GameData
from minispire.engine.combat import new_combat, roll_lineup, step
from minispire.engine.rng import Rngs
from minispire.engine.state import Action, FightResult, RunState


def new_run(data: GameData, rngs: Rngs) -> RunState:
    """Roll the whole run's setup from `rngs.setup` before any card is drawn: the encounters,
    then each fight's members and enemy HP in fight order. Nothing in play reads that stream,
    so a seed's three lineups are the same however the fights go."""
    remaining = {pool: list(members) for pool, members in data.pools.items()}
    encounters = []
    for pool in data.fights:
        members = remaining[pool]
        encounters.append(members.pop(int(rngs.setup.integers(len(members)))))
    lineups = tuple(roll_lineup(data, enc, rngs.setup) for enc in encounters)
    max_hp = data.player.max_hp
    combat = new_combat(data, lineups[0], hp=max_hp, max_hp=max_hp, rngs=rngs.in_fight(0))
    return RunState(
        encounters=tuple(encounters), combat=combat, lineups=lineups, hp_at_fight_start=max_hp
    )


def run_step(data: GameData, run: RunState, action: Action, rngs: Rngs) -> RunState:
    if run.done:
        raise ValueError("run is over")
    combat = step(data, run.combat, action, rngs.in_fight(run.fight_index))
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
        combat=new_combat(data, run.lineups[nxt], hp=hp, max_hp=max_hp, rngs=rngs.in_fight(nxt)),
        fight_index=nxt,
        hp_at_fight_start=hp,
        results=results,
    )
