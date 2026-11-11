// Effects on the stage: every animation the board plays between two decision records. The
// stage stays a function of one record; these only move clones and overlays in the #fx layer
// (and nudge elements with the Web Animations API), so skipping them never changes what ends
// up drawn. Coordinates are stage pixels (960 x 640), whatever the stage is scaled to.

const FX = (() => {
  const running = new Set();
  let generation = 0; // bumped by skip(): pending waits resolve at once
  const state = { rate: 1, off: false };

  const reduced = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const enabled = () => !state.off && !reduced();
  const layer = () => document.getElementById("fx");
  const stage = () => document.getElementById("stage");
  const scale = () => parseFloat(getComputedStyle(stage()).getPropertyValue("--s")) || 1;

  // An element's box in stage pixels.
  const box = (el) => {
    const s = stage().getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const k = scale();
    const x = (r.left - s.left) / k;
    const y = (r.top - s.top) / k;
    const w = r.width / k;
    const h = r.height / k;
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
  };
  const toStage = (clientX, clientY) => {
    const s = stage().getBoundingClientRect();
    const k = scale();
    return { x: (clientX - s.left) / k, y: (clientY - s.top) / k };
  };

  const ms = (t) => t / state.rate;

  // element.animate, tracked so skip() can finish it; resolves when done or skipped.
  const anim = (el, frames, opts) => {
    if (!enabled() || !el) return Promise.resolve();
    const duration = ms(opts.duration || 300);
    const delay = ms(opts.delay || 0);
    const a = el.animate(frames, { fill: "forwards", easing: "ease-out", ...opts, duration, delay });
    running.add(a);
    // A page that is not painting (a background tab) never advances its animations; finish
    // them on a timer so the game cannot stall waiting for a frame.
    const watchdog = new Promise((res) =>
      setTimeout(() => {
        if (a.playState !== "finished") {
          try {
            a.finish();
          } catch {
            a.cancel();
          }
        }
        res();
      }, duration + delay + 400)
    );
    return Promise.race([a.finished.catch(() => {}), watchdog]).finally(() => running.delete(a));
  };
  const sleep = (t) => {
    if (!enabled()) return Promise.resolve();
    const g = generation;
    return new Promise((res) => {
      const id = setTimeout(res, ms(t));
      const check = setInterval(() => {
        if (g !== generation) {
          clearTimeout(id);
          clearInterval(check);
          res();
        }
      }, 30);
      setTimeout(() => clearInterval(check), ms(t) + 40);
    });
  };
  const add = (html, x, y) => {
    const t = document.createElement("template");
    t.innerHTML = html.trim();
    const el = t.content.firstChild;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    layer().appendChild(el);
    return el;
  };
  const gone = (el) => el && el.remove();

  // A number or word that pops out of a creature and drifts up.
  const float = (x, y, text, cls = "dmg", { dx = 0, delay = 0 } = {}) => {
    if (!enabled()) return Promise.resolve();
    const el = add(`<div class="float ${cls}"></div>`, x, y);
    el.textContent = text;
    const drift = dx || (Math.random() - 0.5) * 40;
    return anim(
      el,
      [
        { transform: "translate(-50%, -50%) scale(.3)", opacity: 0 },
        { transform: "translate(-50%, -80%) scale(1.25)", opacity: 1, offset: 0.15 },
        { transform: `translate(calc(-50% + ${drift * 0.6}px), -120%) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${drift}px), -220%) scale(.9)`, opacity: 0 },
      ],
      { duration: 1000, delay, easing: "cubic-bezier(.2,.7,.3,1)" }
    ).then(() => gone(el));
  };

  const shake = (el, power = 10) =>
    anim(
      el,
      [{ transform: "none" }, { transform: `translateX(${power}px)` }, { transform: `translateX(${-power * 0.8}px)` }, { transform: `translateX(${power * 0.5}px)` }, { transform: "none" }],
      { duration: 280, fill: "none" }
    );
  const flash = (el) => anim(el, [{ filter: "none" }, { filter: "brightness(2.2) saturate(0)" }, { filter: "brightness(1.2) sepia(1) saturate(5) hue-rotate(-40deg)" }, { filter: "none" }], { duration: 300, fill: "none" });
  const lunge = (el, dx) =>
    anim(el, [{ transform: "none" }, { transform: `translateX(${-dx * 0.2}px)`, offset: 0.25 }, { transform: `translateX(${dx}px)`, offset: 0.5 }, { transform: "none" }], { duration: 380, fill: "none", easing: "ease-in-out" });
  const glow = (el, color) =>
    anim(el, [{ filter: "none" }, { filter: `drop-shadow(0 0 14px ${color}) brightness(1.3)` }, { filter: "none" }], { duration: 600, fill: "none" });

  const slash = (x, y) => {
    if (!enabled()) return Promise.resolve();
    const el = add(`<div class="slash"></div>`, x, y);
    return anim(el, [{ transform: "rotate(-35deg) scaleX(.1)", opacity: 1 }, { transform: "rotate(-35deg) scaleX(1.2)", opacity: 1, offset: 0.5 }, { transform: "rotate(-35deg) scaleX(1.4)", opacity: 0 }], { duration: 260 }).then(() => gone(el));
  };
  const burst = (x, y) => {
    if (!enabled()) return Promise.resolve();
    const el = add(`<div class="burst"></div>`, x, y);
    return anim(el, [{ transform: "scale(.2)", opacity: 1 }, { transform: "scale(1.3)", opacity: 0 }], { duration: 380 }).then(() => gone(el));
  };
  const shieldPop = (x, y) => {
    if (!enabled()) return Promise.resolve();
    const el = add(`<div class="shield-pop"></div>`, x, y);
    return anim(el, [{ transform: "scale(.3)", opacity: 0.9 }, { transform: "scale(1.1)", opacity: 0.8, offset: 0.4 }, { transform: "scale(1.4)", opacity: 0 }], { duration: 500 }).then(() => gone(el));
  };
  const ring = (x, y, color) => {
    if (!enabled()) return Promise.resolve();
    const el = add(`<div class="ring" style="--c:${color}"></div>`, x, y);
    return anim(el, [{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.6)", opacity: 0 }], { duration: 500 }).then(() => gone(el));
  };

  // A full-width banner across the middle of the stage ("Enemy Turn", "Victory").
  const banner = async (html, cls = "", hold = 520) => {
    if (!enabled()) return;
    const el = document.getElementById("turn-banner");
    el.className = `turn-banner ${cls}`;
    el.innerHTML = html;
    el.hidden = false;
    await anim(el, [{ opacity: 0, transform: "scaleY(.2)" }, { opacity: 1, transform: "none" }], { duration: 180 });
    await sleep(hold);
    await anim(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
    el.hidden = true;
  };

  // A copy of a hand card placed in the effects layer exactly where the card is drawn now.
  const cloneCard = (card) => {
    const c = card.cloneNode(true);
    c.classList.remove("hover", "held", "playable", "pick", "aiming", "ghost");
    c.style.transform = getComputedStyle(card).transform;
    c.style.transition = "none";
    layer().appendChild(c);
    return c;
  };
  // Move a cloned card from where it is to a stage point, rotating and scaling on the way.
  const flyCard = (c, x, y, { k = 1, r = 0, duration = 260, delay = 0, fade = false, easing = "cubic-bezier(.4,0,.2,1)" } = {}) => {
    const from = c.style.transform || getComputedStyle(c).transform;
    const to = `translate(${x}px, ${y}px) rotate(${r}deg) scale(${k})`;
    return anim(c, [{ transform: from, opacity: 1 }, { transform: to, opacity: fade ? 0 : 1 }], { duration, delay, easing }).then(() => {
      c.style.transform = to;
    });
  };
  // A card burns away where it stands (exhaust, ethereal).
  const burn = (c, delay = 0) =>
    anim(c, [{ filter: "none", opacity: 1 }, { filter: "brightness(2) sepia(1) saturate(4) hue-rotate(-20deg)", opacity: 1, offset: 0.4 }, { filter: "brightness(3) blur(4px)", opacity: 0 }], { duration: 500, delay }).then(() => gone(c));

  const skip = () => {
    generation++;
    for (const a of [...running]) {
      try {
        a.finish();
      } catch {
        a.cancel();
      }
    }
    running.clear();
    const l = layer();
    if (l) l.innerHTML = "";
    const b = document.getElementById("turn-banner");
    if (b) b.hidden = true;
  };

  return { state, enabled, box, toStage, anim, sleep, float, shake, flash, lunge, glow, slash, burst, shieldPop, ring, banner, cloneCard, flyCard, burn, skip, gone };
})();
