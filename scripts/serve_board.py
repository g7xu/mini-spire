"""Serve the site at http://127.0.0.1:8765."""

from __future__ import annotations

import argparse

from minispire.board.server import Board, make_server
from minispire.data import load_data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()

    server = make_server(Board(load_data()), port=args.port)
    print(f"board: http://127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
