"""Evaluate one agent over the fixed eval seeds and write runs/<agent>.csv (+ .jsonl)."""

from __future__ import annotations

import argparse
from pathlib import Path

from minispire.agents import AGENTS
from minispire.data import load_data
from minispire.evaluate import EVAL_SEED_START, eval_seeds, evaluate, report, write_csv


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--agent", choices=sorted(AGENTS), required=True)
    ap.add_argument("--n", type=int, default=1000)
    ap.add_argument("--seed-start", type=int, default=EVAL_SEED_START)
    ap.add_argument("--out", type=Path, default=Path("runs"))
    ap.add_argument("--log", action="store_true", help="also write a per-decision JSONL log")
    args = ap.parse_args()

    data = load_data()
    agent = AGENTS[args.agent]()
    log_path = args.out / f"{args.agent}.jsonl" if args.log else None
    if log_path:
        log_path.parent.mkdir(parents=True, exist_ok=True)
    rows = evaluate(data, agent, eval_seeds(args.n, args.seed_start), log_path)
    write_csv(rows, args.out / f"{args.agent}.csv")
    print(report(rows))


if __name__ == "__main__":
    main()
