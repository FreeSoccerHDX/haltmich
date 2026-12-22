"""Halt mich: HALT-Skalen teilen, mit Push-Nachrichten."""
import asyncio
import hashlib
import json
import logging
import os
import re
import secrets
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints

from .db import DB
from .push import Pusher, endpoint_ok

log = logging.getLogger("haltmich")
STATIC = Path(__file__).resolve().parent.parent / "static"

# Gleiche Texte wie in static/app.js
SCALES = {
    "H": ("Hungrig", ["satt & happy", "kleiner Snack?", "Magen knurrt", "Riesenhunger", "Hangry"]),
    "A": ("Ärgerlich", ["alles gut", "leicht genervt", "Wut im Bauch", "ziemlich sauer", "Vulkan-Modus!"]),
    "L": ("Einsam", ["gut verbunden", "kurz allein", "fühle mich allein", "sehr einsam", "Nähe dringend!"]),
    "T": ("Müde", ["fit wie ein Turnschuh", "etwas schlapp", "Akku halb leer", "Akku fast leer", "Bitte aufladen!"]),
    "S": ("Gestresst", ["tiefenentspannt", "bisschen was los", "Kopf ist voll", "alles zu viel", "Land unter!"]),
}
REACTIONS = {"unterwegs": "Bin unterwegs", "snack": "Ich bring Snack",
             "umarmung": "Umarmung für dich", "anruf": "Ich ruf dich an", "entlasten": "Ich übernehm was"}
ORANGE = 3
QUIET = 20            # Sekunden Ruhe, bevor die anderen benachrichtigt werden
QUIET_MAX = 120       # spätestens dann geht die Nachricht raus
ARRIVAL_DELAY = 15 * 60
STALE = 12 * 3600     # so lange gilt ein Eintrag, wie in static/app.js
HOLD_SECONDS = 10     # so lange gilt ein Halten ohne neues Lebenszeichen
HOLD_PUSH_GAP = 600   # höchstens so oft eine Nachricht, dass jemand einen hält
REMIND_WINDOW = 10    # Minuten, in denen eine verpasste Erinnerung noch nachgeholt wird
MAX_MEMBERS = 20
COOKIE = "haltmich"
COOKIE_AGE = 400 * 86400
# ohne 0/O und 1/I/L, damit man sich beim Abtippen nicht vertut
ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


def now() -> int:
    return int(time.time())


def digest(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def long_code() -> str:
    raw = "".join(secrets.choice(ALPHABET) for _ in range(16))
    return "-".join(raw[i:i + 4] for i in range(0, 16, 4))


def clean_code(s: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", s.upper())


def zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except Exception:
        return ZoneInfo("Europe/Berlin")


def device_label(ua: str) -> str:
    for key, label in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"),
                       ("Windows", "Windows"), ("Macintosh", "Mac"), ("Linux", "Linux")):
        if key in ua:
            return label
    return "Gerät"


def static_version() -> str:
    """Ändert sich mit jeder Datei der Oberfläche. Offene Apps merken daran, dass sie neu laden müssen."""
    h = hashlib.sha256()
    for f in sorted(STATIC.rglob("*")):
        if f.is_file():
            h.update(f.relative_to(STATIC).as_posix().encode() + b"\0" + f.read_bytes())
    return h.hexdigest()[:12]


def due_day(local: datetime, hhmm: str) -> str | None:
    """Tag der Erinnerung, falls sie innerhalb von REMIND_WINDOW fällig war."""
    h, m = map(int, hhmm.split(":"))
    target = local.replace(hour=h, minute=m, second=0, microsecond=0)
    if target > local:
        target -= timedelta(days=1)
    return target.date().isoformat() if local - target < timedelta(minutes=REMIND_WINDOW) else None


class Limiter:
    """Zählt Ereignisse pro Schlüssel in einem Zeitfenster."""

    def __init__(self, limit: int, window: int):
        self.limit, self.window, self.hits = limit, window, defaultdict(deque)

    def full(self, key: str) -> bool:
        q = self.hits.get(key)
        while q and q[0] <= now() - self.window:
            q.popleft()
        return bool(q) and len(q) >= self.limit

    def hit(self, key: str):
        if len(self.hits) > 10000:
            self.hits.clear()
        self.hits[key].append(now())


class Hub:
    """Sagt offenen Apps, dass sie neu laden sollen, oder schickt ihnen ein Ereignis."""

    def __init__(self):
        self.loop, self.queues = None, defaultdict(dict)

    def notify(self, person_ids, message: str = "data: neu\n\n"):
        if self.loop and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self._put, set(person_ids), message)

    def _put(self, ids, message):
        for pid in ids:
            for q in self.queues.get(pid, {}).values():
                q.pop(message, None)  # gleiche Nachricht nur einmal, dafür an letzter Stelle
                q[message] = True
                q.ready.set()


