"""Vercel entry point. Vercel routes every path of this Python project to the WSGI `app`."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from minispire.board.server import Board, make_wsgi_app
from minispire.data import load_data

app = make_wsgi_app(Board.from_env(load_data()))
