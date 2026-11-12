"""Evaluate one or more agents on matched seeds and save CSVs and statistics."""

import argparse
import json
from itertools import combinations
from pathlib import Path
from time import perf_counter

from minispire.agents import AGENTS, make_agent
from minispire.agents.search import add_search_arguments
from minispire.data import load_data
from minispire.evaluate import (
    EVAL_SEED_COUNT,
    EVAL_SEED_START,
    SEARCH_COUNTERS,
    evaluate,
    report,
    write_csv,
)
from minispire.metrics import paired_comparison, summarize_rows


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--agent", choices=sorted(AGENTS))
    group.add_argument("--agents", nargs="+", choices=sorted(AGENTS))
    ap.add_argument("--n", type=int, default=EVAL_SEED_COUNT)
    ap.add_argument("--seed-start", type=int, default=EVAL_SEED_START)
    ap.add_argument("--max-steps", type=int, default=2000)
    ap.add_argument("--out", type=Path, default=Path("runs"))
    ap.add_argument("--log", action="store_true")
    ap.add_argument("--checkpoint", type=Path, help="single-agent model")
    ap.add_argument("--dqn-checkpoint", type=Path)
    ap.add_argument("--reinforce-checkpoint", type=Path)
    ap.add_argument("--simulations", type=int, default=64)
    ap.add_argument("--horizon", type=int, default=160)
    add_search_arguments(ap)
    args = ap.parse_args()
    names = args.agents or [args.agent]
    if min(args.n, args.max_steps) < 1 or args.seed_start < 0 or len(set(names)) != len(names):
        ap.error("need positive sizes, nonnegative seed, and unique agents")
    if args.checkpoint and len(names) != 1:
        ap.error("use per-agent checkpoints for multiple agents")
    data, rows, summaries = load_data(), {}, {}
    for name in names:
        checkpoint = getattr(args, name + "_checkpoint", None) or args.checkpoint
        agent = make_agent(
            name,
            checkpoint,
            args.simulations,
            args.horizon,
            search_depth=args.search_depth,
            chance_samples=args.chance_samples,
            search_cache=not args.no_search_cache,
            damage_weight=args.damage_weight,
            rollout_policy=args.rollout_policy,
        )
        started = perf_counter()
        rows[name] = evaluate(
            data,
            agent,
            range(args.seed_start, args.seed_start + args.n),
            args.out / f"{name}.jsonl" if args.log else None,
            max_steps=args.max_steps,
            progress_every=10,
        )
        summaries[name] = {
            **summarize_rows(rows[name], data.player.max_hp),
            "seconds": perf_counter() - started,
            "search": {
                key: sum(r[key] for r in rows[name])
                for key in SEARCH_COUNTERS
                if key in rows[name][0]
            },
        }
        write_csv(rows[name], args.out / f"{name}.csv")
        print(report(rows[name]))
    result = {
        "config": vars(args),
        "agents": summaries,
        "paired": {
            f"{a}_minus_{b}": paired_comparison(rows[a], rows[b]) for a, b in combinations(names, 2)
        },
    }
    (args.out / "summary.json").write_text(json.dumps(result, indent=2, default=str) + "\n")


if __name__ == "__main__":
    main()
