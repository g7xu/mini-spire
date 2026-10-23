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
    # Index of the enemy whose Shrink is on the player; None when unshrunk.
    shrink_from: int | None = None

    @property
    def shrink(self) -> bool:
        return self.shrink_from is not None


@dataclass(frozen=True)
class Enemy(Creature):
    kind: str = ""
    intent: str = ""
    # Moves already taken this fight, oldest first. The intent rule reads this.
    history: tuple[str, ...] = ()


@dataclass(frozen=True)
class CombatState:
    player: Player
    enemies: tuple[Enemy, ...]
    turn: int = 1

    @property
    def won(self) -> bool:
        return not any(e.alive for e in self.enemies)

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
    fight_index: int = 0
    hp_at_fight_start: int = 0
    results: tuple[FightResult, ...] = ()
    done: bool = False
    won: bool = False
