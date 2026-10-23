from dataclasses import replace

import pytest

from minispire.data import Pattern, load_data, validate


def test_data_loads_and_validates():
    data = load_data()
    assert set(data.enemies) == {"nibbit", "shrinker_beetle", "fuzzy_wurm_crawler", "mawler"}
    assert sum(data.player.deck.values()) == 10
    for e in data.enemies.values():
        assert e.source, f"{e.id} has no source"
    for c in data.cards.values():
        assert c.source, f"{c.id} has no source"


def test_validate_rejects_unknown_move_in_pattern():
    data = load_data()
    bad = replace(data.enemies["nibbit"], pattern=Pattern(kind="cycle", moves=("butt", "nope")))
    with pytest.raises(ValueError, match="unknown moves"):
        validate(replace(data, enemies={**data.enemies, "nibbit": bad}))


def test_validate_rejects_overdrawn_pool():
    data = load_data()
    with pytest.raises(ValueError, match="more times"):
        validate(replace(data, fights=("hard", "hard")))
