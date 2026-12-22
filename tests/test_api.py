import base64
import time

import pytest
import requests
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi.testclient import TestClient

import app.main as m

SUB = {"endpoint": "https://web.push.apple.com/abc", "keys": {"p256dh": "x", "auth": "y"}}


@pytest.fixture
def world(tmp_path, monkeypatch):
    clock = [1_800_000_000]  # 15.01.2027, 09:00 in Berlin
    monkeypatch.setattr(m, "now", lambda: clock[0])
    app = m.create_app(str(tmp_path), "http://testserver", ticker=False)
    sent = []
    app.state.pusher.send = lambda pid, title, body, tag: sent.append((pid, title, body)) or 1

    class W:
        pass

    w = W()
    w.app, w.sent, w.clock = app, sent, clock

    def person(name):
        c = TestClient(app)
        c.recovery = c.post("/api/person", json={"name": name, "avatar": 1}).json()["recovery"]
        c.id = c.get("/api/me").json()["me"]["id"]
        c.patch("/api/settings", json={"remind_on": False})
        return c

    def connect(a, b, gid=None):
        code = a.post("/api/invite", json={"group_id": gid}).json()["code"]
        r = b.post("/api/join", json={"code": code})
        assert r.status_code == 200, r.text
        sent.clear()
        return r.json()["group_id"]

    def later(s):
        clock[0] += s
        app.state.tick()

    w.person, w.connect, w.later = person, connect, later
    yield w
    app.state.db.close()


def put(c, **v):
    r = c.put("/api/state", json={"values": v})
    assert r.status_code == 200, r.text


def test_strangers_see_nothing(world):
    a, b = world.person("Anna"), world.person("Ben")
    put(a, H=4)
    assert b.get("/api/me").json()["people"] == {}
    assert b.post("/api/reaction", json={"to": a.id, "kind": "snack"}).status_code == 404
    world.later(30)
    assert world.sent == []
    assert TestClient(world.app).get("/api/me").status_code == 401


def test_connect_and_see_each_other(world):
    a, b = world.person("Anna"), world.person("Ben")
    code = a.post("/api/invite", json={}).json()["code"]
    assert len(code) == 8 and code.isdigit()
    assert a.get("/api/me").json()["groups"] == []
    assert a.post("/api/join", json={"code": code}).status_code == 409
    assert b.post("/api/join", json={"code": f"{code[:4]} {code[4:]}"}).status_code == 200
    put(a, H=3)
    assert b.get("/api/me").json()["people"][a.id]["state"]["H"]["v"] == 3
    assert a.get("/api/me").json()["people"][b.id]["name"] == "Ben"
    assert world.person("Cleo").post("/api/join", json={"code": code}).status_code == 404


def test_wishes_show_only_when_needed(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)

    def seen():
        return b.get("/api/me").json()["people"][a.id]["wishes"]

    assert a.patch("/api/settings", json={"wishes": {"H": " Käsebrot ", "T": "Ruhe"}}).status_code == 200
    assert a.get("/api/me").json()["me"]["wishes"] == {"H": "Käsebrot", "T": "Ruhe"}
    put(a, H=2, T=1)
    assert seen() == {}
    world.later(200)
    world.sent.clear()
    put(a, H=3)
    assert seen() == {"H": "Käsebrot"}
    world.later(21)
    assert world.sent == [(b.id, "Anna", "Hungrig: Riesenhunger\nHilft: Käsebrot")]
    world.clock[0] += 12 * 3600
    assert seen() == {}
    put(a, H=4)
    a.patch("/api/settings", json={"wishes": {"H": ""}})
    assert seen() == {}
    assert a.patch("/api/settings", json={"wishes": {"H": "x" * 61}}).status_code == 422
    assert a.patch("/api/settings", json={"wishes": {"X": "x"}}).status_code == 422