class Outbox(dict):
    """Noch nicht gesendete Nachrichten einer offenen App, in Reihenfolge."""

    def __init__(self):
        super().__init__()
        self.ready = asyncio.Event()


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=24)]
Scale = Literal["H", "A", "L", "T", "S"]
Level = Annotated[int, Field(strict=True, ge=0, le=4)]
Wish = Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)]
HHMM = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]


class PersonIn(BaseModel):
    name: Name
    avatar: int = Field(ge=0, le=7)
    tz: str = Field("Europe/Berlin", max_length=64)


class CodeIn(BaseModel):
    code: str = Field(max_length=40)


class StateIn(BaseModel):
    values: dict[Scale, Level] = Field(min_length=1)


class InviteIn(BaseModel):
    group_id: str | None = None


class GroupIn(BaseModel):
    name: Name


class ReactionIn(BaseModel):
    to: str
    kind: Literal["unterwegs", "snack", "umarmung", "anruf", "entlasten"]


class HoldIn(BaseModel):
    to: str
    on: bool


class Keys(BaseModel):
    p256dh: str = Field(max_length=200)
    auth: str = Field(max_length=100)


class SubscriptionIn(BaseModel):
    endpoint: str = Field(max_length=2000)
    keys: Keys


class SettingsIn(BaseModel):
    name: Name | None = None
    avatar: int | None = Field(None, ge=0, le=7)
    push_level: Literal["all", "orange", "none"] | None = None
    push_private: bool | None = None
    remind_on: bool | None = None
    remind_times: list[HHMM] | None = Field(None, max_length=6)
    tz: str | None = Field(None, max_length=64)
    arrival: bool | None = None
    wishes: dict[Scale, Wish] | None = None


