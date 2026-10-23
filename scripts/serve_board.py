"""Serve the board at http://127.0.0.1:8765. Set BOARD_PASSWORD to require the team login."""

from __future__ import annotations

import argparse

from minispire.board.server import Board, make_server
from minispire.data import load_data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()

    board = Board.from_env(load_data())
    server = make_server(board, port=args.port)
    login = "login on" if board.password else "no login"
    print(f"board: http://127.0.0.1:{args.port}  ({login})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
