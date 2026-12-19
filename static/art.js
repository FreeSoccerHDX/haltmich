// Gezeichnetes: Gesichter, Avatare, Symbole. Gesichter nehmen Zwischenwerte an (0 bis 4).
const NS = "http://www.w3.org/2000/svg";

export const COLORS = ["#83c987", "#c7df78", "#f5d65b", "#f6a34a", "#e96b68"];

const lerp = (list, x) => {
  const i = Math.min(Math.max(Math.floor(x), 0), list.length - 2);
  return list[i] + (list[i + 1] - list[i]) * (x - i);
};
const rgb = COLORS.map(c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)));
export const mix = x => {
  const v = Math.min(Math.max(x, 0), 4);
  return `rgb(${[0, 1, 2].map(i => Math.round(lerp(rgb.map(c => c[i]), v))).join(" ")})`;
};

export function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

// Stützwerte je Stufe, abgenommen von den gedruckten Skalen
const F = {
  half: [19, 14, 6, 8, 12],      // halbe Mundbreite
  top: [17, 11, -11, -14, -20],  // Wölbung oben (negativ = Mund offen)
  bot: [17, 11, 11, 14, 18],     // Wölbung unten
  y: [60, 63, 69, 70, 69],
  outer: [31, 30, 27, 26, 25],   // Augenbraue außen / innen
  inner: [28, 29, 25, 33, 35],
  cheeks: [0.9, 0.35, 0, 0, 0],
  tears: [0, 0, 0, 0.15, 1],
};

export function face(level = 0) {
  const ink = { fill: "none", stroke: "currentColor", "stroke-width": 4, "stroke-linecap": "round", "stroke-linejoin": "round" };
  const mouth = svg("path", { ...ink, fill: "currentColor" });
  const brows = svg("path", ink);
  const cheeks = svg("g", { fill: "#f58f86" },
    svg("circle", { cx: 25, cy: 58, r: 5.5 }), svg("circle", { cx: 75, cy: 58, r: 5.5 }));
  const tears = svg("g", { fill: "#2f8fdc" },
    svg("path", { d: "M17 30c5 7 7 10 7 13a7 7 0 0 1-14 0c0-3 2-6 7-13Z" }),
    svg("path", { d: "M84 40c5 7 7 10 7 13a7 7 0 0 1-14 0c0-3 2-6 7-13Z" }));
  const eyes = svg("g", { class: "eyes", fill: "currentColor" },
    svg("circle", { cx: 36, cy: 44, r: 4.6 }), svg("circle", { cx: 64, cy: 44, r: 4.6 }));
  // Augen wandern weiter als der Mund: so wirkt ein Blick zur Seite wie ein gedrehter Kopf
  const near = svg("g", {}, eyes, brows), far = svg("g", {}, cheeks, mouth, tears);
  const el = svg("svg", { viewBox: "0 0 100 100", class: "face", "aria-hidden": "true" },
    svg("circle", { ...ink, cx: 50, cy: 50, r: 45 }), far, near);
  el.look = (x, y) => { // je -1 bis 1
    near.setAttribute("transform", `translate(${(x * 9).toFixed(2)} ${(y * 7).toFixed(2)})`);
    far.setAttribute("transform", `translate(${(x * 5).toFixed(2)} ${(y * 4).toFixed(2)})`);
  };
  el.set = x => {
    const v = Math.min(Math.max(x, 0), 4);
    const n = k => lerp(F[k], v);
    const h = n("half"), y = n("y"), o = n("outer"), i = n("inner");
    mouth.setAttribute("d", `M${50 - h} ${y}Q50 ${y + n("top")} ${50 + h} ${y}Q50 ${y + n("bot")} ${50 - h} ${y}Z`);
    brows.setAttribute("d", `M28 ${o}L42 ${i}M72 ${o}L58 ${i}`);
    cheeks.setAttribute("opacity", n("cheeks"));
    tears.setAttribute("opacity", n("tears"));
  };
  el.set(level);
  return el;
}

// Avatare: runde Formen mit Wellen. [Farbe, Anzahl Wellen, Stärke]
const AVATARS = [
  ["#7cc4f0", 0, 0], ["#f29ac2", 6, 5], ["#b79cf2", 4, -4], ["#f7b267", 10, 3],
  ["#6fd3b5", 3, 6], ["#f5837a", 5, 6], ["#e6dc67", 8, 4], ["#9aa8f5", 2, 5],
];
export const AVATAR_COUNT = AVATARS.length;

