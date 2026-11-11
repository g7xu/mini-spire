// The versus page: two boards (each the normal board in embed mode, in an iframe) on one seed,
// kept in step a turn at a time, and a table of what each side got out of every turn.
//
// Left is you or an agent; right is an agent. When you play, the right agent plays each of its
// turns once you have ended the same turn, and catches up to the next fight once you get there.
// Agent against agent advances with Next turn / Auto. Both frames report their full record
// history after every move; everything below the boards is computed from those records.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const V = {
  meta: null,
  started: false,
  auto: false,
  sides: {
    left: { control: "human", agent: "greedy", h: [], pending: false, ready: null },
    right: { control: "agent", agent: "greedy", h: [], pending: false, ready: null },
  },
};
const L = V.sides.left;
const R = V.sides.right;

// ---------- frames ----------

function send(name, msg) {
  $(`frame-${name}`).contentWindow.postMessage(msg, location.origin);
}

function load(name) {
  const side = V.sides[name];
  side.h = [];
  side.pending = false;
  return new Promise((resolve) => {
    side.ready = resolve;
    $(`frame-${name}`).src = `/?embed=1&side=${name}&control=${side.control}&t=${Date.now()}`;
  });
}

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data || !e.data.evt) return;
  const name = e.data.side;
  const side = V.sides[name];
  if (!side || e.source !== $(`frame-${name}`).contentWindow) return;
  if (e.data.evt === "ready" && side.ready) {
    side.ready();
    side.ready = null;
  } else if (e.data.evt === "records") {
    side.h = e.data.records;
    side.pending = false;
    draw();
    sync();
  }
});

// ---------- keeping the two runs in step ----------

const last = (side) => side.h[side.h.length - 1];
const done = (side) => !!(last(side) && last(side).done);
// Where a run is: [fight, turn], with a finished run past every turn.
const key = (side) => {
  const r = last(side);
  return !r ? [-1, 0] : r.done ? [99, 0] : [r.fight, r.turn];
};
const before = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

function step(name) {
  const side = V.sides[name];
  if (side.pending || done(side)) return;
  side.pending = true;
  send(name, { cmd: "turn" });
  draw();
}

function sync() {
  if (!V.started || !last(L) || !last(R)) return;
  if (L.control === "human") {
    if (before(key(R), key(L))) step("right");
    return;
  }
  if (V.auto && !L.pending && !R.pending) {
    if (done(L) && done(R)) return setAuto(false);
    setTimeout(() => V.auto && nextTurn(), 350);
  }
}

// Agent against agent: the side that is behind plays a turn; level sides both play one.
function nextTurn() {
  if (L.pending || R.pending) return;
  const kl = key(L);
  const kr = key(R);
  if (!before(kr, kl)) step("left");
  if (!before(kl, kr)) step("right");
}

function setAuto(on) {
  V.auto = on;
  $("auto").classList.toggle("on", on);
  $("auto").textContent = on ? "Pause ❚❚" : "Auto ▶";
  if (on) sync();
}

async function start() {
  const leftVal = $("left").value;
  R.agent = $("right").value;
  L.control = leftVal === "you" ? "human" : "agent";
  // Your live game asks the right agent for its pick at every decision, for the comparison.
  L.agent = L.control === "human" ? R.agent : leftVal;
  V.started = false;
  setAuto(false);
  $("duel").hidden = L.control === "human";
  $("advise-wrap").hidden = L.control !== "human";
  $("name-left").textContent = L.control === "human" ? "You" : L.agent;
  $("name-right").textContent = R.agent;
  const seed = Math.max(0, parseInt($("seed").value || "0", 10) || 0);
  draw();
  await Promise.all([load("left"), load("right")]);
  V.started = true;
  send("left", { cmd: "new", seed, agent: L.agent, advise: L.control === "human" && $("advise").checked });
  send("right", { cmd: "new", seed, agent: R.agent });
}

// ---------- what each turn did ----------

