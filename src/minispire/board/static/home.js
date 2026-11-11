// The landing page: the forest scene with the knight facing a few enemies, one board on which an
// agent plays run after run, and the whole enemy roster. All art comes from art.js.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const sprite = (kind, extra = "") =>
  `<figure class="${ART.FLOATS.has(kind) ? "floats" : ""} ${extra}" style="--h:${ART.HEIGHT[kind]}">${ART.SPRITES[kind]}</figure>`;

$("scene").innerHTML = ART.SCENE;
$("scene").querySelector("svg").setAttribute("preserveAspectRatio", "xMidYMid slice");
$("cast").innerHTML =
  `<div class="hero-side">${sprite("ironclad")}</div>` +
  `<div class="foe-side">${["nibbit", "shrinker_beetle", "flyconid", "mawler"].map((k) => sprite(k)).join("")}</div>`;

// ---------- the live board ----------

const AGENT = "greedy";
const EVAL_SEED_START = 100000;
const TURN_GAP = 700; // ms between the agent's turns
const NEXT_RUN_GAP = 5000; // ms a finished run stays on screen
const frame = $("live");
const send = (msg) => frame.contentWindow.postMessage(msg, location.origin);
let seed = 0;

function newRun() {
  seed = EVAL_SEED_START + Math.floor(Math.random() * 1000);
  send({ cmd: "rate", rate: 1.5 });
  send({ cmd: "new", seed, agent: AGENT });
}

function describe(r) {
  const hp = Math.max(r.state.player.hp, 0);
  if (r.done) return r.won ? `Seed ${seed}: cleared all three fights with ${hp} HP left.` : `Seed ${seed}: fell in fight ${r.fight + 1}.`;
  return `Seed ${seed}, fight ${r.fight + 1} of 3, turn ${r.turn}, ${hp} HP.`;
}

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
  if (e.data.evt === "ready") return newRun();
  if (e.data.evt !== "records") return;
  if (e.data.error) {
    $("live-status").textContent = "The board lost its connection. Reload the page to start it again.";
    return;
  }
  const r = e.data.records[e.data.records.length - 1];
  if (!r) return;
  $("live-status").textContent = describe(r);
  if (r.done) setTimeout(newRun, NEXT_RUN_GAP);
  else setTimeout(() => send({ cmd: "turn" }), TURN_GAP);
});
frame.src = "/board?embed=1&side=live&control=agent";

// ---------- the roster ----------

fetch("/api/meta")
  .then((res) => (res.ok ? res.json() : null))
  .then((meta) => {
    if (!meta) return;
    const kinds = Object.keys(meta.enemies).sort((a, b) => ART.HEIGHT[a] - ART.HEIGHT[b]);
    $("roster").innerHTML = kinds.map((k) => `<div class="beast">${sprite(k)}<span>${esc(meta.enemies[k].name)}</span></div>`).join("");
  });
