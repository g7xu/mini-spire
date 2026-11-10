"""Loads and validates the YAML under data/. The engine has no numbers of its own."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

CARD_TYPES = {"attack", "skill", "status"}
MOVE_TYPES = {"attack", "defend", "buff", "debuff", "status", "summon"}
POWERS = {"slippery", "artifact", "illusion", "minion"}
MAX_ENEMIES = 4


@dataclass(frozen=True)
class CardSpec:
    id: str
    name: str
    type: str
    cost: int
    damage: int = 0
    block: int = 0
    vulnerable: int = 0
    draw: int = 0
    exhaust: bool = False
    unplayable: bool = False
    ethereal: bool = False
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
    weak: int = 0
    frail: int = 0
    constrict: int = 0
    tangled: int = 0
    shrink: bool = False
    add_cards: tuple[tuple[str, int], ...] = ()
    summon: str | None = None


@dataclass(frozen=True)
class Choice:
    """One move (a single entry) or a weighted pick among several."""

    weights: tuple[tuple[str, float], ...]

    @property
    def moves(self) -> tuple[str, ...]:
        return tuple(m for m, _ in self.weights)


@dataclass(frozen=True)
class Pattern:
    start: Choice
    next: dict[str, Choice]
    no_repeat: frozenset[str] = frozenset()
    once_per_fight: frozenset[str] = frozenset()


@dataclass(frozen=True)
class EnemySpec:
    id: str
    name: str
    hp: tuple[int, int]
    moves: dict[str, Move]
    pattern: Pattern
    slippery: int = 0
    artifact: int = 0
    illusion: bool = False
    minion: bool = False
    source: str = ""


@dataclass(frozen=True)
class Encounter:
    id: str
    name: str
    pool: str
    # Normalized entries: {"enemy": id, "opener": move | None}, {"one_of": [[entry...]...]},
    # or {"sample": [id...], "k": n}. Expanded with an rng when the fight starts.
    enemies: tuple[dict, ...]


@dataclass(frozen=True)
class GameData:
    cards: dict[str, CardSpec]
    player: PlayerSpec
    enemies: dict[str, EnemySpec]
    encounters: dict[str, Encounter]
    fights: tuple[str, ...]
    sources: dict[str, str] = field(default_factory=dict)

    @property
    def pools(self) -> dict[str, tuple[str, ...]]:
        out: dict[str, list[str]] = {}
        for enc in self.encounters.values():
            out.setdefault(enc.pool, []).append(enc.id)
        return {k: tuple(v) for k, v in out.items()}


def load_data(root: Path = DATA_DIR) -> GameData:
    cards_doc = _read(root / "cards.yaml")
    cards = {cid: CardSpec(id=cid, **raw) for cid, raw in cards_doc["cards"].items()}
    player = PlayerSpec(**{k: v for k, v in cards_doc["player"].items() if k != "relic"})

    enemies: dict[str, EnemySpec] = {}
    for path in sorted((root / "enemies").glob("*.yaml")):
        raw = _read(path)
        moves = {mid: _move(mid, m) for mid, m in raw["moves"].items()}
        powers = raw.get("powers", {}) or {}
        unknown = set(powers) - POWERS
        if unknown:
            raise ValueError(f"enemy {raw['id']}: unknown powers {sorted(unknown)}")
        enemies[raw["id"]] = EnemySpec(
            id=raw["id"],
            name=raw["name"],
            hp=(int(raw["hp"][0]), int(raw["hp"][1])),
            moves=moves,
            pattern=_pattern(raw["pattern"], moves),
            source=raw.get("source", ""),
            **powers,
        )

    enc_doc = _read(root / "encounters.yaml")
    encounters = {
        eid: Encounter(
            id=eid,
            name=raw["name"],
            pool=raw["pool"],
            enemies=tuple(_entry(e) for e in raw["enemies"]),
        )
        for eid, raw in enc_doc["encounters"].items()
    }
    data = GameData(
        cards=cards,
        player=player,
        enemies=enemies,
        encounters=encounters,
        fights=tuple(enc_doc["fights"]),
        sources={"encounters": enc_doc.get("source", "")},
    )
    validate(data)
    return data


def _move(mid: str, raw: dict) -> Move:
    raw = dict(raw)
    raw["add_cards"] = tuple(sorted((raw.get("add_cards") or {}).items()))
    return Move(id=mid, **raw)


def _choice(raw) -> Choice:
    if isinstance(raw, str):
        return Choice(((raw, 1.0),))
    return Choice(tuple((m, float(w)) for m, w in raw["pick"].items()))


def _pattern(raw: dict, moves: dict[str, Move]) -> Pattern:
    no_repeat = raw.get("no_repeat", ())
    if no_repeat is True:
        no_repeat = tuple(moves)
    return Pattern(
        start=_choice(raw["start"]),
        next={m: _choice(c) for m, c in raw["next"].items()},
        no_repeat=frozenset(no_repeat or ()),
        once_per_fight=frozenset(raw.get("once_per_fight", ())),
    )


def _entry(raw) -> dict:
    if isinstance(raw, str):
        return {"enemy": raw, "opener": None}
    if "enemy" in raw:
        return {"enemy": raw["enemy"], "opener": raw.get("opener")}
    if "one_of" in raw:
        alts = [alt if isinstance(alt, list) else [alt] for alt in raw["one_of"]]
        return {"one_of": [[_entry(e) for e in alt] for alt in alts]}
    if "sample" in raw:
        return {"sample": list(raw["sample"]), "k": int(raw["k"])}
    raise ValueError(f"bad encounter entry {raw!r}")


def _sizes(entries) -> tuple[int, int]:
    """Smallest and largest number of enemies an entry list can expand to."""
    lo = hi = 0
    for e in entries:
        if "enemy" in e:
            lo, hi = lo + 1, hi + 1
        elif "sample" in e:
            lo, hi = lo + e["k"], hi + e["k"]
        else:
            sizes = [_sizes(alt) for alt in e["one_of"]]
            lo += min(s[0] for s in sizes)
            hi += max(s[1] for s in sizes)
    return lo, hi


def _enemy_refs(entries):
    for e in entries:
        if "enemy" in e:
            yield e["enemy"], e["opener"]
        elif "sample" in e:
            for eid in e["sample"]:
                yield eid, None
        else:
            for alt in e["one_of"]:
                yield from _enemy_refs(alt)


def validate(data: GameData) -> None:
    """Raises ValueError on the mistakes that would otherwise surface as an agent that
    mysteriously cannot learn one enemy."""
    for card in data.cards.values():
        if card.type not in CARD_TYPES:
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
            for cid, _ in m.add_cards:
                if cid not in data.cards:
                    raise ValueError(f"enemy {e.id}: move {m.id} adds unknown card {cid!r}")
            if m.summon is not None and m.summon not in data.enemies:
                raise ValueError(f"enemy {e.id}: move {m.id} summons unknown enemy {m.summon!r}")
        p = e.pattern
        referenced = set(p.start.moves) | set(p.no_repeat) | set(p.once_per_fight)
        for src, choice in p.next.items():
            referenced |= {src} | set(choice.moves)
            if any(w <= 0 for _, w in choice.weights):
                raise ValueError(f"enemy {e.id}: non-positive weight after {src!r}")
        unknown = referenced - set(e.moves)
        if unknown:
            raise ValueError(f"enemy {e.id}: pattern references unknown moves {sorted(unknown)}")
        missing = set(e.moves) - set(p.next)
        if missing:
            raise ValueError(f"enemy {e.id}: no next move after {sorted(missing)}")

    for enc in data.encounters.values():
        for eid, opener in _enemy_refs(enc.enemies):
            if eid not in data.enemies:
                raise ValueError(f"encounter {enc.id}: unknown enemy {eid!r}")
            if opener is not None and opener not in data.enemies[eid].moves:
                raise ValueError(f"encounter {enc.id}: {eid} has no move {opener!r}")
        for e in enc.enemies:
            if "sample" in e and e["k"] > len(set(e["sample"])):
                raise ValueError(f"encounter {enc.id}: sample of {e['k']} from fewer members")
        _, hi = _sizes(enc.enemies)
        if hi > MAX_ENEMIES:
            raise ValueError(f"encounter {enc.id}: up to {hi} enemies, limit {MAX_ENEMIES}")

    pools = data.pools
    counts: dict[str, int] = {}
    for pool in data.fights:
        if pool not in pools:
            raise ValueError(f"fights references unknown pool {pool!r}")
        counts[pool] = counts.get(pool, 0) + 1
        if counts[pool] > len(pools[pool]):
            raise ValueError(f"pool {pool!r} is drawn more times than it has members")


def _read(path: Path) -> dict:
    with path.open() as f:
        return yaml.safe_load(f)