const enemyName = (kind) => V.meta.enemies[kind].name;
const cardName = (cid) => V.meta.cards[cid].name;
const describe = (rec, i) => {
  const a = rec.actions[i];
  if (a.end) return "End turn";
  const name = cardName(rec.state.player.hand[a.hand_index]);
  return a.target === null ? name : `${name} on ${enemyName(rec.state.enemies[a.target].kind)}`;
};

// One row per (fight, turn): the cards played, damage dealt to enemy HP, block gained, HP lost
// (including the enemies' turn that follows), and where a human's pick differs from the agent's.
function turnRows(side) {
  const rows = new Map();
  const h = side.h;
  for (let k = 0; k < h.length; k++) {
    const r = h[k];
    const id = `${r.fight}|${r.turn}`;
    if (!rows.has(id)) rows.set(id, { fight: r.fight, turn: r.turn, plays: [], dealt: 0, block: 0, hpStart: r.state.player.hp, hpEnd: r.state.player.hp, over: false });
    const row = rows.get(id);
    const next = h[k + 1];
    const ai = r.taken;
    if (!next || ai === null || ai === undefined) continue;
    const a = r.actions[ai];
    const differs = side.control === "human" && r.suggestion !== null && r.suggestion !== undefined && r.legal[ai] !== r.legal[r.suggestion];
    const would = differs ? `${R.agent} would play ${describe(r, r.suggestion)}` : "";
    if (a.end) {
      if (differs) row.plays.push({ name: "End turn", type: "end", differs, would });
      row.hpEnd = next.state.player.hp;
      row.over = true;
      continue;
    }
    const cid = r.state.player.hand[a.hand_index];
    const multi = r.state.enemies.filter((e) => e.hp > 0).length > 1;
    const target = a.target !== null && multi ? ` → ${enemyName(r.state.enemies[a.target].kind)}` : "";
    row.plays.push({ name: cardName(cid) + target, type: V.meta.cards[cid].type, differs, would });
    if (next.fight === r.fight) {
      r.state.enemies.forEach((pe, i) => {
        const ce = next.state.enemies[i];
        if (pe.hp > 0 && ce) row.dealt += Math.max(0, pe.hp - Math.max(ce.hp, 0));
      });
      row.block += Math.max(0, next.state.player.block - r.state.player.block);
      if (next.done) row.over = true;
    } else {
      // The record after a fight's last kill is the next fight; the kill took the target's HP.
      if (a.target !== null) row.dealt += Math.max(0, r.state.enemies[a.target].hp);
      row.over = true;
    }
  }
  return [...rows.values()];
}

function fightTotals(rows, f) {
  const rs = rows.filter((r) => r.fight === f);
  return {
    turns: rs.length,
    dealt: rs.reduce((t, r) => t + r.dealt, 0),
    block: rs.reduce((t, r) => t + r.block, 0),
    lost: rs.reduce((t, r) => t + Math.max(0, r.hpStart - Math.max(r.hpEnd, 0)), 0),
  };
}

// ---------- drawing ----------

const better = (a, b, higher) => (a === null || b === null || a === b ? ["", ""] : (a > b) === higher ? ["better", ""] : ["", "better"]);

function chips(plays) {
  if (!plays.length) return `<span class="muted">—</span>`;
  return `<div class="chips">${plays.map((p) => `<span class="chip ${p.type} ${p.differs ? "differs" : ""}" ${p.would ? `title="${esc(p.would)}"` : ""}>${esc(p.name)}</span>`).join("")}</div>`;
}

function status(side) {
  const r = last(side);
  if (!r) return "loading…";
  const p = r.state.player;
  if (r.done) return r.won ? `cleared with ${Math.max(p.hp, 0)} HP` : `died in fight ${r.fight + 1}`;
  return `HP ${p.hp}/${p.max_hp} · fight ${r.fight + 1}/${V.meta.fights} · turn ${r.turn}${side.pending ? " · playing…" : ""}`;
}

