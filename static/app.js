import { AVATAR_COUNT, COLORS, avatar, calm, face, icon, mix, spring, svg } from "./art.js";
import { burst, comet, forget, grow, hop, jolt, ring, say, scene, skin, watch } from "./alive.js";
import { createHold } from "./hold.js";

// Gleiche Texte wie in app/main.py
const SCALES = {
  H: ["Hungrig", ["satt & happy", "kleiner Snack?", "Magen knurrt", "Riesenhunger", "Hangry"]],
  A: ["Ärgerlich", ["alles gut", "leicht genervt", "Wut im Bauch", "ziemlich sauer", "Vulkan-Modus!"]],
  L: ["Einsam", ["gut verbunden", "kurz allein", "fühle mich allein", "sehr einsam", "Nähe dringend!"]],
  T: ["Müde", ["fit wie ein Turnschuh", "etwas schlapp", "Akku halb leer", "Akku fast leer", "Bitte aufladen!"]],
  S: ["Gestresst", ["tiefenentspannt", "bisschen was los", "Kopf ist voll", "alles zu viel", "Land unter!"]],
};
const REACTIONS = {
  unterwegs: ["Bin unterwegs", "Unterwegs"], snack: ["Ich bring Snack", "Snack"],
  umarmung: ["Umarmung für dich", "Umarmung"], anruf: ["Ich ruf dich an", "Anruf"],
  entlasten: ["Ich übernehm was", "Übernehm ich"],
};
const STALE = 12 * 3600, ORANGE = 3;
const WISH_IDEAS = { H: "ein Käsebrot", A: "10 Minuten allein", L: "eine Umarmung", T: "20 Minuten Ruhe", S: "nimm mir den Einkauf ab" };
const VERSION = document.querySelector("meta[name=version]").content;

const app = document.getElementById("app");
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ---------- Kleine Helfer ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
const btn = (text, onclick, cls = "", ico) => h("button", { type: "button", class: `btn ${cls}`, onclick }, ico && icon(ico), text);
const round = (ico, label, onclick) => h("button", { type: "button", class: "round", "aria-label": label, onclick }, icon(ico));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* privat */ } },
};
const buzz = ms => navigator.vibrate?.(ms);

let toastTimer;
function toast(text) {
  document.querySelector(".toast")?.remove();
  // In einem offenen Dialog, sonst läge die Meldung dahinter
  const dialogs = document.querySelectorAll("dialog[open]");
  (dialogs[dialogs.length - 1] ?? document.body).append(h("div", { class: "toast", role: "status" }, text));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => document.querySelector(".toast")?.remove(), 3800);
}

