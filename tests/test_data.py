from dataclasses import replace

import pytest

from minispire.data import Choice, Encounter, load_data, validate


def test_data_loads_and_validates():
    data = load_data()
    assert len(data.enemies) == 21
    assert len(data.encounters) == 16
    assert sum(data.player.deck.values()) == 10
    for e in data.enemies.values():
        assert e.source, f"{e.id} has no source"
    for c in data.cards.values():
        assert c.source, f"{c.id} has no source"


def test_validate_rejects_unknown_move_in_pattern():
    data = load_data()
    nib = data.enemies["nibbit"]
    bad_next = {**nib.pattern.next, "butt": Choice((("nope", 1.0),))}
    bad = replace(nib, pattern=replace(nib.pattern, next=bad_next))
    with pytest.raises(ValueError, match="unknown moves"):
        validate(replace(data, enemies={**data.enemies, "nibbit": bad}))


def test_validate_rejects_unknown_summon():
    data = load_data()
    fog = data.enemies["fogmog"]
    moves = {**fog.moves, "illusory_spores": replace(fog.moves["illusory_spores"], summon="ghost")}
    with pytest.raises(ValueError, match="summons unknown"):
        validate(replace(data, enemies={**data.enemies, "fogmog": replace(fog, moves=moves)}))


def test_validate_rejects_an_encounter_over_the_limit():
    data = load_data()
    five = Encounter(
        "big", "Big", "normal", tuple({"enemy": "twig_slime_s", "opener": None} for _ in range(5))
    )
    with pytest.raises(ValueError, match="limit"):
        validate(replace(data, encounters={**data.encounters, "big": five}))


def test_validate_rejects_overdrawn_pool():
    data = load_data()
    with pytest.raises(ValueError, match="more times"):
        validate(replace(data, fights=("weak",) * 5))