def test_stress_and_its_reaction(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    a.patch("/api/settings", json={"wishes": {"S": "Einkauf"}})
    put(a, S=4)
    world.later(21)
    assert world.sent == [(b.id, "Anna", "Gestresst: Land unter!\nHilft: Einkauf")]
    assert b.post("/api/reaction", json={"to": a.id, "kind": "entlasten"}).status_code == 200
    assert world.sent[-1] == (a.id, "Ben", "Ich übernehm was")


def test_texts_match_the_app():
    js = (m.STATIC / "app.js").read_text("utf-8")
    for key, (name, labels) in m.SCALES.items():
        assert f'{key}: ["{name}", [' + ", ".join(f'"{x}"' for x in labels) + "]]" in js
    for kind, text in m.REACTIONS.items():
        assert f'{kind}: ["{text}"' in js


def test_hold(world):
    a, b, c = world.person("Anna"), world.person("Ben"), world.person("Cleo")
    world.connect(a, b)

    def hold(who, to, on=True):
        return who.put("/api/hold", json={"to": to.id, "on": on})

    assert hold(c, a).status_code == 404
    assert hold(a, b).json()["back"] is False
    assert b.get("/api/me").json()["held_by"] == [a.id]
    assert world.sent == [(b.id, "Anna", "Hält dich gerade. Halt zurück!")]
    assert hold(b, a).json()["back"] is True
    assert hold(a, b).json()["back"] is True
    hold(a, b, False)
    assert b.get("/api/me").json()["held_by"] == []
    hold(a, b)
    assert len(world.sent) == 1  # nicht bei jedem Mal eine Nachricht
    world.clock[0] += 11  # kein Lebenszeichen mehr
    assert b.get("/api/me").json()["held_by"] == []
    world.clock[0] += 600
    b.patch("/api/settings", json={"push_private": True})
    hold(a, b)
    assert world.sent[-1] == (b.id, "Halt mich", "Anna denkt an dich")


def test_page_knows_its_version(world):
    a = world.person("Anna")
    version = a.get("/api/me").json()["version"]
    assert f'content="{version}"' in a.get("/").text


def test_invite_expires(world):
    a, b = world.person("Anna"), world.person("Ben")
    code = a.post("/api/invite", json={}).json()["code"]
    world.clock[0] += 601
    assert b.post("/api/join", json={"code": code}).status_code == 404


def test_code_guessing_is_limited(world):
    b = world.person("Ben")
    codes = [b.post("/api/join", json={"code": "1"}).status_code for _ in range(11)]
    assert codes == [404] * 10 + [429]
    world.clock[0] += 601
    assert b.post("/api/join", json={"code": "1"}).status_code == 404


def test_push_is_collected(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    put(a, H=2)
    world.later(15)
    put(a, H=3)
    put(a, T=1)
    world.later(15)
    assert world.sent == []
    world.later(6)
    assert world.sent == [(b.id, "Anna", "Hungrig: Riesenhunger\nMüde: etwas schlapp")]
    assert [h["values"] for h in a.get("/api/history").json()] == [{"H": 3, "T": 1}]
    assert b.get("/api/history").json() == []


def test_back_and_forth_is_silent_and_long_fiddling_is_capped(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    put(a, H=0)
    world.later(25)
    world.sent.clear()
    put(a, H=4)
    put(a, H=0)
    world.later(25)
    assert world.sent == []
    for i in range(13):
        put(a, H=1 + i % 2)
        world.later(10)
    assert len(world.sent) == 1


def test_push_levels_and_privacy(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    b.patch("/api/settings", json={"push_level": "orange", "push_private": True})
    put(a, H=2)
    world.later(25)
    assert world.sent == []
    put(a, H=3)
    world.later(25)
    assert world.sent == [(b.id, "Halt mich", "Anna hat etwas geändert")]
    b.patch("/api/settings", json={"push_level": "none"})
    put(a, H=4)
    world.later(25)
    assert len(world.sent) == 1


def test_two_shared_groups_push_once(world):
    a, b = world.person("Anna"), world.person("Ben")
    assert world.connect(a, b) != world.connect(a, b)
    put(a, L=4)
    world.later(25)
    assert len(world.sent) == 1


def test_leave_group(world):
    a, b = world.person("Anna"), world.person("Ben")
    gid = world.connect(a, b)
    assert world.person("Cleo").delete(f"/api/group/{gid}").status_code == 404
    assert b.delete(f"/api/group/{gid}").status_code == 200
    assert a.get("/api/me").json()["people"] == {} == b.get("/api/me").json()["people"]


def test_restore_and_transfer(world):
    def restore(code):
        c = TestClient(world.app)
        return c, c.post("/api/restore", json={"code": code}).status_code

    a = world.person("Anna")
    put(a, A=2)
    new, status = restore(a.recovery.lower().replace("-", " "))
    assert status == 200
    assert new.get("/api/me").json()["me"]["state"]["A"]["v"] == 2
    code = a.post("/api/transfer").json()["code"]
    assert restore(code)[1] == 200
    assert restore(code)[1] == 404
    fresh = a.post("/api/recovery").json()["recovery"]
    assert restore(a.recovery)[1] == 404
    assert restore(fresh)[1] == 200
    old = a.get("/api/me").json()["device"]
    assert new.delete(f"/api/device/{old}").status_code == 200
    assert a.get("/api/me").status_code == 401
    assert new.get("/api/me").status_code == 200


def test_reminders_once_per_day(world):
    a = world.person("Anna")
    a.patch("/api/settings", json={"remind_on": True, "remind_times": ["09:05", "08:55"], "tz": "Europe/Berlin"})
    world.later(0)
    assert world.sent == []  # 08:55 war beim Einstellen schon vorbei
    world.later(301)
    world.later(60)
    assert len(world.sent) == 1
    world.later(86400)
    assert len(world.sent) == 2  # 08:55 liegt ausserhalb des Nachhol-Fensters


def test_arrival(world):
    a = world.person("Anna")
    assert a.get("/api/me").json()["me"]["arrival_url"] is None
    a.patch("/api/settings", json={"arrival": True})
    url = a.get("/api/me").json()["me"]["arrival_url"]
    anon = TestClient(world.app)
    assert anon.get(url).status_code == 200
    assert anon.get(url).status_code == 200
    assert a.get("/api/me").json()["me"]["arrival_due"] == world.clock[0] + 900
    world.later(14 * 60)
    assert world.sent == []
    world.later(61)
    assert len(world.sent) == 1
    a.patch("/api/settings", json={"arrival": False})
    assert anon.get(url).status_code == 404


def test_reaction(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    assert b.post("/api/reaction", json={"to": a.id, "kind": "umarmung"}).status_code == 200
    assert world.sent == [(a.id, "Ben", "Umarmung für dich")]
    r = a.get("/api/me").json()["reactions"]
    assert r[0]["kind"] == "umarmung"
    b.delete(f"/api/reaction/{r[0]['id']}")  # fremde kann man nicht löschen
    assert len(a.get("/api/me").json()["reactions"]) == 1
    a.delete(f"/api/reaction/{r[0]['id']}")
    assert a.get("/api/me").json()["reactions"] == []


def test_subscription_hosts(world):
    a = world.person("Anna")
    assert a.put("/api/subscription", json=SUB).status_code == 200
    for bad in ("http://web.push.apple.com/x", "https://127.0.0.1/x", "https://evil.example/.push.apple.com",
                "https://fcm.googleapis.com:8080/x", "https://fcm.googleapis.com@evil.example/"):
        assert a.put("/api/subscription", json={**SUB, "endpoint": bad}).status_code == 400, bad


def test_delete_person(world):
    a, b = world.person("Anna"), world.person("Ben")
    world.connect(a, b)
    put(a, H=1)
    assert a.delete("/api/person").status_code == 200
    assert b.get("/api/me").json()["people"] == {}
    for t in ("state", "pending", "device", "member"):
        assert not world.app.state.db.all(f"SELECT 1 FROM {t} WHERE person_id=?", a.id), t


def test_bad_input_and_foreign_origin(world):
    a = world.person("Anna")
    for v in ({"H": 5}, {"H": -1}, {"X": 1}, {}, {"H": "1"}):
        assert a.put("/api/state", json={"values": v}).status_code == 422, v
    r = a.put("/api/state", json={"values": {"H": 1}}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403


def test_push_is_encrypted_and_dead_subscription_removed(tmp_path, monkeypatch):
    """Echter Weg durch pywebpush, nur der HTTP-Aufruf ist ersetzt."""
    calls = []

    def fake_post(*args, **kw):
        calls.append(kw)
        r = requests.Response()
        r.status_code = 410 if len(calls) > 1 else 201
        r._content = b""
        return r

    monkeypatch.setattr("pywebpush.requests.post", fake_post)
    app = m.create_app(str(tmp_path), "https://haltmich.example", ticker=False)
    c = TestClient(app, base_url="https://haltmich.example")
    c.post("/api/person", json={"name": "Anna", "avatar": 0})
    pub = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
        Encoding.X962, PublicFormat.UncompressedPoint)

    def b64(b):
        return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

    def subs():
        return len(app.state.db.all("SELECT 1 FROM subscription"))

    c.put("/api/subscription", json={**SUB, "keys": {"p256dh": b64(pub), "auth": b64(b"0" * 16)}})
    for n, left in ((1, 1), (2, 0)):
        assert c.post("/api/push-test").json() == {"devices": 1}
        end = time.time() + 5
        while time.time() < end and not (len(calls) == n and subs() == left):
            time.sleep(0.02)
        assert (len(calls), subs()) == (n, left)
    assert b"Klappt" not in calls[0]["data"]
    assert "vapid" in str(calls[0]["headers"]).lower()
    app.state.pusher.pool.shutdown()
    app.state.db.close()