class ApiError extends Error {
  constructor(status, text) { super(text); this.status = status; }
}
async function api(method, path, body) {
  let res;
  try {
    res = await fetch("/api" + path, {
      method, credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Keine Verbindung. Prüf dein Internet und versuch es nochmal.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, typeof data?.detail === "string" ? data.detail
      : res.status === 422 ? "Da stimmt eine Eingabe nicht." : "Der Server antwortet gerade nicht richtig. Versuch es gleich nochmal.");
  }
  return data;
}
/** Führt fn aus, zeigt Fehler an und sperrt so lange den Knopf. */
async function attempt(fn, button) {
  if (button) button.disabled = true;
  try { return await fn(); }
  catch (e) {
    if (!(e instanceof ApiError)) console.error(e);
    toast(e.message || "Das hat nicht geklappt.");
  } finally { if (button) button.disabled = false; }
}
/** Knopf, der erst beim zweiten Tipp etwas Endgültiges tut. */
function armed(text, sure, fn) {
  let t;
  const b = btn(text, () => {
    if (b.classList.contains("armed")) { clearTimeout(t); attempt(fn, b); return; }
    b.classList.add("armed"); b.textContent = sure;
    t = setTimeout(() => { b.classList.remove("armed"); b.textContent = text; }, 4000);
  }, "bad");
  return b;
}

let offset = 0; // Serverzeit minus Gerätezeit
const serverNow = () => Date.now() / 1000 + offset;
const isStale = at => serverNow() - at > STALE;
function ago(at) {
  const s = serverNow() - at, d = new Date(at * 1000);
  if (s < 60) return "gerade eben";
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (s < STALE || d.toDateString() === new Date().toDateString()) return `vor ${Math.floor(s / 3600)} Std.`;
  if (d.toDateString() === y.toDateString()) return "von gestern";
  return `vom ${d.toLocaleDateString("de-DE", { day: "numeric", month: "long" })}`;
}
const fresh = state => Object.fromEntries(Object.entries(state).filter(([, s]) => !isStale(s.at)));
const newest = state => Math.max(0, ...Object.values(state).map(s => s.at));

// ---------- Codes und Links ----------
const prettyCode = c => c.replace(/^(\d{4})(\d{4})$/, "$1 $2");
function parseCode(text) {
  const link = /#([vp])=([0-9A-Za-z-]+)/.exec(text);
  return link ? { kind: link[1], code: link[2] } : null;
}
async function share(title, text, url) {
  if (navigator.share) {
    try { await navigator.share({ title, text, ...(url && { url }) }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  await copy(url ? `${text} ${url}` : text);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Kopiert"); }
  catch { toast("Kopieren klappt hier nicht. Markier den Text und kopier ihn von Hand."); }
}
/** Speichert Text als Datei. Auf iOS über das Teilen-Menü („In Dateien sichern“), weil Downloads in Home-Bildschirm-Apps dort unzuverlässig sind. */
async function saveFile(name, text) {
  const file = new File([text], name, { type: "text/plain" });
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(file);
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function saveKey(code, name) {
  const who = name.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const text = ["Halt mich: Schlüssel" + (name ? ` von ${name}` : ""), "", code, "",
    `So holst du dein Profil auf ein neues Handy: ${location.origin} öffnen, „Ich hab schon ein Profil“ antippen, Schlüssel eingeben.`,
    "Gib den Schlüssel nicht weiter. Wer ihn hat, kann dein Profil öffnen.",
    `Erstellt am ${new Date().toLocaleDateString("de-DE")}`, ""].join("\r\n");
  return saveFile(["Halt-mich-Schlüssel", who].filter(Boolean).join("-") + ".txt", text);
}
function qr(text) {
  const q = window.qrcode(0, "M");
  q.addData(text); q.make();
  const n = q.getModuleCount();
  const rings = Array(16).fill(""); // nach Abstand zur Mitte, damit er von dort aus wachsen kann
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (q.isDark(y, x)) rings[Math.min(15, Math.floor(Math.hypot(x - n / 2, y - n / 2) / n * 22))] += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  return svg("svg", { viewBox: `0 0 ${n + 8} ${n + 8}`, role: "img", "aria-label": "QR-Code", "shape-rendering": "crispEdges" },
    ...grow(rings));
}
/** Code als QR und Text, mit Ablaufzeit. Gibt das Element und stop() zurück. */
function ticket({ code, url, expires }, long) {
  const left = h("p");
  const el = h("div", { class: "ticket" }, qr(url), h("output", { class: long ? "long" : "" }, prettyCode(code)), left);
  const tick = () => {
    const s = Math.max(0, Math.floor(expires - serverNow()));
    el.classList.toggle("gone", !s);
    left.textContent = s ? `noch ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} gültig, einmal nutzbar` : "Abgelaufen. Hol dir einen neuen Code.";
  };
  tick();
  const t = setInterval(() => el.isConnected ? tick() : clearInterval(t), 1000);
  return el;
}

let jsqr;
const loadScanner = () => jsqr ??= new Promise((ok, fail) => {
  document.head.append(h("script", { src: "/vendor/jsQR.js", onload: () => ok(window.jsQR), onerror: () => { jsqr = null; fail(new Error("Scanner lädt nicht. Tipp den Code stattdessen ein.")); } }));
});
/** Öffnet die Kamera in `box` und liefert den ersten passenden Code. */
async function scan(box, kind) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Hier gibt es keine Kamera. Tipp den Code stattdessen ein.");
  const read = await loadScanner();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); }
  catch { throw new Error("Kein Zugriff auf die Kamera. Erlaub sie in den Einstellungen oder tipp den Code ein."); }
  return new Promise(done => {
    const video = h("video", { muted: true, playsInline: true, autoplay: true });
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    const finish = v => { clearInterval(t); stream.getTracks().forEach(x => x.stop()); box.replaceChildren(); done(v); };
    video.srcObject = stream;
    video.play().catch(() => {});
    box.replaceChildren(h("div", { class: "cam" }, video, btn("Abbrechen", () => finish(null))));
    const t = setInterval(() => {
      if (!box.isConnected || !box.closest("dialog[open], .start")) return finish(null);
      if (!video.videoWidth) return;
      const f = Math.min(1, 640 / video.videoWidth);
      canvas.width = video.videoWidth * f; canvas.height = video.videoHeight * f;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const hit = read(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      const found = hit && parseCode(hit.data);
      if (found?.kind === kind) { buzz(30); finish(found.code); }
    }, 180);
  });
}

// ---------- Blätter ----------
function sheet(title, ...content) {
  const body = h("div", { class: "sheet" }, ...content);
  const d = h("dialog", { "aria-label": title, onclose: () => setTimeout(() => d.remove(), 400), onclick: e => { if (e.target === d) d.close(); } },
    h("div", { class: "sheet-top" }, h("h2", {}, title), round("close", "Schließen", () => d.close())), body);
  document.body.append(d);
  d.showModal();
  d.body = body;
  return d;
}

// ---------- Push ----------
const pushPossible = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const pushState = () => !pushPossible ? "unmöglich" : Notification.permission === "denied" ? "gesperrt"
  : Notification.permission === "granted" && store.get("push") === "an" ? "an" : "aus";

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(data.vapid.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  let sub = await reg.pushManager.getSubscription();
  const old = sub?.options?.applicationServerKey;
  if (old && String(new Uint8Array(old)) !== String(key)) { await sub.unsubscribe(); sub = null; } // Server hat neuen Schlüssel
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  await api("PUT", "/subscription", { endpoint, keys });
  store.set("push", "an");
}
async function enablePush() {
  if (!pushPossible) {
    throw new Error(isIOS && !installed ? "Leg die App zuerst auf den Home-Bildschirm und öffne sie dort."
      : "Dieser Browser kann keine Benachrichtigungen.");
  }
  if (await Notification.requestPermission() !== "granted") {
    throw new Error("Nicht erlaubt. Du kannst es in den Einstellungen deines Handys unter Mitteilungen ändern.");
  }
  toast("Einen Moment, wird eingerichtet");
  await subscribe();
  toast("Benachrichtigungen sind an");
}

// ---------- Start: installieren, anlegen, wiederherstellen ----------
let installPrompt;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; if (app.dataset.view === "install") showInstall(); });

function screen(view, ...content) {
  app.dataset.view = view;
  app.replaceChildren(h("main", { class: "start" }, ...content));
  scrollTo(0, 0);
}
const logo = () => h("img", { class: "logo", src: "/icons/icon.svg", alt: "", width: 120, height: 120 });
const step = (ico, text) => h("li", {}, h("span", { class: "round" }, icon(ico)), h("span", {}, text));

function showInstall() {
  const code = store.get("einladung");
  const go = btn("Im Browser weitermachen", () => { store.set("browser", "ok"); showCreate(); }, "quiet");
  screen("install", logo(), h("h1", {}, "Halt mich"),
    h("p", {}, "Zeig deinen Liebsten, was du gerade brauchst. Leg die App auf deinen Home-Bildschirm, dann bekommst du auch Nachrichten."),
    isIOS
      ? h("ol", { class: "steps" }, step("share", "Unten oder oben auf Teilen tippen"), step("addhome", "„Zum Home-Bildschirm“ wählen"), step("check", "Halt mich vom Home-Bildschirm öffnen"))
      : installPrompt
        ? btn("App installieren", async () => { installPrompt.prompt(); const r = await installPrompt.userChoice; installPrompt = null; if (r.outcome === "accepted") showCreate(); }, "main wide", "addhome")
        : h("ol", { class: "steps" }, step("settings", "Browser-Menü öffnen"), step("addhome", "„App installieren“ oder „Zum Startbildschirm“ wählen"), step("check", "Halt mich vom Startbildschirm öffnen")),
    code && h("div", { class: "ticket" }, h("output", {}, prettyCode(code)), h("p", {}, "Dein Einladungs-Code. Tipp ihn nach dem Öffnen unter „Verbinden“ ein.")),
    go);
}

function avatarPicker(current, onpick) {
  return h("fieldset", { class: "avatars", "aria-label": "Figur" }, Array.from({ length: AVATAR_COUNT }, (_, i) =>
    h("label", {}, h("input", { type: "radio", name: "avatar", value: String(i), checked: i === current, "aria-label": `Figur ${i + 1}`, onchange: () => onpick(i) }), avatar(i))));
}

function showCreate() {
  let pick = Math.floor(Math.random() * AVATAR_COUNT);
  const name = h("input", { class: "input", maxLength: 24, autocomplete: "given-name", placeholder: "Dein Name", "aria-label": "Dein Name" });
  const submit = h("button", { class: "btn main wide" }, "Los geht's");
  screen("create", logo(), h("h1", {}, "Wer bist du?"),
    h("form", {
      style: "display:grid;gap:1.1rem", onsubmit: e => {
        e.preventDefault();
        if (!name.value.trim()) { name.focus(); return toast("Wie heißt du?"); }
        attempt(async () => {
          const r = await api("POST", "/person", { name: name.value, avatar: pick, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin" });
          showRecovery(r.recovery, name.value.trim());
        }, submit);
      },
    }, name, avatarPicker(pick, i => { pick = i; }), submit),
    btn("Ich hab schon ein Profil", () => showRestore(), "quiet"));
}

function recoveryBox(code, name) {
  return [
    h("div", { class: "ticket" }, h("output", { class: "long" }, code), h("p", {}, "Damit holst du dein Profil auf ein neues Handy.")),
    h("div", { class: "row" },
      btn("Kopieren", () => copy(code), "wide", "copy"),
      btn("Sichern", () => saveKey(code, name), "wide", "download")),
  ];
}
function showRecovery(code, name) {
  screen("recovery", h("h1", {}, "Dein Schlüssel"),
    h("p", { class: "strong" }, "Es gibt kein Passwort. Heb diesen Code gut auf, zum Beispiel in deinen Notizen. Nur du solltest ihn kennen."),
    ...recoveryBox(code, name),
    btn("Hab ich gesichert", () => boot(), "main wide"));
}

function showRestore(code = "") {
  const input = h("input", { class: "input code", style: "font-size:1.15rem", maxLength: 24, autocapitalize: "characters", autocomplete: "off", spellcheck: false, placeholder: "XXXX-XXXX-XXXX-XXXX", "aria-label": "Schlüssel", value: code });
  const cam = h("div");
  const submit = h("button", { class: "btn main wide" }, "Profil holen");
  const go = () => attempt(async () => { await api("POST", "/restore", { code: input.value }); await boot(); }, submit);
  screen("restore", h("h1", {}, "Willkommen zurück"),
    h("p", { class: "strong" }, "Gib deinen Schlüssel ein. Oder öffne auf deinem alten Handy Einstellungen, dann „Handy wechseln“, und scanne den QR-Code."),
    h("form", { style: "display:grid;gap:.75rem", onsubmit: e => { e.preventDefault(); go(); } }, input, submit),
    btn("QR-Code scannen", e => attempt(async () => { const c = await scan(cam, "p"); if (c) { input.value = c; await go(); } }, e.currentTarget), "wide", "scan"),
    cam, btn("Zurück", showCreate, "quiet"));
}

// ---------- Eigener Schieber ----------
class Slider {
  constructor(key) {
    this.key = key;
    const [name, labels] = SCALES[key];
    this.labels = labels;
    this.phrase = h("span");
    this.face = face(0);
    this.knob = h("i");
    this.body = h("div", { class: "body" }, this.knob, this.face);
    this.lens = h("div", { class: "lens" }, this.body);
    this.charge = h("div", { class: "charge" });
    this.track = h("div", { class: "track unset", role: "slider", tabindex: "0", "aria-label": `${name}?`, "aria-valuemin": "0", "aria-valuemax": "4" },
      h("div", { class: "fields" }, COLORS.map((c, i) => h("div", { class: "field", style: `background:${c}` }, watch(face(i))))), this.charge, this.lens);
    this.wish = h("span");
    this.tip = h("button", { type: "button", class: "tip", hidden: true, onclick: () => openWishes(key) }, icon("tipp"), this.wish);
    this.el = h("div", { class: "tray" }, h("div", { class: "strip" }, h("b", {}, `${name}?`), this.phrase), this.track, this.tip);
    this.spring = spring(0, (x, v) => {
      this.lens.style.transform = `translateX(${x * 100}%)`;
      // Tempo dehnt den Zeiger und lässt das Gesicht nachhängen
      const s = Math.min(0.2, Math.abs(v) * 0.014);
      this.body.style.transform = `scale(${1 + s},${1 - s * 0.7})`;
      this.face.style.rotate = `${Math.max(-16, Math.min(16, -v * 1.3))}deg`;
      this.face.look(Math.max(-1, Math.min(1, v * 0.09)), 0);
      this.charge.style.transform = `scaleX(${Math.max(0, (x + 0.5) / 5)})`;
      this.charge.style.setProperty("--c", mix(x));
      this.knob.style.setProperty("--c", mix(x));
      this.face.set(x);
    });
    this.value = null;
    this.bind();
  }
  bind() {
    const at = e => {
      const r = this.track.getBoundingClientRect();
      return Math.min(4, Math.max(0, (e.clientX - r.left) / r.width * 5 - 0.5));
    };
    const t = this.track;
    let drag = null;
    t.addEventListener("pointerdown", e => { if (e.button === 0) drag = { x: e.clientX, moved: false, id: e.pointerId }; });
    t.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        t.setPointerCapture(e.pointerId);
        if (this.value === null) this.spring.jump(at(e));
      }
      const x = at(e);
      this.spring.to(x);
      this.preview(Math.round(x));
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const was = drag; drag = null;
      if (e.type === "pointercancel") return was.moved && this.commit(this.shown);
      this.commit(Math.round(at(e)));
    };
    t.addEventListener("pointerup", end);
    t.addEventListener("pointercancel", end);
    t.addEventListener("keydown", e => {
      const v = this.value ?? 0;
      const to = { ArrowRight: v + 1, ArrowUp: v + 1, ArrowLeft: v - 1, ArrowDown: v - 1, Home: 0, End: 4 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      this.commit(this.value === null && e.key !== "End" ? 0 : Math.min(4, Math.max(0, to)));
    });
    this.dragging = () => drag?.moved;
  }
  preview(v) {
    if (this.shown !== v && this.shown != null) buzz(8);
    this.shown = v;
    this.track.classList.remove("unset");
    this.el.classList.remove("stale");
    say(this.phrase, this.labels[v]);
    this.track.setAttribute("aria-valuenow", v);
    this.track.setAttribute("aria-valuetext", this.labels[v]);
  }
  commit(v) {
    if (this.value === null && !this.track.matches(":not(.unset)")) this.spring.jump(v);
    this.preview(v);
    this.spring.to(v);
    this.value = v;
    setMine(this.key, v);
    this.land(v);
  }
  /** Einrasten: Funken in der Farbe der Stufe, ganz oben bebt die Leiste. */
  land(v) {
    lastLens = this.lens;
    hop(ui.minePic.firstChild);
    const r = this.track.getBoundingClientRect(), x = r.left + r.width * (v + 0.5) / 5, y = r.top + r.height * 0.6, top = v === 4;
    ring(x, y, COLORS[v], top ? 130 : 46, 30);
    burst(x, y, [COLORS[v], "#fff0d9"], top ? 30 : 12, top ? 460 : 240);
    if (top) { jolt(this.el); buzz([20, 40, 30]); }
  }
  update(s) {
    if (this.dragging()) return;
    if (!s) { say(this.phrase, "noch offen", false); this.track.setAttribute("aria-valuetext", "noch offen"); return; }
    if (s.v !== this.value) {
      const first = this.value === null;
      this.value = s.v;
      first ? this.spring.jump(s.v) : this.spring.to(s.v);
      this.shown = null;
      this.preview(s.v);
    }
    this.el.classList.toggle("stale", isStale(s.at));
  }
}

// Eigene Änderungen sofort zeigen, gesammelt senden, bei Funkloch nachholen
const dirty = {};
let lastLens = null;
let sendTimer, sending = false;
function setMine(key, v) {
  const at = Math.floor(serverNow());
  dirty[key] = v;
  data.me.state[key] = { v, at };
  renderMineHead();
  clearTimeout(sendTimer);
  sendTimer = setTimeout(sendMine, 350);
}
async function sendMine() {
  clearTimeout(sendTimer);
  if (sending || !Object.keys(dirty).length) return;
  sending = true;
  const values = { ...dirty };
  try {
    await api("PUT", "/state", { values });
    for (const k in values) if (dirty[k] === values[k]) delete dirty[k];
    if (lastLens?.isConnected) { // Angekommen: ein Lichtpunkt läuft zu allen, die es jetzt sehen
      const color = COLORS[Object.values(values).at(-1)];
      for (const a of ui.people.querySelectorAll(".who .avatar")) comet(lastLens, a, color);
    }
    lastLens = null;
    sending = false;
    if (Object.keys(dirty).length) sendMine();
  } catch (e) {
    sending = false;
    if (e.status === 401) return boot();
    toast(e.status === 0 ? "Gerade offline. Wird gesendet, sobald du wieder Netz hast." : e.message);
    sendTimer = setTimeout(sendMine, 8000);
  }
}

// ---------- Andere Personen ----------
class Tile {
  constructor(key) {
    const [name, labels] = SCALES[key];
    this.labels = labels; this.value = null;
    this.face = watch(face(0), true);
    this.skin = skin(key);
    this.flood = h("div", { class: "flood" }, this.skin?.el);
    this.phrase = h("div", { class: "phrase" });
    this.old = h("div", { class: "old" });
    this.wish = h("div", { class: "wish" });
    const poke = e => { const r = this.el.getBoundingClientRect(); this.skin?.touch(e.clientX - r.left, e.clientY - r.top); };
    this.el = h("div", { class: "tile empty", onpointerdown: poke }, this.flood, this.face, h("div", { class: "scale" }, name), h("div", {}, this.phrase, this.old, this.wish));
    this.spring = spring(1, x => this.face.set(x));
  }
  update(s, wish) {
    this.wish.textContent = wish ? `Hilft: ${wish}` : "";
    this.el.classList.toggle("wished", !!wish);
    this.el.classList.toggle("empty", !s);
    this.el.classList.toggle("stale", !!s && isStale(s.at));
    this.el.classList.toggle("hot", s?.v === 4 && !isStale(s.at));
    this.old.textContent = s && isStale(s.at) ? ago(s.at) : "";
    if (this.skin) this.skin.frozen = !s || isStale(s.at); // alte Werte stehen still
    const live = this.value !== null && this.el.isConnected && !calm.matches;
    say(this.phrase, s ? this.labels[s.v] : "noch offen", live);
    if (!s || s.v === this.value) return false;
    if (this.skin) {
      this.flood.style.background = COLORS[s.v];
      this.skin.set(s.v, live);
      live ? this.spring.to(s.v) : this.spring.jump(s.v);
    } else if (live) { // neue Farbe läuft vom Gesicht aus über die Kachel
      const wave = this.flood.cloneNode();
      wave.style.background = COLORS[s.v];
      this.flood.after(wave);
      wave.animate({ clipPath: ["circle(0% at 78% 30%)", "circle(140% at 78% 30%)"] }, { duration: 900, easing: "cubic-bezier(.16,1,.3,1)" })
        .finished.catch(() => {}).then(() => { this.flood.style.background = COLORS[this.value]; wave.remove(); });
      this.spring.to(s.v);
    } else {
      this.flood.style.background = COLORS[s.v];
      this.spring.jump(s.v);
    }
    this.value = s.v;
    return live;
  }
}

const cells = values => h("div", { class: "cells" }, Object.keys(SCALES).map(k => {
  const s = values[k];
  return h("div", {
    class: `cell ${s ? "" : "empty"} ${s?.at && isStale(s.at) ? "stale" : ""}`, role: "img", "data-k": k,
    style: s ? `background:${COLORS[s.v]}` : "", "aria-label": `${SCALES[k][0]}: ${s ? SCALES[k][1][s.v] : "noch offen"}`,
  }, face(s ? s.v : 1));
}));

class PersonView {
  constructor(id) {
    this.id = id; this.open = false;
    this.name = h("h2"); this.when = h("div", { class: "when" }); this.pic = h("div", { class: "pic" });
    this.tiles = Object.fromEntries(Object.keys(SCALES).map(k => [k, new Tile(k)]));
    this.mini = h("div");
    this.full = h("div", {}, h("div", { class: "tiles" }, Object.values(this.tiles).map(t => t.el)),
      h("div", { class: "react" }, Object.entries(REACTIONS).map(([kind, [long, short]]) => {
        const label = h("span", {}, short);
        const b = h("button", {
          type: "button", "aria-label": `${long}, Reaktion senden`, onclick: () => attempt(async () => {
            await api("POST", "/reaction", { to: this.id, kind });
            buzz(20); scene(kind, data.me.avatar, this.avatar, long, `an ${this.name.textContent}`);
            b.classList.add("sent"); label.textContent = "Gesendet";
            setTimeout(() => { b.classList.remove("sent"); label.textContent = short; }, 1800);
          }, b),
        }, icon(kind), label);
        return b;
      })),
      hold.bind(h("button", { type: "button", class: "hold" }, icon("halten"), this.holdText = h("span")), () => this.person));
    hold.bind(this.pic, () => this.person);
    this.el = h("section", { class: "person" });
  }
  update(p, small) {
    this.person = p;
    this.name.textContent = p.name;
    this.holdText.replaceChildren(h("b", {}, `${p.name} halten`), " Finger drauf lassen");
    this.el.setAttribute("aria-label", p.name);
    const at = newest(p.state);
    this.when.textContent = at ? ago(at) : "noch nichts eingetragen";
    if (this.avatar !== p.avatar) { this.avatar = p.avatar; this.pic.replaceChildren(avatar(p.avatar)); }
    if (this.small !== small) {
      this.small = small;
      this.el.classList.toggle("small", small);
      const inner = [this.pic, h("div", {}, this.name, this.when)];
      this.head = small
        ? h("button", { type: "button", class: "who", onclick: () => { this.open = !this.open; this.el.classList.add("unfold"); this.fold(); } }, inner, icon("down"))
        : h("div", { class: "who" }, inner);
      this.el.replaceChildren(this.head, this.mini, this.full);
    }
    const changed = Object.keys(this.tiles).filter(k => this.tiles[k].update(p.state[k], p.wishes[k]));
    this.pic.firstChild.mood(fresh(p.state));
    if (changed.length) hop(this.pic.firstChild);
    const wishes = Object.keys(SCALES).filter(k => p.wishes[k]);
    this.mini.replaceChildren(cells(p.state), ...wishes.map(k => h("p", { class: "wishes" }, icon("tipp"), h("span", {}, h("b", {}, SCALES[k][0]), ` ${p.wishes[k]}`))));
    this.fold();
  }
  fold() {
    const full = !this.small || this.open;
    this.full.hidden = !full; this.mini.hidden = full;
    if (this.small) this.head.setAttribute("aria-expanded", full);
  }
}

// ---------- Hauptansicht ----------
let data = null, ui = null;
const hold = createHold({
  send: (to, on) => api("PUT", "/hold", { to, on }),
  me: () => data.me,
  failed: e => toast(e.message),
  buzz,
  changed: ids => { // unten am Rand, damit man von überall zurückhalten kann
    const p = data?.people[ids[0]], old = document.querySelector(".held");
    if (p && old?.dataset.id === p.id) return;
    old?.remove();
    if (!p) return;
    buzz([30, 80, 30]);
    document.body.append(hold.bind(h("button", { type: "button", class: "held", "data-id": p.id, "aria-live": "polite" },
      avatar(p.avatar), h("span", {}, h("b", {}, `${p.name} hält dich`), "Finger drauf und zurückhalten")), () => data.people[p.id] ?? p));
  },
});
const views = new Map();

function buildMain() {
  const sliders = Object.fromEntries(Object.keys(SCALES).map(k => [k, new Slider(k)]));
  ui = {
    sliders, tabs: h("nav", { class: "tabs", "aria-label": "Gruppen" }), got: h("div", { "aria-live": "polite" }),
    people: h("div", { class: "people" }), note: h("div"), mineWhen: h("div", { class: "when" }), minePic: h("div", { class: "pic" }),
    still: btn("Stimmt noch", e => attempt(async () => {
      const values = Object.fromEntries(Object.entries(data.me.state).map(([k, s]) => [k, s.v]));
      await api("PUT", "/state", { values }); await refresh();
    }, e.currentTarget)),
  };
  app.dataset.view = "main";
  app.classList.add("enter");
  setTimeout(() => app.classList.remove("enter"), 1400);
  app.replaceChildren(
    h("header", { class: "top" }, h("h1", {}, "Halt mich"),
      round("connect", "Verbinden", () => openConnect()), round("settings", "Einstellungen", openSettings)),
    h("main", {}, ui.tabs, ui.got, ui.people, ui.note,
      h("section", { "aria-label": "Dein Stand" },
        h("div", { class: "mine-head" }, ui.minePic, h("div", { style: "margin-right:auto" }, h("h2", {}, "Und du?"), ui.mineWhen), ui.still, round("history", "Dein Verlauf", openHistory)),
        Object.values(sliders).map(s => s.el))));
}

function renderMineHead() {
  const at = newest(data.me.state), old = Object.values(data.me.state).some(s => isStale(s.at));
  ui.mineWhen.textContent = at ? ago(at) : "Tipp oder zieh, wie es dir geht";
  ui.still.hidden = !old;
  if (ui.minePic.dataset.i !== String(data.me.avatar)) { ui.minePic.dataset.i = data.me.avatar; ui.minePic.replaceChildren(avatar(data.me.avatar)); }
  ui.minePic.firstChild.mood(fresh(data.me.state));
  for (const k in ui.sliders) {
    const { tip, wish } = ui.sliders[k], s = data.me.state[k], text = data.me.wishes[k];
    tip.hidden = !s || s.v < ORANGE || isStale(s.at);
    wish.textContent = text ? `Hilft dir: ${text}` : "Was würde dir helfen?";
  }
}

function render() {
  if (!ui) buildMain();
  const { groups, people, me } = data;
  let gid = store.get("gruppe");
  if (!groups.some(g => g.id === gid)) gid = groups[0]?.id;
  ui.tabs.hidden = groups.length < 2;
  ui.tabs.replaceChildren(...groups.map(g => h("button", {
    type: "button", class: "chip", "aria-pressed": String(g.id === gid), onclick: () => { store.set("gruppe", g.id); render(); },
  }, g.name)));

  const ids = groups.find(g => g.id === gid)?.people ?? [];
  for (const id of views.keys()) if (!people[id]) views.delete(id);
  const els = ids.map(id => {
    if (!views.has(id)) views.set(id, new PersonView(id));
    const v = views.get(id);
    v.update(people[id], ids.length > 1);
    return v.el;
  });
  // Nur umbauen, wenn sich die Reihenfolge ändert, sonst brechen laufende Animationen ab
  if (els.length !== ui.people.children.length || els.some((e, i) => ui.people.children[i] !== e)) ui.people.replaceChildren(...els);
  ui.people.hidden = !els.length;

  const note = !groups.length ? "connect" : pushState() === "aus" && !store.get("pushspäter") ? "push" : "";
  if (ui.note.dataset.kind !== note) {
    ui.note.dataset.kind = note;
    ui.note.replaceChildren(...(note === "connect" ? [h("div", { class: "note" },
      h("h2", {}, "Noch niemand verbunden"),
      h("p", {}, "Schick einen Code oder gib einen ein. Danach seht ihr gegenseitig, was ihr gerade braucht."),
      btn("Verbinden", () => openConnect(), "wide", "connect"))]
      : note === "push" ? [h("div", { class: "note" },
        h("h2", {}, "Nichts verpassen"),
        h("p", {}, "Bekomm eine Nachricht, wenn sich bei den anderen etwas ändert."),
        btn("Benachrichtigungen einschalten", e => attempt(async () => { await enablePush(); render(); }, e.currentTarget), "wide", "bell"),
        h("button", { type: "button", style: "display:block;margin:.5rem auto 0;min-height:2.75rem;font-weight:700;text-decoration:underline", onclick: () => { store.set("pushspäter", "1"); render(); } }, "Später"))]
        : []));
  }

  const known = new Set([...ui.got.children].map(x => x.dataset.id));
  const now = new Set(data.reactions.map(r => String(r.id)));
  for (const x of [...ui.got.children]) if (!now.has(x.dataset.id)) x.remove();
  let latest = null;
  for (const r of [...data.reactions].reverse()) {
    if (known.has(String(r.id))) continue;
    const el = h("div", { class: "got", "data-id": String(r.id) }, avatar(r.avatar),
      h("p", {}, h("strong", {}, REACTIONS[r.kind][0]), `${r.name}, ${ago(r.at)}`),
      round("close", "Ausblenden", () => { el.remove(); attempt(() => api("DELETE", `/reaction/${r.id}`)); }));
    ui.got.prepend(el);
    latest = r;
  }
  if (latest && latest.id > Number(store.get("szene"))) { // jede Reaktion spielt nur einmal
    store.set("szene", String(latest.id));
    scene(latest.kind, latest.avatar, me.avatar, REACTIONS[latest.kind][0], `von ${latest.name}`);
  }

  for (const k in ui.sliders) ui.sliders[k].update(me.state[k]);
  renderMineHead();
}

let refreshing = null, again = false;
function refresh() {
  if (refreshing) { again = true; return refreshing; }
  refreshing = (async () => {
    do {
      again = false;
      const d = await api("GET", "/me");
      offset = d.now - Date.now() / 1000;
      for (const k in dirty) d.me.state[k] = { v: dirty[k], at: d.now };
      const before = data && new Set(Object.keys(data.people));
      data = d;
      if (updateApp()) return;
      render();
      hold.sync(d.held_by);
      const joined = before && Object.values(d.people).filter(p => !before.has(p.id));
      if (joined?.length) {
        document.querySelector("dialog[data-connect]")?.close();
        buzz([30, 60, 30]);
        const names = joined.map(p => p.name).join(", ");
        toast(`Verbunden mit ${names}`);
        scene("verbunden", d.me.avatar, joined[0].avatar, "Verbunden", `mit ${names}`);
      }
    } while (again);
  })().finally(() => { refreshing = null; });
  return refreshing;
}
// ---------- Neue Version ----------
let touched = 0, shown = Date.now();
for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => { touched = Date.now(); }, { passive: true });
/** Lädt neu, wenn der Server eine neuere Oberfläche hat und gerade niemand etwas macht. */
function updateApp() {
  if (VERSION.startsWith("__") || data.version === VERSION) return false;
  const back = Date.now() - shown < 5000 && touched < shown, idle = Date.now() - touched > 20_000;
  if (!(back || idle) || hold.active || sending || Object.keys(dirty).length || document.querySelector("dialog, .scene")) return false;
  try {
    if (sessionStorage.getItem("version") === data.version) return false; // hat schon nicht geklappt, keine Schleife
    sessionStorage.setItem("version", data.version);
    sessionStorage.setItem("neu", "1");
  } catch { return false; }
  location.reload();
  return true;
}

const quietRefresh = () => refresh().catch(e => { if (e.status === 401) boot(); });

// ---------- Verbinden ----------
function openConnect(prefill = "") {
  const mine = h("div", { style: "display:grid;gap:.75rem" }), cam = h("div");
  const create = async gid => {
    const inv = await api("POST", "/invite", { group_id: gid });
    mine.replaceChildren(ticket(inv),
      btn("Code verschicken", () => share("Halt mich", `Verbinde dich mit mir in „Halt mich“. Code: ${prettyCode(inv.code)} (10 Minuten gültig)`.replace("10 Minuten", `${Math.round((inv.expires - serverNow()) / 60)} Minuten`), inv.url), "wide", "share"),
      btn("Neuen Code holen", e => attempt(() => create(gid), e.currentTarget), "quiet"));
  };
  const input = h("input", {
    class: "input code", inputmode: "numeric", autocomplete: "off", placeholder: "1234 5678", maxLength: 9, "aria-label": "Code eingeben", value: prettyCode(prefill),
    oninput: () => { const c = input.value.replace(/\D/g, "").slice(0, 8); input.value = c.length > 4 ? `${c.slice(0, 4)} ${c.slice(4)}` : c; },
  });
  const submit = h("button", { class: "btn main" }, "Verbinden");
  const join = () => attempt(async () => {
    const r = await api("POST", "/join", { code: input.value });
    store.set("einladung", null); store.set("gruppe", r.group_id);
    await refresh();
    d.close();
  }, submit);
  const pick = (value, text, checked) => h("label", { class: "chip" }, h("input", { type: "radio", name: "ziel", checked, onchange: () => attempt(() => create(value)) }), text);
  const enter = [
    h("h3", {}, "Code bekommen?"),
    h("form", { class: "row", onsubmit: e => { e.preventDefault(); join(); } }, input, submit),
    btn("QR-Code scannen", e => attempt(async () => { const c = await scan(cam, "v"); if (c) { input.value = prettyCode(c); await join(); } }, e.currentTarget), "wide", "scan"), cam,
  ];
  const { groups } = data;
  const current = groups.find(g => g.id === store.get("gruppe"))?.id ?? groups[0]?.id ?? null;
  const give = [
    h("h3", {}, "Jemanden einladen"),
    h("p", {}, "QR-Code zeigen oder Code verschicken, wenn ihr nicht am selben Ort seid."),
    groups.length > 0 && h("div", { class: "chips", role: "radiogroup", "aria-label": "Wohin einladen" },
      groups.map(g => pick(g.id, `Zu „${g.name}“`, g.id === current)), pick(null, "Neue Gruppe", false)),
    groups.length > 0 && h("p", {}, "In einer Gruppe sehen sich alle gegenseitig."),
    mine,
  ];
  const d = sheet("Verbinden", ...(prefill ? [...enter, ...give] : [...give, ...enter]));
  d.dataset.connect = "1";
  attempt(() => create(current));
}

// ---------- Was hilft ----------
function openWishes(focus) {
  const inputs = Object.keys(SCALES).map(k => h("input", { class: "input", name: k, maxLength: 60, autocomplete: "off", placeholder: `Zum Beispiel ${WISH_IDEAS[k]}`, value: data.me.wishes[k] ?? "" }));
  const submit = h("button", { class: "btn main wide" }, "Speichern");
  const d = sheet("Was hilft dir?",
    h("p", {}, "Die anderen sehen deinen Tipp nur, solange du bei Orange oder Rot stehst."),
    h("form", { class: "wishform", onsubmit: e => {
      e.preventDefault();
      attempt(async () => {
        await api("PATCH", "/settings", { wishes: Object.fromEntries(inputs.map(i => [i.name, i.value])) });
        await refresh(); d.close(); toast("Gespeichert");
      }, submit);
    } }, inputs.map(i => h("label", { class: "field-label" }, `Wenn ich ${SCALES[i.name][0].toLowerCase()} bin`, i)), submit));
  if (focus) inputs.find(i => i.name === focus).focus();
}

// ---------- Verlauf ----------
async function openHistory() {
  const rows = await attempt(() => api("GET", "/history"));
  if (!rows) return;
  const empty = () => h("p", {}, "Noch leer. Jede Änderung landet hier, sichtbar nur für dich.");
  const list = h("ul", { class: "list past" }, rows.map(r => {
    const li = h("li", {}, h("div", {}, new Date(r.at * 1000).toLocaleString("de-DE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
      cells(Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, { v }])))),
      round("close", "Eintrag löschen", e => attempt(async () => { await api("DELETE", `/history/${r.id}`); li.remove(); if (!list.children.length) d.body.replaceChildren(empty()); }, e.currentTarget)));
    return li;
  }));
  const d = sheet("Dein Verlauf", ...(rows.length
    ? [h("p", {}, "Nur du siehst das."), list,
      armed("Alles löschen", "Wirklich alles löschen?", async () => { await api("DELETE", "/history"); d.body.replaceChildren(empty()); })]
    : [empty()]));
}