function draw() {
  if (!V.meta) return;
  for (const name of ["left", "right"]) {
    $(`stat-${name}`).textContent = status(V.sides[name]);
    $(`side-${name}`).classList.toggle("acting", V.sides[name].pending);
  }
  if (!last(L) || !last(R)) {
    $("summary").innerHTML = "";
    $("fights").innerHTML = "";
    $("agreement").hidden = true;
    return;
  }
  const lr = turnRows(L);
  const rr = turnRows(R);
  const nl = L.control === "human" ? "You" : L.agent;
  const nr = R.agent;

  // Agreement with the agent, over every decision you made.
  if (L.control === "human") {
    const picks = L.h.filter((r) => r.taken !== null && r.taken !== undefined && r.suggestion !== null && r.suggestion !== undefined);
    const same = picks.filter((r) => r.legal[r.taken] === r.legal[r.suggestion]).length;
    $("agreement").hidden = !picks.length;
    $("agreement").innerHTML = `Your picks matched ${esc(nr)}'s on <b>${same} of ${picks.length}</b> decisions (${picks.length ? Math.round((100 * same) / picks.length) : 0}%). Underlined cards are where ${esc(nr)} would have done something else in your exact position; hover one to see what.`;
  } else $("agreement").hidden = true;

  // Run summary.
  const fights = Math.max(last(L).fight, last(R).fight) + 1;
  const sum = (side, rows) => {
    const r = last(side);
    // A fight this side never reached has no numbers (null), not zeros.
    const per = [...Array(fights).keys()].map((f) => (f <= r.fight ? fightTotals(rows, f) : null));
    const reached = per.filter(Boolean);
    return {
      done: r.done,
      cleared: r.done ? (r.won ? 1 : 0) : null,
      hp: Math.max(r.state.player.hp, 0),
      fightsWon: r.results.length - (r.done && !r.won ? 1 : 0),
      dealt: reached.reduce((t, x) => t + x.dealt, 0),
      block: reached.reduce((t, x) => t + x.block, 0),
      lost: per.map((x) => (x ? x.lost : null)),
      turns: per.map((x) => (x ? x.turns : null)),
    };
  };
  const a = sum(L, lr);
  const b = sum(R, rr);
  let verdict = "";
  if (a.done && b.done) {
    const order = (x) => [x.cleared, x.hp, -x.turns.reduce((t, n) => t + n, 0)];
    const oa = order(a);
    const ob = order(b);
    const cmp = oa.findIndex((v, i) => v !== ob[i]);
    verdict = cmp < 0 ? "A draw." : `${esc(oa[cmp] > ob[cmp] ? nl : nr)} ${nl === "You" && oa[cmp] > ob[cmp] ? "win" : "wins"}${cmp === 0 ? ": a clear beats a loss." : cmp === 1 ? " on final HP." : " on fewer turns."}`;
  }
  const row = (label, x, y, higher, fmt = (v) => v, compare = true) => {
    const [ca, cb] = compare ? better(x, y, higher) : ["", ""];
    const show = (v, side) => (v !== null ? fmt(v) : done(side) ? "—" : "…");
    return `<tr><td>${label}</td><td class="num ${ca}">${show(x, L)}</td><td class="num ${cb}">${show(y, R)}</td></tr>`;
  };
  const perFight = [...Array(fights).keys()].map((f) => row(`Fight ${f + 1}: HP lost`, a.lost[f] ?? null, b.lost[f] ?? null, false)).join("");
  // Fewer turns is only better once both sides have finished that fight.
  const over = (side, f) => last(side).fight > f || last(side).done;
  const turnsRow = [...Array(fights).keys()]
    .map((f) => row(`Fight ${f + 1}: turns`, a.turns[f] ?? null, b.turns[f] ?? null, false, String, over(L, f) && over(R, f)))
    .join("");
  $("summary").innerHTML =
    (verdict ? `<p class="winner">${verdict}</p>` : "") +
    `<table><thead><tr><th></th><th class="num">${esc(nl)}</th><th class="num">${esc(nr)}</th></tr></thead><tbody>` +
    row("Cleared the run", a.cleared, b.cleared, true, (v) => (v ? "yes" : "no")) +
    row(a.done && b.done ? "Final HP" : "HP now", a.hp, b.hp, true) +
    row("Fights won", a.fightsWon, b.fightsWon, true) +
    perFight +
    turnsRow +
    row("Damage dealt", a.dealt, b.dealt, true) +
    row("Block gained", a.block, b.block, true) +
    `</tbody></table>`;

  // Turn by turn, one table per fight, newest fight first.
  const enc = (f) => (last(L).fight >= f ? L : R).h.find((r) => r.fight === f).encounter;
  const tables = [];
  for (let f = fights - 1; f >= 0; f--) {
    const ls = lr.filter((r) => r.fight === f);
    const rs = rr.filter((r) => r.fight === f);
    const n = Math.max(ls.length, rs.length);
    const body = [];
    for (let t = 0; t < n; t++) {
      const x = ls[t];
      const y = rs[t];
      const lost = (r) => (r && r.over ? Math.max(0, r.hpStart - Math.max(r.hpEnd, 0)) : null);
      const [da, db] = x && y && x.over && y.over ? better(x.dealt, y.dealt, true) : ["", ""];
      const [la, lb] = x && y && x.over && y.over ? better(lost(x), lost(y), false) : ["", ""];
      const cells = (r, cd, cl) =>
        r
          ? `<td class="split">${chips(r.plays)}</td><td class="num ${cd}">${r.dealt}</td><td class="num">${r.block}</td><td class="num ${cl}">${lost(r) ?? "…"}</td>`
          : `<td class="split muted" colspan="4">${t === 0 ? "" : "fight over"}</td>`;
      body.push(`<tr><td class="num">${t + 1}</td>${cells(x, da, la)}${cells(y, db, lb)}</tr>`);
    }
    const tl = fightTotals(lr, f);
    const tr = fightTotals(rr, f);
    const foot = (x) => `<td class="split">${x.turns} turns</td><td class="num">${x.dealt}</td><td class="num">${x.block}</td><td class="num">${x.lost}</td>`;
    tables.push(
      `<div class="vs-fight"><h3>Fight ${f + 1}: ${esc(V.meta.encounters[enc(f)].name)}<small>same enemies and HP on both sides</small></h3>` +
        `<table><thead><tr><th class="num">Turn</th><th class="split">${esc(nl)} played</th><th class="num">Dmg</th><th class="num">Block</th><th class="num">HP lost</th>` +
        `<th class="split">${esc(nr)} played</th><th class="num">Dmg</th><th class="num">Block</th><th class="num">HP lost</th></tr></thead>` +
        `<tbody>${body.join("")}</tbody><tfoot><tr><td></td>${foot(tl)}${foot(tr)}</tr></tfoot></table></div>`
    );
  }
  $("fights").innerHTML = tables.join("");
}

// ---------- wiring ----------

async function main() {
  const res = await fetch("/api/meta");
  if (res.status === 401) {
    location.href = "/login";
    return;
  }
  V.meta = await res.json();
  const agents = V.meta.agents;
  $("left").innerHTML = `<option value="you">You</option>` + agents.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join("");
  $("right").innerHTML = agents.map((a) => `<option value="${esc(a)}" ${a === "greedy" ? "selected" : ""}>${esc(a)}</option>`).join("");
  $("start").addEventListener("click", start);
  $("advise").addEventListener("change", (e) => V.started && send("left", { cmd: "advise", on: e.target.checked }));
  $("next-turn").addEventListener("click", () => (setAuto(false), nextTurn()));
  $("auto").addEventListener("click", () => setAuto(!V.auto));
  start();
}

main();
