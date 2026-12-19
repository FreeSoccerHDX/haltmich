"""Web Push: VAPID-Schlüssel verwalten und Nachrichten verschicken."""
import base64
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush

log = logging.getLogger("haltmich.push")

# Nur echte Push-Dienste. Sonst könnte jeder den Server beliebige Adressen aufrufen lassen.
HOSTS = ("fcm.googleapis.com", "jmt17.google.com")
HOST_SUFFIXES = (".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com")


def endpoint_ok(url: str) -> bool:
    try:
        u = urlsplit(url)
        host = u.hostname or ""
        return u.scheme == "https" and u.port in (None, 443) and not u.username and (
            host in HOSTS or host.endswith(HOST_SUFFIXES))
    except ValueError:
        return False


class Pusher:
    def __init__(self, db, data: Path, subject: str):
        self.db, self.subject = db, subject
        key = data / "vapid.pem"
        if key.exists():
            self.vapid = Vapid02.from_file(str(key))
        else:
            self.vapid = Vapid02()
            self.vapid.generate_keys()
            self.vapid.save_key(str(key))
        raw = self.vapid.public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.public_key = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
        self.pool = ThreadPoolExecutor(8, thread_name_prefix="push")

    def send(self, person_id: str, title: str, body: str, tag: str) -> int:
        """Schickt an alle Geräte der Person, gibt die Anzahl der Geräte zurück."""
        subs = self.db.all(
            "SELECT s.* FROM subscription s JOIN device d ON d.id=s.device_id WHERE d.person_id=?", person_id)
        data = json.dumps({"title": title, "body": body, "tag": tag}, ensure_ascii=False)
        for s in subs:
            self.pool.submit(self._deliver, dict(s), data)
        return len(subs)

    def _deliver(self, s: dict, data: str):
        try:
            webpush({"endpoint": s["endpoint"], "keys": {"p256dh": s["p256dh"], "auth": s["auth"]}},
                    data, vapid_private_key=self.vapid, vapid_claims={"sub": self.subject},
                    ttl=4 * 3600, headers={"Urgency": "high"}, timeout=10)
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            if status in (404, 410):  # Abo existiert nicht mehr, z. B. App gelöscht
                self.db.run("DELETE FROM subscription WHERE endpoint=?", s["endpoint"])
            else:
                log.warning("Push abgelehnt: Status %s", status)
        except Exception as e:
            log.warning("Push fehlgeschlagen: %s", type(e).__name__)