// ---------- Einstellungen ----------
function openSettings() {
  const save = ch => attempt(async () => { await api("PATCH", "/settings", ch); await refresh(); });
  const toggle = (text, key, on = data.me[key]) => h("label", { class: "switch" }, h("span", {}, text),
    h("input", { type: "checkbox", role: "switch", checked: on, onchange: e => save({ [key]: e.target.checked }).then(() => key === "arrival" && drawArrival()) }));

  const name = h("input", {
    class: "input", maxLength: 24, value: data.me.name, "aria-label": "Dein Name", autocomplete: "off",
    onchange: () => name.value.trim() ? save({ name: name.value }) : (name.value = data.me.name),
  });

  // Benachrichtigungen
  const push = h("div", { style: "display:grid;gap:.6rem" });
  const drawPush = () => {
    const s = pushState();
    push.replaceChildren(...(s === "an"
      ? [btn("Testnachricht schicken", e => attempt(async () => { const r = await api("POST", "/push-test"); toast(r.devices ? "Ist unterwegs" : "Kein Gerät angemeldet. Schalte sie nochmal ein."); if (!r.devices) { store.set("push", null); drawPush(); } }, e.currentTarget), "wide", "bell")]
      : s === "gesperrt" ? [h("p", {}, "Benachrichtigungen sind gesperrt. Erlaub sie für „Halt mich“ in den Einstellungen deines Geräts.")]
        : s === "unmöglich" ? [h("p", {}, isIOS && !installed ? "Leg die App auf den Home-Bildschirm, dann gehen auch Benachrichtigungen." : "Dieser Browser kann keine Benachrichtigungen.")]
          : [btn("Auf diesem Gerät einschalten", e => attempt(async () => { await enablePush(); drawPush(); render(); }, e.currentTarget), "main wide", "bell")]));
  };
  drawPush();
  const level = (v, text) => h("label", { class: "chip" }, h("input", { type: "radio", name: "level", checked: data.me.push_level === v, onchange: () => save({ push_level: v }) }), text);

  // Erinnerungen
  const times = h("div", { class: "times" });
  let timesTimer;
  const saveTimes = () => { clearTimeout(timesTimer); timesTimer = setTimeout(() => save({ remind_times: [...times.querySelectorAll("input")].map(i => i.value).filter(Boolean) }), 700); };
  const addTime = v => {
    const box = h("div", { class: "time" }, h("input", { type: "time", value: v, "aria-label": "Uhrzeit", onchange: saveTimes }),
      h("button", { type: "button", "aria-label": "Uhrzeit entfernen", onclick: () => { box.remove(); more.hidden = false; saveTimes(); } }, icon("close")));
    more.before(box);
    more.hidden = times.querySelectorAll(".time").length >= 6;
  };
  const more = btn("Uhrzeit", () => { addTime("12:00"); saveTimes(); }, "", "plus");
  times.append(more);
  data.me.remind_times.forEach(addTime);

  // Ankunft
  const arrival = h("div", { style: "display:grid;gap:.75rem" });
  const drawArrival = () => {
    const { arrival_url: url, arrival_due: due } = data.me;
    if (!url) return arrival.replaceChildren();
    const li = t => h("li", {}, t);
    arrival.replaceChildren(
      h("div", { class: "url" }, url),
      h("div", { class: "row" }, btn("Kopieren", () => copy(url), "wide", "copy"),
        btn("Testen", e => attempt(async () => { await api("GET", new URL(url).pathname.replace(/^\/api/, "")); await refresh(); drawArrival(); }, e.currentTarget), "wide")),
      due && h("p", {}, `Ankunft ist gemeldet. Erinnerung kommt um ${new Date(due * 1000).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr.`),
      h("details", { open: isIOS }, h("summary", {}, "So geht's auf dem iPhone"), h("ol", { class: "how" },
        li("Adresse oben kopieren."), li("App „Kurzbefehle“ öffnen, unten „Automation“, dann „Neue Automation“."),
        li("„Ankommen“ wählen und dein Zuhause als Ort setzen."), li("„Sofort ausführen“ einschalten, dann „Weiter“."),
        li("Aktion „Inhalte von URL abrufen“ suchen und die Adresse einfügen."), li("Fertig. Dein Standort bleibt auf dem Handy."))),
      h("details", { open: isAndroid }, h("summary", {}, "So geht's auf Android"), h("ol", { class: "how" },
        li("Adresse oben kopieren."), li("Automations-App installieren, zum Beispiel MacroDroid."),
        li("Auslöser: Ankunft am Ort (Geofence) oder Verbindung mit deinem WLAN."), li("Aktion: HTTP-Anfrage (GET) an die Adresse."))));
  };
  drawArrival();

  // Gruppen
  const groups = data.groups.map(g => {
    const n = h("input", { class: "input", maxLength: 24, value: g.name, "aria-label": "Name der Gruppe", onchange: () => n.value.trim() ? attempt(async () => { await api("PATCH", `/group/${g.id}`, { name: n.value }); await refresh(); }) : (n.value = g.name) });
    const li = h("li", {}, h("div", {}, n, h("small", { style: "margin-top:.3rem" }, `mit ${g.people.map(p => data.people[p].name).join(", ")}`)),
      armed("Austreten", "Wirklich?", async () => { await api("DELETE", `/group/${g.id}`); li.remove(); await refresh(); }));
    return li;
  });

  // Geräte
  const move = h("div", { style: "display:grid;gap:.75rem" });
  const devices = data.devices.map(dev => {
    const li = h("li", {}, h("div", {}, dev.label, h("small", {}, dev.id === data.device ? "dieses Gerät" : `zuletzt ${ago(dev.seen)}`)),
      dev.id !== data.device && armed("Abmelden", "Wirklich?", async () => { await api("DELETE", `/device/${dev.id}`); li.remove(); await refresh(); }));
    return li;
  });

  const d = sheet("Einstellungen",
    h("h3", {}, "Du"), name, avatarPicker(data.me.avatar, i => save({ avatar: i })),
    btn("Was hilft dir?", () => openWishes(), "wide", "tipp"),
    h("h3", {}, "Benachrichtigungen"), push,
    h("p", {}, "Wenn sich bei den anderen etwas ändert:"),
    h("div", { class: "chips", role: "radiogroup", "aria-label": "Wann benachrichtigen" }, level("all", "Immer"), level("orange", "Erst ab Orange"), level("none", "Nie")),
    toggle("Text auf dem Sperrbildschirm verbergen", "push_private"),
    h("h3", {}, "Erinnerungen"), toggle("An den Check-in erinnern", "remind_on"), times,
    toggle("15 Minuten nach Ankunft zuhause", "arrival", !!data.me.arrival_url), arrival,
    groups.length > 0 && h("h3", {}, "Gruppen"), groups.length > 0 && h("ul", { class: "list" }, groups),
    h("h3", {}, "Handy wechseln"),
    h("p", {}, "Zeig den QR-Code deinem neuen Handy. Wer ihn scannt, ist du, also nicht weitergeben."),
    btn("QR-Code zeigen", e => attempt(async () => { move.replaceChildren(ticket(await api("POST", "/transfer"), true)); }, e.currentTarget), "wide", "scan"),
    btn("Neuen Schlüssel erstellen", e => attempt(async () => {
      const r = await api("POST", "/recovery");
      move.replaceChildren(...recoveryBox(r.recovery, data.me.name), h("p", {}, "Dein alter Schlüssel gilt ab jetzt nicht mehr."));
    }, e.currentTarget), "wide"), move,
    h("ul", { class: "list" }, devices),
    h("h3", {}, "Profil löschen"), h("p", {}, "Löscht dich, deinen Verlauf und alle Verbindungen. Das lässt sich nicht rückgängig machen."),
    armed("Profil löschen", "Ja, endgültig löschen", async () => {
      await api("DELETE", "/person"); d.close();
      store.set("push", null); store.set("gruppe", null);
      await boot();
    }));
}

