"""Serve the board at http://127.0.0.1:8765 (replays from runs/, live play against the engine)."""

from __future__ import annotations

import argparse
from pathlib import Path

from minispire.board.server import Board, make_server
from minispire.data import load_data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--runs", type=Path, default=Path("runs"))
    args = ap.parse_args()

    board = Board(data=load_data(), runs_dir=args.runs)
    server = make_server(board, port=args.port)
    print(f"board: http://127.0.0.1:{args.port}  (replays from {args.runs}/)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
