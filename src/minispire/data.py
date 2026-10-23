"""Loads and validates the YAML under data/. The engine has no numbers of its own."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

PATTERN_KINDS = {"cycle", "random_no_repeat"}
MOVE_TYPES = {"attack", "skill", "buff", "debuff"}


@dataclass(frozen=True)
class CardSpec:
    id: str
    name: str
    type: str
    cost: int
    damage: int = 0
    block: int = 0
    vulnerable: int = 0
    source: str = ""


@dataclass(frozen=True)
class PlayerSpec:
    max_hp: int
    energy: int
    draw: int
    deck: dict[str, int]
    relic_heal: int
    source: str = ""


@dataclass(frozen=True)
class Move:
    id: str
    name: str
    type: str
    damage: int = 0
    hits: int = 1
    block: int = 0
    strength: int = 0
    vulnerable: int = 0
    shrink: bool = False


@dataclass(frozen=True)
class Pattern:
    kind: str
    moves: tuple[str, ...]
    opener: str | None = None
    once_per_fight: tuple[str, ...] = ()


@dataclass(frozen=True)
class EnemySpec:
    id: str
    name: str
    hp: tuple[int, int]
    moves: dict[str, Move]
    pattern: Pattern
    source: str = ""


@dataclass(frozen=True)
class GameData:
    cards: dict[str, CardSpec]
    player: PlayerSpec
    enemies: dict[str, EnemySpec]
    pools: dict[str, tuple[str, ...]]
    fights: tuple[str, ...]
    sources: dict[str, str] = field(default_factory=dict)


def load_data(root: Path = DATA_DIR) -> GameData:
    cards_doc = _read(root / "cards.yaml")
    cards = {
        cid: CardSpec(id=cid, **raw) for cid, raw in cards_doc["cards"].items()
    }
    player = PlayerSpec(
        **{k: v for k, v in cards_doc["player"].items() if k != "relic"}
    )

    enemies: dict[str, EnemySpec] = {}
    for path in sorted((root / "enemies").glob("*.yaml")):
        raw = _read(path)
        moves = {
            mid: Move(id=mid, **m) for mid, m in raw["moves"].items()
        }
        p = raw["pattern"]
        pattern = Pattern(
            kind=p["kind"],
            moves=tuple(p["moves"]),
            opener=p.get("opener"),
            once_per_fight=tuple(p.get("once_per_fight", ())),
        )
        enemies[raw["id"]] = EnemySpec(
            id=raw["id"],
            name=raw["name"],
            hp=(int(raw["hp"][0]), int(raw["hp"][1])),
            moves=moves,
            pattern=pattern,
            source=raw.get("source", ""),
        )

    enc = _read(root / "encounters.yaml")
    data = GameData(
        cards=cards,
        player=player,
        enemies=enemies,
        pools={k: tuple(v) for k, v in enc["pools"].items()},
        fights=tuple(enc["fights"]),
        sources={"encounters": enc.get("source", "")},
    )
    validate(data)
    return data


def validate(data: GameData) -> None:
    """Raises ValueError on the mistakes that would otherwise surface as an agent that
    mysteriously cannot learn one enemy."""
    for card in data.cards.values():
        if card.type not in {"attack", "skill"}:
            raise ValueError(f"card {card.id}: unknown type {card.type!r}")
        if card.type == "attack" and card.damage <= 0:
            raise ValueError(f"card {card.id}: attack with no damage")
    for cid in data.player.deck:
        if cid not in data.cards:
            raise ValueError(f"deck references unknown card {cid!r}")

    for e in data.enemies.values():
        lo, hi = e.hp
        if not 0 < lo <= hi:
            raise ValueError(f"enemy {e.id}: bad hp range {e.hp}")
        for m in e.moves.values():
            if m.type not in MOVE_TYPES:
                raise ValueError(f"enemy {e.id}: move {m.id} has unknown type {m.type!r}")
            if (m.type == "attack") != (m.damage > 0):
                raise ValueError(f"enemy {e.id}: move {m.id} damage does not match its type")
        p = e.pattern
        if p.kind not in PATTERN_KINDS:
            raise ValueError(f"enemy {e.id}: unknown pattern kind {p.kind!r}")
        if not p.moves:
            raise ValueError(f"enemy {e.id}: pattern has no moves")
        referenced = set(p.moves) | set(p.once_per_fight) | ({p.opener} if p.opener else set())
        unknown = referenced - set(e.moves)
        if unknown:
            raise ValueError(f"enemy {e.id}: pattern references unknown moves {sorted(unknown)}")
        if p.kind == "random_no_repeat" and len(p.moves) < 2:
            raise ValueError(f"enemy {e.id}: random_no_repeat needs at least two moves")

    for pool, members in data.pools.items():
        for eid in members:
            if eid not in data.enemies:
                raise ValueError(f"pool {pool!r} references unknown enemy {eid!r}")
    counts: dict[str, int] = {}
    for pool in data.fights:
        if pool not in data.pools:
            raise ValueError(f"fights references unknown pool {pool!r}")
        counts[pool] = counts.get(pool, 0) + 1
        if counts[pool] > len(data.pools[pool]):
            raise ValueError(f"pool {pool!r} is drawn more times than it has members")


def _read(path: Path) -> dict:
    with path.open() as f:
        return yaml.safe_load(f)
