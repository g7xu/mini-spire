"""Train DQN or REINFORCE: uv run --extra rl python scripts/train.py ..."""

from __future__ import annotations

import argparse
from dataclasses import fields
from pathlib import Path

from minispire.data import load_data


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--algorithm", choices=("dqn", "reinforce"), required=True)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--log", type=Path)
    # Import only for the training entry point, so core simulation needs no PyTorch.
    try:
        from minispire.learning import TrainConfig, train
    except ModuleNotFoundError as e:
        if e.name == "torch":
            ap.error("PyTorch is required: uv sync --extra rl")
        raise
    defaults = TrainConfig()
    for f in fields(TrainConfig):
        if f.name == "algorithm":
            continue
        default = getattr(defaults, f.name)
        ap.add_argument("--" + f.name.replace("_", "-"), type=type(default), default=default)
    args = ap.parse_args()
    cfg = TrainConfig(**{f.name: getattr(args, f.name) for f in fields(TrainConfig)})
    try:
        cfg.validate()
    except ValueError as e:
        ap.error(str(e))
    checkpoint = args.out or Path(f"checkpoints/{cfg.algorithm}.pt")
    log = args.log or Path(f"runs/train_{cfg.algorithm}.csv")
    train(load_data(), cfg, checkpoint, log)
    print(f"Saved {checkpoint}; training log {log}")


if __name__ == "__main__":
    main()