export function avatar(i) {
  const [color, n, a] = AVATARS[i] ?? AVATARS[0];
  let d = "";
  for (let s = 0; s < 120; s++) {
    const t = (s / 120) * Math.PI * 2, r = 43 - Math.abs(a) + a * Math.cos(n * t - (n % 2 ? Math.PI / 2 : 0));
    d += `${s ? "L" : "M"}${(50 + r * Math.cos(t)).toFixed(1)} ${(50 + r * Math.sin(t)).toFixed(1)}`;
  }
  return svg("svg", { viewBox: "0 0 100 100", class: "avatar", "aria-hidden": "true" },
    svg("path", { d: d + "Z", fill: color }),
    svg("circle", { cx: 39, cy: 45, r: 5, fill: "#20262e" }), svg("circle", { cx: 61, cy: 45, r: 5, fill: "#20262e" }),
    svg("path", { d: "M39 59Q50 69 61 59", fill: "none", stroke: "#20262e", "stroke-width": 5, "stroke-linecap": "round" }));
}

const ICONS = {
  connect: "M9 7H7a5 5 0 0 0 0 10h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8",
  settings: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM8 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z",
  close: "M6 6l12 12M18 6L6 18",
  history: "M4 12a8 8 0 1 0 2.6-5.9M4 4v4h4M12 8v4.5l3 1.8",
  scan: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16",
  share: "M12 15V3.5M8 7l4-3.7L16 7M6 11H5v9h14v-9h-1",
  download: "M12 4v11M8 11.5l4 4 4-4M5 20h14",
  addhome: "M5 4h14v16H5ZM12 8.5v7M8.5 12h7",
  copy: "M9 9h11v11H9ZM5 15H4V4h11v1",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15ZM10 20.5a2 2 0 0 0 4 0",
  plus: "M12 5v14M5 12h14",
  down: "M6 9l6 6 6-6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  unterwegs: "M12 21c-4-4.4-6.5-7.6-6.5-11a6.5 6.5 0 0 1 13 0c0 3.400-2.500 6.600-6.500 11ZM12 7.700a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600Z",
  snack: "M12 7c-2-1.500-7-1.200-7 5 0 4.500 3 8.500 5 8.500.900 0 1.200-.500 2-.500s1.100.500 2 .500c2 0 5-4 5-8.500 0-6.200-5-6.500-7-5ZM12 7c0-2 1-3.500 3-4",
  umarmung: "M12 20C6 15.500 3.500 12.500 3.500 9A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8.500 2c0 3.500-2.500 6.500-8.500 11Z",
  anruf: "M5 4h4l1.500 4.500L8 10.200a12 12 0 0 0 5.800 5.800l1.700-2.500L20 15v4a1.500 1.500 0 0 1-1.600 1.500A15.500 15.500 0 0 1 3.500 5.600 1.500 1.500 0 0 1 5 4Z",
};
export const icon = name => svg("svg", {
  viewBox: "0 0 24 24", class: "icon", "aria-hidden": "true", fill: "none", stroke: "currentColor",
  "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round",
}, svg("path", { d: ICONS[name] }));

// Feder: zieht einen Wert weich zum Ziel. Ohne Bewegung, wenn das Gerät das so will.
export const calm = matchMedia("(prefers-reduced-motion: reduce)");
export function spring(value, paint) {
  let x = value, v = 0, target = value, raf = 0, last = 0;
  const step = t => {
    const dt = Math.min((t - last) / 1000, 0.032);
    last = t;
    v += (420 * (target - x) - 32 * v) * dt;
    x += v * dt;
    if (Math.abs(target - x) < 0.002 && Math.abs(v) < 0.01) { x = target; v = 0; raf = 0; }
    else raf = requestAnimationFrame(step);
    paint(x, v);
  };
  paint(x, 0);
  return {
    get value() { return x; },
    to(t) {
      target = t;
      if (calm.matches || document.hidden) return this.jump(t);
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
    },
    jump(t) { cancelAnimationFrame(raf); raf = 0; x = target = t; v = 0; paint(x, 0); },
  };
}