// ---------- Los ----------
let events;
function listen() {
  if (events && events.readyState !== EventSource.CLOSED) return;
  events = new EventSource("/api/events");
  events.onmessage = quietRefresh;
  events.addEventListener("hold", e => { const { from, on } = JSON.parse(e.data); if (data?.people[from]) hold.incoming(from, on); });
  events.onopen = quietRefresh; // nach Unterbrechung Verpasstes nachladen
}

async function boot() {
  const link = parseCode(location.hash);
  if (link) {
    history.replaceState(null, "", "/");
    if (link.kind === "v") store.set("einladung", link.code);
  }
  hold.finish(); hold.sync([]);
  data = ui = null; views.clear(); forget();
  try {
    await refresh();
  } catch (e) {
    events?.close(); events = null;
    if (e.status === 401) {
      if (link?.kind === "p") return showRestore(link.code);
      return (isIOS || isAndroid) && !installed && !store.get("browser") ? showInstall() : showCreate();
    }
    return screen("error", h("h1", {}, "Keine Verbindung"), h("p", {}, e.message), btn("Nochmal versuchen", boot, "main wide"));
  }
  listen();
  try { if (sessionStorage.getItem("neu")) { sessionStorage.removeItem("neu"); toast("Neue Version geladen"); } } catch { /* privat */ }
  navigator.clearAppBadge?.().catch(() => {});
  if (pushState() === "an") subscribe().catch(e => console.warn("Push-Abo nicht erneuert", e));
  const invited = store.get("einladung");
  if (invited) { store.set("einladung", null); openConnect(invited); }
}

addEventListener("hashchange", () => parseCode(location.hash) && boot());
addEventListener("online", () => { if (data) { sendMine(); quietRefresh(); } });
document.addEventListener("visibilitychange", () => {
  if (!data) return;
  if (document.hidden) { if (Object.keys(dirty).length) sendMine(); return; }
  shown = Date.now();
  navigator.clearAppBadge?.().catch(() => {});
  listen(); quietRefresh();
});
setInterval(() => { if (data && !document.hidden && !updateApp()) render(); }, 60_000); // "vor 5 Min." aktuell halten

navigator.serviceWorker?.register("/sw.js").catch(e => console.warn("Service Worker", e));
boot();
