"""Status effects, status cards, summons, illusions and minions."""

from dataclasses import replace

from minispire.engine.combat import incoming_damage, legal_actions, step
from minispire.engine.state import EndTurn, PlayCard
from tests.conftest import idx


def test_frail_cuts_defend_to_3(data, make_state, rng):
    s = make_state(frail=1)
    s = step(data, s, PlayCard(idx(s, "defend")), rng)
    assert s.player.block == 3


def test_frail_lasts_its_stacks_in_player_turns(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("tracker_raider")], hand=(), draw=("defend",) * 10)
    s = step(data, s, EndTurn(), rng)  # Track: 2 Frail
    assert s.player.frail == 2
    s = step(data, s, EndTurn(), rng)
    assert s.player.frail == 1
    s = step(data, s, EndTurn(), rng)
    assert s.player.frail == 0


def test_weak_reduces_attacks_by_a_quarter(data, make_state, rng):
    s = make_state(weak=1)
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 50 - 4  # floor(6 * 0.75)


def test_artifact_negates_bashs_vulnerable(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("cubex_construct", 65)])
    s = step(data, s, PlayCard(idx(s, "bash"), 0), rng)
    e = s.enemies[0]
    assert e.hp == 57 and e.vulnerable == 0 and e.artifact == 0
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 51  # no Vulnerable bonus


def test_slippery_turns_a_hit_into_1_once(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("inklet", 15)])
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 14 and s.enemies[0].slippery == 0
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 8


def test_slippery_survives_a_fully_blocked_hit(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("inklet", 15, block=6)])
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert s.enemies[0].hp == 15 and s.enemies[0].slippery == 1


def test_constrict_stacks_hits_through_block_and_stops_with_its_source(
    data, make_state, make_enemy, rng
):
    strangler = make_enemy("slithering_strangler", 54)
    s = make_state(enemies=[strangler], hand=(), draw=("defend",) * 10)
    s = step(data, s, EndTurn(), rng)  # Constrict 3
    assert s.player.constrict_total == 3
    assert incoming_damage(data, s) >= 3
    hp = s.player.hp
    s = replace(s, player=replace(s.player, block=2))
    s = step(data, s, EndTurn(), rng)  # end of turn: 3 Constrict vs 2 block, then an attack
    assert s.player.hp <= hp - 1
    s = replace(s, player=replace(s.player, constrict=((0, 3),)))
    s = step(data, s, EndTurn(), rng) if s.enemies[0].intent != "constrict" else s
    s = replace(s, enemies=(replace(s.enemies[0], intent="constrict"),))
    s = step(data, s, EndTurn(), rng)
    assert s.player.constrict_total == 6
    # killing the Strangler removes its Constrict
    s = replace(
        s,
        enemies=(replace(s.enemies[0], hp=1, block=0),),
        player=replace(s.player, hand=("strike",), energy=1),
    )
    s = step(data, s, PlayCard(0, 0), rng)
    assert s.won and s.player.constrict == ()


def test_tangled_makes_attacks_cost_one_more(data, make_state, rng):
    s = make_state(tangled=1, energy=1, hand=("strike", "bash", "defend"))
    plays = {s.player.hand[a.hand_index] for a in legal_actions(data, s) if isinstance(a, PlayCard)}
    assert plays == {"defend"}  # Strike costs 2, Bash 3


def test_vine_shambler_tangles_on_grasping_vines(data, make_state, make_enemy, rng):
    e = make_enemy("vine_shambler", 61, opener="grasping_vines")
    s = make_state(enemies=[e], hand=(), draw=("strike",) * 10)
    s = step(data, s, EndTurn(), rng)
    assert s.player.tangled == 1
    assert not any(isinstance(a, PlayCard) for a in legal_actions(data, s)) or s.player.energy >= 2
    s = step(data, s, EndTurn(), rng)
    assert s.player.tangled == 0


def test_slimed_draws_and_exhausts(data, make_state, rng):
    s = make_state(hand=("slimed",), draw=("strike",))
    s = step(data, s, PlayCard(0), rng)
    p = s.player
    assert p.hand == ("strike",) and p.exhaust == ("slimed",) and p.energy == 2


def test_slime_shuffles_slimed_into_discard(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("leaf_slime_m", 33)], hand=(), draw=("defend",) * 10)
    s = step(data, s, EndTurn(), rng)  # Sticky Shot: 2 Slimed
    assert s.player.discard.count("slimed") == 2


def test_dazed_is_unplayable_and_exhausts_at_end_of_turn(data, make_state, rng):
    s = make_state(hand=("dazed", "strike"), draw=("defend",) * 5)
    assert not any(
        isinstance(a, PlayCard) and s.player.hand[a.hand_index] == "dazed"
        for a in legal_actions(data, s)
    )
    s = step(data, s, EndTurn(), rng)
    assert s.player.exhaust == ("dazed",)
    assert "dazed" not in s.player.discard


def test_fogmog_summons_an_eye_that_acts_from_the_next_round(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("fogmog", 74)], hand=(), draw=("defend",) * 10)
    s = step(data, s, EndTurn(), rng)  # Illusory Spores
    assert [e.kind for e in s.enemies] == ["fogmog", "eye_with_teeth"]
    assert "dazed" not in s.player.discard
    s = step(data, s, EndTurn(), rng)  # Eye: Distract
    assert s.player.discard.count("dazed") == 3


def test_eye_revives_a_round_later_and_the_fight_ends_with_fogmog(
    data, make_state, make_enemy, rng
):
    eye = make_enemy("eye_with_teeth", 6)
    s = make_state(enemies=[make_enemy("fogmog", 74, opener="thwack"), eye], draw=("defend",) * 10)
    s = step(data, s, PlayCard(idx(s, "strike"), 1), rng)
    assert not s.enemies[1].alive and not s.won  # a minion's death does not end the fight
    s = step(data, s, EndTurn(), rng)  # round of death: the Eye skips its action
    assert not s.enemies[1].alive and "dazed" not in s.player.discard
    s = step(data, s, EndTurn(), rng)  # next round: revives at full HP and acts
    assert s.enemies[1].hp == 6 and s.player.discard.count("dazed") == 3
    s = replace(
        s,
        enemies=(replace(s.enemies[0], hp=1, block=0), s.enemies[1]),
        player=replace(s.player, hand=("strike",), energy=1),
    )
    s = step(data, s, PlayCard(0, 0), rng)
    assert s.won  # the Eye is still up, but it is a minion


def test_two_enemies_act_in_slot_order_and_both_hit(data, make_state, make_enemy, rng):
    a = make_enemy("assassin_raider", 20)
    b = make_enemy("crossbow_raider", 20)
    s = make_state(enemies=[a, b], hand=())
    assert incoming_damage(data, s) == 10  # Killshot 10, Reload is a block
    s = step(data, s, EndTurn(), rng)
    assert s.player.hp == 70 and s.enemies[1].block == 3
    assert incoming_damage(data, s) == 24  # Killshot 10 + Fire! 14


def test_killing_one_enemy_leaves_the_fight_running(data, make_state, make_enemy, rng):
    s = make_state(enemies=[make_enemy("twig_slime_s", 6), make_enemy("leaf_slime_s", 12)])
    s = step(data, s, PlayCard(idx(s, "strike"), 0), rng)
    assert not s.enemies[0].alive and not s.done
    targets = {
        a.target for a in legal_actions(data, s) if isinstance(a, PlayCard) and a.target is not None
    }
    assert targets == {1}
