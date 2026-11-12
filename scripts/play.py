"""Play a run in the terminal. An agent's pick is shown in brackets; --auto lets it play."""

from __future__ import annotations

import argparse

from minispire.agents import AGENTS, make_agent
from minispire.agents.search import add_search_arguments
from minispire.data import GameData, load_data
from minispire.engine.combat import legal_actions
from minispire.engine.enemies import describe_intent
from minispire.engine.rng import Rngs, agent_rng
from minispire.engine.run import new_run, run_step
from minispire.engine.state import RunState
from minispire.env import public_run
from minispire.evaluate import action_label


def render(data: GameData, run: RunState) -> str:
    s = run.combat
    p = s.player
    name = data.encounters[run.encounters[run.fight_index]].name
    lines = [f"=== Fight {run.fight_index + 1}/{len(run.encounters)}: {name}   turn {s.turn} ==="]
    for i, e in enumerate(s.enemies):
        spec = data.enemies[e.kind]
        status = f"HP {e.hp}/{e.max_hp}"
        for label, n in (
            ("block", e.block),
            ("Str", e.strength),
            ("Vuln", e.vulnerable),
            ("Weak", e.weak),
            ("Artifact", e.artifact),
            ("Slippery", e.slippery),
        ):
            if n:
                status += f"  {label} {n}"
        if e.alive:
            intent = describe_intent(spec, e, p)
        else:
            intent = "down, revives next round" if e.illusion else "dead"
        lines.append(f"  [{i}] {spec.name:<20} {status:<40} intent: {intent}")
    status = f"HP {p.hp}/{p.max_hp}  block {p.block}  energy {p.energy}"
    for label, n in (
        ("Vuln", p.vulnerable),
        ("Weak", p.weak),
        ("Frail", p.frail),
        ("Tangled", p.tangled),
        ("Constrict", p.constrict_total),
    ):
        if n:
            status += f"  {label} {n}"
    if p.shrink:
        status += "  Shrunk"
    lines.append(f"      You                  {status}")
    lines.append(f"      draw {len(p.draw)}  discard {len(p.discard)}  exhaust {len(p.exhaust)}")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--agent", choices=sorted(AGENTS), default="greedy")
    ap.add_argument("--checkpoint", type=str)
    ap.add_argument("--simulations", type=int, default=64)
    add_search_arguments(ap)
    ap.add_argument("--auto", action="store_true", help="let the agent play; Enter to step")
    args = ap.parse_args()

    data = load_data()
    agent = make_agent(
        args.agent,
        args.checkpoint,
        args.simulations,
        search_depth=args.search_depth,
        chance_samples=args.chance_samples,
        search_cache=not args.no_search_cache,
        damage_weight=args.damage_weight,
        rollout_policy=args.rollout_policy,
    )
    rngs = Rngs.from_seed(args.seed)
    agent_stream = agent_rng(args.seed)
    run = new_run(data, rngs)

    while not run.done:
        print()
        print(render(data, run))
        legal = legal_actions(data, run.combat)
        suggestion = agent.act_run(data, public_run(run), legal, agent_stream)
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
        run = run_step(data, run, action, rngs)

    print()
    print("RUN WON" if run.won else "RUN LOST", f"final HP {max(run.combat.player.hp, 0)}")
    for r in run.results:
        name = data.encounters[r.encounter].name
        print(f"  {name:<22} lost {r.hp_lost:>3} HP in {r.turns} turns")


if __name__ == "__main__":
    main()