def create_app(data_dir: str | None = None, public_url: str | None = None, ticker: bool = True) -> FastAPI:
    data = Path(data_dir or os.environ.get("DATA_DIR", "data"))
    data.mkdir(parents=True, exist_ok=True)
    base = (public_url or os.environ.get("PUBLIC_URL") or "http://localhost:8000").rstrip("/")
    invite_seconds = int(os.environ.get("INVITE_MINUTES", "10")) * 60
    subject = os.environ.get("VAPID_SUBJECT") or (base if base.startswith("https") else "mailto:admin@example.com")

    db = DB(data / "haltmich.db")
    pusher = Pusher(db, data, subject)
    hub = Hub()
    code_fail, code_fail_all = Limiter(10, 600), Limiter(300, 600)
    signup, per_minute = Limiter(20, 3600), Limiter(10, 60)
    hold_rate = Limiter(60, 60)
    holds: dict[str, tuple[str, int]] = {}  # wer hält gerade wen, bis wann
    hold_pushed: dict[tuple[str, str], int] = defaultdict(int)
    version = static_version()
    page = (STATIC / "index.html").read_text("utf-8").replace("__VERSION__", version)

    # ---------- Hilfen ----------
    def ip(req: Request) -> str:
        # Letzter Eintrag stammt vom eigenen Reverse Proxy, frühere kann der Aufrufer fälschen.
        fwd = req.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        return fwd or (req.client.host if req.client else "?")

    def guard_codes(req: Request):
        if code_fail.full(ip(req)) or code_fail_all.full("*"):
            raise HTTPException(429, "Zu viele Versuche. Warte 10 Minuten und probier es dann nochmal.")

    def bad_code(req: Request, text: str):
        code_fail.hit(ip(req))
        code_fail_all.hit("*")
        raise HTTPException(404, text)

    def peers(pid: str) -> list[str]:
        return [r[0] for r in db.all(
            "SELECT DISTINCT b.person_id FROM member a JOIN member b ON a.group_id=b.group_id "
            "WHERE a.person_id=? AND b.person_id<>?", pid, pid)]

    def name_of(pid: str) -> str:
        return db.one("SELECT name FROM person WHERE id=?", pid)[0]

    def state_of(pid: str) -> dict:
        return {r["scale"]: {"v": r["value"], "at": r["at"]}
                for r in db.all("SELECT * FROM state WHERE person_id=?", pid)}

    def wishes_of(pid: str) -> dict:
        return {r["scale"]: r["text"] for r in db.all("SELECT scale, text FROM wish WHERE person_id=?", pid)}

    def wishes_now(pid: str, state: dict) -> dict:
        """Was der Person gerade hilft: nur für Skalen, die aktuell ab Orange stehen."""
        return {k: text for k, text in wishes_of(pid).items()
                if k in state and state[k]["v"] >= ORANGE and state[k]["at"] > now() - STALE}

    def is_holding(a: str, b: str) -> bool:
        to, until = holds.get(a, ("", 0))
        return to == b and until > now()

    def set_cookie(res: Response, token: str):
        res.set_cookie(COOKIE, token, max_age=COOKIE_AGE, httponly=True, samesite="lax",
                       secure=base.startswith("https"), path="/")

    def add_device(pid: str, req: Request, res: Response):
        token = secrets.token_urlsafe(32)
        db.run("INSERT INTO device VALUES(?,?,?,?,?,?)", secrets.token_hex(8), pid, digest(token),
               device_label(req.headers.get("user-agent", "")), now(), now())
        set_cookie(res, token)

    def auth(req: Request):
        token = req.cookies.get(COOKIE)
        row = token and db.one("SELECT id, person_id, seen FROM device WHERE token_hash=?", digest(token))
        if not row:
            raise HTTPException(401, "Auf diesem Gerät ist noch niemand angemeldet.")
        if row["seen"] < now() - 300:
            db.run("UPDATE device SET seen=? WHERE id=?", now(), row["id"])
        return row

    def need_member(gid: str, pid: str):
        if not db.one("SELECT 1 FROM member WHERE group_id=? AND person_id=?", gid, pid):
            raise HTTPException(404, "Diese Gruppe gibt es nicht.")

    def drop_empty_groups():
        db.run("DELETE FROM grp WHERE id NOT IN (SELECT group_id FROM member)")

    def mark_reminded(pid: str, day: str, hhmm: str) -> bool:
        return db.run("INSERT OR IGNORE INTO reminded VALUES(?,?,?)", pid, day, hhmm) > 0

    def skip_past_reminders(pid: str):
        """Gerade eingestellte Zeiten, die eben vorbei sind, nicht sofort nachholen."""
        p = db.one("SELECT tz, remind_times FROM person WHERE id=?", pid)
        local = datetime.fromtimestamp(now(), zone(p["tz"]))
        for hhmm in filter(None, p["remind_times"].split(",")):
            if day := due_day(local, hhmm):
                mark_reminded(pid, day, hhmm)

    def hold_event(pid: str, on: bool) -> str:
        return f"event: hold\ndata: {json.dumps({'from': pid, 'on': on})}\n\n"

    Me = Annotated[Any, Depends(auth)]

    # ---------- Zeitgesteuertes ----------
    def flush(pid: str, baseline: dict):
        """Eine Änderungsrunde ist vorbei: Verlauf schreiben, andere benachrichtigen."""
        cur = {k: s["v"] for k, s in state_of(pid).items()}
        changed = [k for k in SCALES if k in cur and cur[k] != baseline.get(k)]
        if not changed:
            return
        db.run("INSERT INTO history(person_id, at, vals) VALUES(?,?,?)", pid, now(), json.dumps(cur))
        name = name_of(pid)
        wishes = wishes_of(pid)
        text = "\n".join(
            f"{SCALES[k][0]}: {SCALES[k][1][cur[k]]}"
            + (f"\nHilft: {wishes[k]}" if cur[k] >= ORANGE and k in wishes else "") for k in changed)
        for other in peers(pid):
            p = db.one("SELECT push_level, push_private FROM person WHERE id=?", other)
            if p["push_level"] == "none" or (
                    p["push_level"] == "orange" and max(cur[k] for k in changed) < ORANGE):
                continue
            if p["push_private"]:
                pusher.send(other, "Halt mich", f"{name} hat etwas geändert", f"state-{pid}")
            else:
                pusher.send(other, name, text, f"state-{pid}")

    def tick():
        t = now()
        for r in db.all("SELECT * FROM pending WHERE due<=?", t):
            with db.tx():
                # Nur wenn inzwischen keine neue Änderung die Frist verschoben hat
                if db.run("DELETE FROM pending WHERE person_id=? AND due<=?", r["person_id"], t):
                    flush(r["person_id"], json.loads(r["baseline"]))
        for r in db.all("SELECT person_id FROM arrival WHERE due<=?", t):
            if db.run("DELETE FROM arrival WHERE person_id=?", r[0]):
                pusher.send(r[0], "Zuhause angekommen?", "Wie geht's dir gerade? Kurz eintragen.", "reminder")
        for p in db.all("SELECT id, tz, remind_times FROM person WHERE remind_on=1"):
            local = datetime.fromtimestamp(t, zone(p["tz"]))
            for hhmm in filter(None, p["remind_times"].split(",")):
                day = due_day(local, hhmm)
                if day and mark_reminded(p["id"], day, hhmm):
                    pusher.send(p["id"], "Zeit für deinen Check-in",
                                "Hungrig, ärgerlich, einsam, müde, gestresst? Schieb kurz nach.", "reminder")
        db.run("DELETE FROM invite WHERE expires<=?", t)
        db.run("DELETE FROM transfer WHERE expires<=?", t)
        db.run("DELETE FROM reaction WHERE at<=?", t - 86400)
        db.run("DELETE FROM reminded WHERE day<?", (datetime.fromtimestamp(t) - timedelta(days=3)).date().isoformat())

    async def ticker_loop():
        while True:
            try:
                await asyncio.to_thread(tick)
            except Exception:
                log.exception("Fehler im Zeitgeber")
            await asyncio.sleep(2)

    @asynccontextmanager
    async def lifespan(_):
        hub.loop = asyncio.get_running_loop()
        task = asyncio.create_task(ticker_loop()) if ticker else None
        yield
        if task:
            task.cancel()
        pusher.pool.shutdown(wait=False)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.db, app.state.pusher, app.state.tick = db, pusher, tick

    @app.middleware("http")
    async def headers(req: Request, call_next):
        origin = req.headers.get("origin")
        if req.method not in ("GET", "HEAD") and origin and urlsplit(origin).netloc != req.headers.get("host"):
            return JSONResponse({"detail": "Fremde Herkunft"}, 403)
        res = await call_next(req)
        res.headers.setdefault("Cache-Control", "no-store" if req.url.path.startswith("/api") else "no-cache")
        res.headers["X-Content-Type-Options"] = "nosniff"
        res.headers["Referrer-Policy"] = "no-referrer"
        res.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        return res

    # ---------- Person und Geräte ----------
    @app.get("/api/health")
    def health():
        db.one("SELECT 1")
        return {"ok": True}

    @app.post("/api/person")
    def create_person(body: PersonIn, req: Request, res: Response):
        if signup.full(ip(req)):
            raise HTTPException(429, "Zu viele neue Profile. Probier es in einer Stunde nochmal.")
        signup.hit(ip(req))
        pid, code = secrets.token_hex(8), long_code()
        with db.tx():
            db.run("INSERT INTO person(id,name,avatar,created,recovery_hash,tz) VALUES(?,?,?,?,?,?)",
                   pid, body.name, body.avatar, now(), digest(clean_code(code)), zone(body.tz).key)
            skip_past_reminders(pid)
            add_device(pid, req, res)
        return {"recovery": code}

    @app.post("/api/restore")
    def restore(body: CodeIn, req: Request, res: Response):
        """Person auf neuem Gerät: Wiederherstellungs-Code oder kurzlebiger Umzugs-Code."""
        guard_codes(req)
        h = digest(clean_code(body.code))
        with db.tx():
            row = db.one("SELECT person_id FROM transfer WHERE code_hash=? AND expires>?", h, now())
            if row:
                db.run("DELETE FROM transfer WHERE code_hash=?", h)
            else:
                row = db.one("SELECT id FROM person WHERE recovery_hash=?", h)
            if row:
                add_device(row[0], req, res)
        if not row:
            bad_code(req, "Dieser Code passt zu keinem Profil. Prüf die Zeichen oder hol dir einen neuen.")
        return {"ok": True}

    @app.post("/api/recovery")
    def new_recovery(me: Me):
        code = long_code()
        db.run("UPDATE person SET recovery_hash=? WHERE id=?", digest(clean_code(code)), me["person_id"])
        return {"recovery": code}

    @app.post("/api/transfer")
    def new_transfer(me: Me):
        code, exp = long_code(), now() + invite_seconds
        with db.tx():
            db.run("DELETE FROM transfer WHERE person_id=?", me["person_id"])
            db.run("INSERT INTO transfer VALUES(?,?,?)", digest(clean_code(code)), exp, me["person_id"])
        return {"code": code, "expires": exp, "url": f"{base}/#p={code}"}

    @app.delete("/api/device/{did}")
    def remove_device(did: str, me: Me, res: Response):
        if not db.run("DELETE FROM device WHERE id=? AND person_id=?", did, me["person_id"]):
            raise HTTPException(404, "Dieses Gerät ist schon abgemeldet.")
        if did == me["id"]:
            res.delete_cookie(COOKIE, path="/")
        hub.notify([me["person_id"]])
        return {"ok": True}

    @app.delete("/api/person")
    def delete_person(me: Me, res: Response):
        pid = me["person_id"]
        others = peers(pid)
        with db.tx():
            db.run("DELETE FROM person WHERE id=?", pid)
            drop_empty_groups()
        res.delete_cookie(COOKIE, path="/")
        hub.notify(others + [pid])
        return {"ok": True}

    @app.patch("/api/settings")
    def settings(body: SettingsIn, me: Me):
        pid, ch = me["person_id"], body.model_dump(exclude_none=True)
        with db.tx():
            if "tz" in ch:
                ch["tz"] = zone(ch["tz"]).key
            if "remind_times" in ch:
                ch["remind_times"] = ",".join(sorted(set(ch["remind_times"])))
            if "arrival" in ch:
                on = ch.pop("arrival")
                has = db.one("SELECT arrival_token FROM person WHERE id=?", pid)[0]
                if on != bool(has):
                    db.run("UPDATE person SET arrival_token=? WHERE id=?",
                           secrets.token_urlsafe(18) if on else None, pid)
                    db.run("DELETE FROM arrival WHERE person_id=?", pid)
            for k, text in ch.pop("wishes", {}).items():
                if text:
                    db.run("INSERT INTO wish VALUES(?,?,?) ON CONFLICT(person_id, scale) "
                           "DO UPDATE SET text=excluded.text", pid, k, text)
                else:
                    db.run("DELETE FROM wish WHERE person_id=? AND scale=?", pid, k)
            for col, val in ch.items():  # Spaltennamen kommen nur aus SettingsIn
                db.run(f"UPDATE person SET {col}=? WHERE id=?", val, pid)
            if {"remind_times", "remind_on", "tz"} & ch.keys():
                skip_past_reminders(pid)
        hub.notify(peers(pid) + [pid])
        return {"ok": True}

    # ---------- Alles für die Oberfläche ----------
    @app.get("/api/me")
    def overview(me: Me, req: Request, res: Response):
        pid = me["person_id"]
        set_cookie(res, req.cookies[COOKIE])  # Laufzeit verlängern
        with db.lock:
            p = db.one("SELECT * FROM person WHERE id=?", pid)
            groups = []
            for g in db.all("SELECT g.* FROM grp g JOIN member m ON m.group_id=g.id WHERE m.person_id=? "
                            "ORDER BY m.joined, g.created", pid):
                ids = [r[0] for r in db.all(
                    "SELECT person_id FROM member WHERE group_id=? AND person_id<>? ORDER BY joined", g["id"], pid)]
                if ids:  # Gruppen ohne andere sind nur offene Einladungen
                    groups.append({"id": g["id"], "name": g["name"], "people": ids})
            people = {}
            for o in peers(pid):
                r = db.one("SELECT id, name, avatar FROM person WHERE id=?", o)
                state = state_of(o)
                people[o] = {**dict(r), "state": state, "wishes": wishes_now(o, state)}
            return {
                "now": now(),
                "version": version,
                "vapid": pusher.public_key,
                "me": {
                    "id": pid, "name": p["name"], "avatar": p["avatar"], "state": state_of(pid),
                    "wishes": wishes_of(pid),
                    "push_level": p["push_level"], "push_private": bool(p["push_private"]),
                    "remind_on": bool(p["remind_on"]),
                    "remind_times": [x for x in p["remind_times"].split(",") if x],
                    "arrival_url": f"{base}/api/arrival/{p['arrival_token']}" if p["arrival_token"] else None,
                    "arrival_due": (db.one("SELECT due FROM arrival WHERE person_id=?", pid) or [None])[0],
                },
                "device": me["id"],
                "devices": [dict(r) for r in db.all(
                    "SELECT id, label, seen FROM device WHERE person_id=? ORDER BY seen DESC", pid)],
                "groups": groups, "people": people,
                "held_by": [o for o in people if is_holding(o, pid)],
                "reactions": [dict(r) for r in db.all(
                    "SELECT r.id, r.at, r.kind, r.from_id, p.name, p.avatar FROM reaction r "
                    "JOIN person p ON p.id=r.from_id WHERE r.to_id=? ORDER BY r.at DESC LIMIT 5", pid)],
            }

    @app.get("/api/events")
    async def events(req: Request):
        me = await asyncio.to_thread(auth, req)
        pid, q = me["person_id"], Outbox()

        async def stream():
            hub.queues[pid][id(q)] = q
            try:
                yield "retry: 3000\n\n"
                while True:
                    try:
                        await asyncio.wait_for(q.ready.wait(), 25)
                    except asyncio.TimeoutError:
                        yield ": da\n\n"
                        continue
                    q.ready.clear()
                    messages = "".join(q)
                    q.clear()
                    yield messages
            finally:
                hub.queues[pid].pop(id(q), None)
                if not hub.queues[pid]:
                    hub.queues.pop(pid, None)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})

    # ---------- Stand und Verlauf ----------
    @app.put("/api/state")
    def put_state(body: StateIn, me: Me):
        pid, t = me["person_id"], now()
        with db.tx():
            before = {k: s["v"] for k, s in state_of(pid).items()}
            for k, v in body.values.items():
                db.run("INSERT INTO state VALUES(?,?,?,?) ON CONFLICT(person_id, scale) "
                       "DO UPDATE SET value=excluded.value, at=excluded.at", pid, k, v, t)
            if any(before.get(k) != v for k, v in body.values.items()):
                db.run("INSERT INTO pending VALUES(?,?,?,?) ON CONFLICT(person_id) "
                       "DO UPDATE SET due=min(excluded.due, started+?)",
                       pid, t, t + QUIET, json.dumps(before), QUIET_MAX)
        hub.notify(peers(pid) + [pid])
        return {"at": t}

    @app.get("/api/history")
    def history(me: Me):
        return [{"id": r["id"], "at": r["at"], "values": json.loads(r["vals"])} for r in db.all(
            "SELECT * FROM history WHERE person_id=? ORDER BY at DESC, id DESC LIMIT 200", me["person_id"])]

    @app.delete("/api/history")
    def clear_history(me: Me):
        db.run("DELETE FROM history WHERE person_id=?", me["person_id"])
        return {"ok": True}

    @app.delete("/api/history/{hid}")
    def delete_history(hid: int, me: Me):
        db.run("DELETE FROM history WHERE id=? AND person_id=?", hid, me["person_id"])
        return {"ok": True}

    # ---------- Verbinden ----------
    @app.post("/api/invite")
    def invite(body: InviteIn, me: Me):
        pid, t = me["person_id"], now()
        with db.tx():
            gid = body.group_id
            if gid:
                need_member(gid, pid)
            else:  # angefangene Gruppe ohne andere weiterverwenden
                row = db.one("SELECT group_id FROM member WHERE person_id=? AND "
                             "(SELECT count(*) FROM member x WHERE x.group_id=member.group_id)=1", pid)
                gid = row[0] if row else secrets.token_hex(8)
                if not row:
                    db.run("INSERT INTO grp VALUES(?,?,?)", gid, "Wir", t)
                    db.run("INSERT INTO member VALUES(?,?,?)", gid, pid, t)
            db.run("DELETE FROM invite WHERE expires<=? OR (person_id=? AND group_id=?)", t, pid, gid)
            while True:
                code = f"{secrets.randbelow(10 ** 8):08d}"
                if db.run("INSERT OR IGNORE INTO invite VALUES(?,?,?,?)", digest(code), t + invite_seconds, gid, pid):
                    break
        return {"code": code, "expires": t + invite_seconds, "url": f"{base}/#v={code}"}

    @app.post("/api/join")
    def join(body: CodeIn, me: Me, req: Request):
        guard_codes(req)
        pid, h = me["person_id"], digest(re.sub(r"\D", "", body.code))
        with db.tx():
            inv = db.one("SELECT * FROM invite WHERE code_hash=? AND expires>?", h, now())
            if inv:
                gid = inv["group_id"]
                ids = [r[0] for r in db.all("SELECT person_id FROM member WHERE group_id=?", gid)]
                if inv["person_id"] == pid:
                    raise HTTPException(409, "Das ist dein eigener Code. Schick ihn der anderen Person.")
                if pid in ids:
                    raise HTTPException(409, "Ihr seid schon verbunden.")
                if len(ids) >= MAX_MEMBERS:
                    raise HTTPException(409, f"Diese Gruppe ist voll ({MAX_MEMBERS} Personen).")
                db.run("DELETE FROM invite WHERE code_hash=?", h)
                db.run("INSERT INTO member VALUES(?,?,?)", gid, pid, now())
        if not inv:
            bad_code(req, "Dieser Code gilt nicht oder nicht mehr. Lass dir einen neuen geben.")
        name = name_of(pid)
        for o in ids:
            pusher.send(o, "Verbunden!", f"{name} ist jetzt dabei", f"join-{pid}")
        hub.notify(ids + [pid])
        return {"group_id": gid}

    @app.patch("/api/group/{gid}")
    def rename_group(gid: str, body: GroupIn, me: Me):
        need_member(gid, me["person_id"])
        db.run("UPDATE grp SET name=? WHERE id=?", body.name, gid)
        hub.notify(peers(me["person_id"]) + [me["person_id"]])
        return {"ok": True}

    @app.delete("/api/group/{gid}")
    def leave_group(gid: str, me: Me):
        pid = me["person_id"]
        need_member(gid, pid)
        others = peers(pid)
        with db.tx():
            db.run("DELETE FROM member WHERE group_id=? AND person_id=?", gid, pid)
            db.run("DELETE FROM invite WHERE group_id=? AND person_id=?", gid, pid)
            drop_empty_groups()
        hub.notify(others + [pid])
        return {"ok": True}

    # ---------- Reaktionen ----------
    @app.post("/api/reaction")
    def react(body: ReactionIn, me: Me):
        pid = me["person_id"]
        if body.to not in peers(pid):
            raise HTTPException(404, "Ihr seid nicht mehr verbunden.")
        if per_minute.full(pid):
            raise HTTPException(429, "Kurz durchatmen, dann geht die nächste Reaktion raus.")
        per_minute.hit(pid)
        db.run("INSERT INTO reaction(at,kind,from_id,to_id) VALUES(?,?,?,?)", now(), body.kind, pid, body.to)
        name = name_of(pid)
        if db.one("SELECT push_private FROM person WHERE id=?", body.to)[0]:
            pusher.send(body.to, "Halt mich", f"{name} hat reagiert", f"react-{pid}")
        else:
            pusher.send(body.to, name, REACTIONS[body.kind], f"react-{pid}")
        hub.notify([body.to])
        return {"ok": True}

    @app.delete("/api/reaction/{rid}")
    def dismiss(rid: int, me: Me):
        db.run("DELETE FROM reaction WHERE id=? AND to_id=?", rid, me["person_id"])
        return {"ok": True}

    # ---------- Halten ----------
    @app.put("/api/hold")
    def hold(body: HoldIn, me: Me):
        """Solange jemand den Finger auf der Figur lässt, kommt das alle paar Sekunden."""
        pid, to, t = me["person_id"], body.to, now()
        if to not in peers(pid):
            raise HTTPException(404, "Ihr seid nicht mehr verbunden.")
        if body.on:
            if hold_rate.full(pid):
                raise HTTPException(429, "Kurz durchatmen, dann geht es weiter.")
            hold_rate.hit(pid)
            before, _ = holds.get(pid, ("", 0))
            if before and before != to:
                hub.notify([before], hold_event(pid, False))
            holds[pid] = (to, t + HOLD_SECONDS)
            if not is_holding(to, pid) and not hold_pushed[pid, to] > t - HOLD_PUSH_GAP:
                hold_pushed[pid, to] = t
                name = name_of(pid)
                if db.one("SELECT push_private FROM person WHERE id=?", to)[0]:
                    pusher.send(to, "Halt mich", f"{name} denkt an dich", f"hold-{pid}")
                else:
                    pusher.send(to, name, "Hält dich gerade. Halt zurück!", f"hold-{pid}")
        elif holds.get(pid, ("", 0))[0] == to:
            holds.pop(pid, None)
        hub.notify([to], hold_event(pid, body.on))
        # Genaue Uhrzeit, damit es auf beiden Handys im selben Takt pulsiert
        return {"back": is_holding(to, pid), "time": time.time()}

    # ---------- Push und Ankunft ----------
    @app.put("/api/subscription")
    def subscribe(body: SubscriptionIn, me: Me):
        if not endpoint_ok(body.endpoint):
            raise HTTPException(400, "Dieser Push-Dienst wird nicht unterstützt.")
        with db.tx():
            db.run("DELETE FROM subscription WHERE endpoint=? OR device_id=?", body.endpoint, me["id"])
            db.run("INSERT INTO subscription VALUES(?,?,?,?)",
                   me["id"], body.endpoint, body.keys.p256dh, body.keys.auth)
        return {"ok": True}

    @app.post("/api/push-test")
    def push_test(me: Me):
        key = "test-" + me["person_id"]
        if per_minute.full(key):
            raise HTTPException(429, "Warte kurz, bevor du noch einen Test schickst.")
        per_minute.hit(key)
        return {"devices": pusher.send(me["person_id"], "Klappt!",
                                       "So sieht eine Nachricht von Halt mich aus.", "test")}

    @app.api_route("/api/arrival/{token}", methods=["GET", "POST"])
    def arrived(token: str):
        """Wird von der Automation auf dem Handy aufgerufen, ohne Anmeldung."""
        row = db.one("SELECT id FROM person WHERE arrival_token=?", token)
        if not row:
            raise HTTPException(404, "Diese Adresse gilt nicht mehr.")
        db.run("INSERT OR IGNORE INTO arrival VALUES(?,?)", row[0], now() + ARRIVAL_DELAY)
        hub.notify([row[0]])
        return {"ok": True, "text": "Willkommen zuhause! Erinnerung kommt in 15 Minuten."}

    @app.get("/")
    def index():
        return HTMLResponse(page)

    app.mount("/", StaticFiles(directory=STATIC, html=True))
    return app
