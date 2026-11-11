"""Immutable game state. Every transition returns a new object; nothing here is mutated."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Creature:
    hp: int
    max_hp: int
    block: int = 0
    strength: int = 0
    vulnerable: int = 0
    weak: int = 0

    @property
    def alive(self) -> bool:
        return self.hp > 0


@dataclass(frozen=True)
class Player(Creature):
    energy: int = 0
    # Piles are multisets: a sorted tuple, so equal states compare equal and the hidden
    # draw order never leaks into the state. Drawing samples uniformly at draw time.
    hand: tuple[str, ...] = ()
    draw: tuple[str, ...] = ()
    discard: tuple[str, ...] = ()
    exhaust: tuple[str, ...] = ()
    frail: int = 0
    tangled: int = 0
    # Slot of the enemy whose Shrink is on the player; None when unshrunk.
    shrink_from: int | None = None
    # (source slot, stacks), one entry per Constrict source; damage stops when the source dies.
    constrict: tuple[tuple[int, int], ...] = ()

    @property
    def shrink(self) -> bool:
        return self.shrink_from is not None

    @property
    def constrict_total(self) -> int:
        return sum(n for _, n in self.constrict)


@dataclass(frozen=True)
class Enemy(Creature):
    kind: str = ""
    intent: str = ""
    # Moves already taken this fight, oldest first. The intent rule reads the last one.
    history: tuple[str, ...] = ()
    artifact: int = 0
    slippery: int = 0
    minion: bool = False
    illusion: bool = False
    # Round in which an illusion was killed; it skips that round's action and revives on the
    # next. None while it is up.
    down_since: int | None = None


@dataclass(frozen=True)
class SlotRoll:
    """One enemy of a fight as rolled at run start: who it is, its HP, its slot opener."""

    kind: str
    hp: int
    opener: str | None = None


@dataclass(frozen=True)
class CombatState:
    player: Player
    enemies: tuple[Enemy, ...]
    turn: int = 1

    @property
    def won(self) -> bool:
        return not any(e.alive for e in self.enemies if not e.minion)

    @property
    def lost(self) -> bool:
        return not self.player.alive

    @property
    def done(self) -> bool:
        return self.won or self.lost


@dataclass(frozen=True)
class PlayCard:
    hand_index: int
    target: int | None = None


@dataclass(frozen=True)
class EndTurn:
    pass


Action = PlayCard | EndTurn


@dataclass(frozen=True)
class FightResult:
    encounter: str
    hp_lost: int
    turns: int


@dataclass(frozen=True)
class RunState:
    encounters: tuple[str, ...]
    combat: CombatState
    # Every fight's enemies, rolled up front in `new_run` so play never changes them.
    lineups: tuple[tuple[SlotRoll, ...], ...] = ()
    fight_index: int = 0
    hp_at_fight_start: int = 0
    results: tuple[FightResult, ...] = ()
    done: bool = False
    won: bool = False
