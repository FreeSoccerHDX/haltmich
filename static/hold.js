// Halten: Finger auf der Figur der anderen Person lassen. Halten beide, rücken sie zusammen und pulsieren im selben Takt.
import { avatar, calm } from "./art.js";
import { burst, onTop, ring } from "./alive.js";

const PRESS = 280;   // ms, ab da ist es Halten und kein Tippen
const RENEW = 4000;  // ms zwischen zwei Lebenszeichen, der Server vergisst nach 10 s
const FORGET = 10_000;
const BEAT = 1.15;   // Sekunden pro Herzschlag

const el = (cls, ...kids) => { const d = document.createElement("div"); d.className = cls; d.append(...kids); return d; };
const bump = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));

/**
 * send(id, on) meldet dem Server das Halten und liefert { back, time }.
 * changed(ids) bekommt alle, die einen gerade halten.
 */
export function createHold({ send, me, changed, failed, buzz }) {
  const theirs = new Map(); // wer hält mich: id -> Zeitgeber, der das wieder vergisst
  let mine = null, pressing = null;
  let offset = 0, bestTrip = Infinity; // Serverzeit minus Gerätezeit in Sekunden

  const tell = () => { if (!mine && !pressing) changed([...theirs.keys()]); };
  function incoming(id, on) {
    clearTimeout(theirs.get(id));
    if (on) theirs.set(id, setTimeout(() => incoming(id, false), FORGET)); else theirs.delete(id);
    if (mine?.person.id === id) mine.show();
    tell();
  }

  function begin(person) {
    const a = avatar(me().avatar), b = avatar(person.avatar);
    const words = el("words"), small = el("sub");
    words.setAttribute("role", "status");
    const root = el("embrace", el("glow them"), el("glow me"), el("side them", b), el("side me", a), el("say", words, small));
    onTop(root);
    const hold = mine = { person, root, both: null };
    hold.show = () => {
      const both = theirs.has(person.id);
      if (both === hold.both) return;
      hold.both = both;
      root.classList.toggle("both", both);
      words.textContent = both ? "Ihr haltet euch" : `Du hältst ${person.name}`;
      small.textContent = both ? "Bleib, so lange du magst" : "Finger drauf lassen";
      if (both) {
        buzz([40, 60, 40]);
        if (!calm.matches) setTimeout(() => {
          if (mine === hold && hold.both) burst(innerWidth / 2, innerHeight * 0.42, ["#ffb27a", "#f29ac2", "#fff0d9"], 34, 420, -120);
        }, 650);
      }
    };
    requestAnimationFrame(() => { root.classList.add("in"); hold.show(); });
    buzz(25);

    // Lebenszeichen nacheinander, damit ein spätes „an“ nicht nach dem „aus“ ankommt
    let queue = Promise.resolve();
    const signal = on => queue = queue.then(async () => {
      if (on && mine !== hold) return;
      const t0 = Date.now();
      try {
        const r = await send(person.id, on), trip = Date.now() - t0;
        if (trip < bestTrip) { bestTrip = trip; offset = r.time - (t0 + trip / 2) / 1000; }
        if (on && r.back !== theirs.has(person.id)) incoming(person.id, r.back);
      } catch (e) { if (on) { finish(); failed(e); } }
    });
    signal(true);
    const renew = setInterval(() => signal(true), RENEW);

    let last = 0;
    const pulse = () => {
      if (mine !== hold) return;
      requestAnimationFrame(pulse);
      const x = ((Date.now() / 1000 + offset) % BEAT) / BEAT;
      if (!calm.matches) root.style.setProperty("--beat", (bump(x, 0.12, 0.06) + 0.6 * bump(x, 0.36, 0.07)).toFixed(3));
      if (hold.both && last < 0.1 && x >= 0.1) {
        buzz([35, 200, 25]);
        ring(innerWidth / 2, innerHeight * 0.42, "#ffcf9e", 150, 70, 0, 4);
      }
      last = x;
    };
    requestAnimationFrame(pulse);

    hold.end = () => {
      clearInterval(renew); signal(false);
      root.classList.remove("in");
      setTimeout(() => root.remove(), 450);
    };
  }
  function finish() {
    if (pressing) { clearTimeout(pressing.timer); pressing.el.classList.remove("pressing"); pressing = null; }
    if (mine) { const m = mine; mine = null; navigator.vibrate?.(0); m.end(); }
    tell();
  }
  for (const type of ["pointerup", "pointercancel", "blur", "pagehide"]) addEventListener(type, () => (pressing || mine) && finish());
  document.addEventListener("visibilitychange", () => document.hidden && (pressing || mine) && finish());
  addEventListener("pointermove", e => {
    if (pressing && !mine && Math.hypot(e.clientX - pressing.x, e.clientY - pressing.y) > 14) finish();
  }, { passive: true });

  /** Macht ein Element zum Halte-Knopf. person() liefert { id, name, avatar }. */
  function bind(target, person) {
    let held = false;
    const press = (x, y) => {
      if (pressing || mine) return;
      held = false;
      target.classList.add("pressing");
      pressing = { el: target, x, y, timer: setTimeout(() => { held = true; begin(person()); }, PRESS) };
    };
    target.addEventListener("pointerdown", e => { if (e.button === 0 && e.isPrimary) press(e.clientX, e.clientY); });
    target.addEventListener("touchmove", e => { if (mine) e.preventDefault(); }, { passive: false }); // beim Halten nicht scrollen
    target.addEventListener("contextmenu", e => e.preventDefault());
    target.addEventListener("click", e => { if (held) { e.preventDefault(); e.stopPropagation(); held = false; } }, true);
    target.addEventListener("keydown", e => {
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      if (!e.repeat) press(0, 0);
    });
    target.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") finish(); });
    return target;
  }
  return {
    bind, incoming, finish,
    get active() { return !!(mine || pressing); },
    /** Stand vom Server: wer mich beim Laden gerade hält. */
    sync(ids) {
      for (const id of ids) if (!theirs.has(id)) incoming(id, true);
      for (const id of [...theirs.keys()]) if (!ids.includes(id)) incoming(id, false);
    },
  };
}
