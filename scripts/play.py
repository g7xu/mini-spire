"""Play a run in the terminal. An agent's pick is shown in brackets; --auto lets it play."""

from __future__ import annotations

import argparse

import numpy as np

from minispire.agents import AGENTS
from minispire.data import GameData, load_data
from minispire.engine.combat import legal_actions
from minispire.engine.enemies import describe_intent
from minispire.engine.run import new_run, run_step
from minispire.engine.state import RunState
from minispire.evaluate import action_label


def render(data: GameData, run: RunState) -> str:
    s = run.combat
    p = s.player
    enemy_name = data.enemies[run.encounters[run.fight_index]].name
    lines = [
        f"=== Fight {run.fight_index + 1}/{len(run.encounters)}: {enemy_name}   turn {s.turn} ==="
    ]
    for e in s.enemies:
        spec = data.enemies[e.kind]
        status = f"HP {e.hp}/{e.max_hp}"
        if e.block:
            status += f"  block {e.block}"
        if e.strength:
            status += f"  Str {e.strength}"
        if e.vulnerable:
            status += f"  Vuln {e.vulnerable}"
        intent = describe_intent(spec, e, p) if e.alive else "dead"
        lines.append(f"  {spec.name:<20} {status:<36} intent: {intent}")
    status = f"HP {p.hp}/{p.max_hp}  block {p.block}  energy {p.energy}"
    if p.vulnerable:
        status += f"  Vuln {p.vulnerable}"
    if p.shrink:
        status += "  Shrunk"
    lines.append(f"  You                  {status}")
    lines.append(f"  draw {len(p.draw)}  discard {len(p.discard)}")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--agent", choices=sorted(AGENTS), default="greedy")
    ap.add_argument("--auto", action="store_true", help="let the agent play; Enter to step")
    args = ap.parse_args()

    data = load_data()
    agent = AGENTS[args.agent]()
    rng = np.random.default_rng(args.seed)
    agent_rng = np.random.default_rng([args.seed, 1])
    run = new_run(data, rng)

    while not run.done:
        print()
        print(render(data, run))
        legal = legal_actions(data, run.combat)
        suggestion = agent.act(data, run.combat, legal, agent_rng)
        for i, a in enumerate(legal):
            mark = f"  <- {agent.name}" if a == suggestion else ""
            print(f"    [{i}] {action_label(run.combat, a)}{mark}")
        if args.auto:
            input("  (Enter)")
            action = suggestion
        else:
            raw = input("  > ").strip()
            if raw == "":
                action = suggestion
            elif raw.isdigit() and int(raw) < len(legal):
                action = legal[int(raw)]
            else:
                print("  ? type an index, or Enter to take the suggestion")
                continue
        run = run_step(data, run, action, rng)

    print()
    print("RUN WON" if run.won else "RUN LOST", f"final HP {max(run.combat.player.hp, 0)}")
    for r in run.results:
        print(f"  {data.enemies[r.encounter].name:<20} lost {r.hp_lost:>3} HP in {r.turns} turns")


if __name__ == "__main__":
    main()
