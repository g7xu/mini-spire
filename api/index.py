"""Vercel entry point: every path is rewritten here (see vercel.json) and served by the board."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from minispire.board.server import Board, make_handler  # noqa: E402
from minispire.data import load_data  # noqa: E402

handler = make_handler(Board.from_env(load_data()))
