# Halt mich

<img src="static/icons/icon-192.png" width="96" alt="">

Zeig deinen Liebsten, was du gerade brauchst: **H**ungrig, **Ä**rgerlich, **E**insam (lonely), **M**üde (tired), dazu **G**estresst.
Fünf Schieber, fünf Stufen. Wer mit dir verbunden ist, sieht deinen Stand sofort und bekommt eine Push-Nachricht.

Läuft als Web-App auf dem Home-Bildschirm von iPhone (ab iOS 16.4) und Android, ohne App Store.

## Auf dem Server starten

```sh
git clone https://github.com/FreeSoccerHDX/haltmich.git
cd haltmich
cp .env.example .env    # PUBLIC_URL eintragen
docker compose up -d --build
```

Dann im Reverse Proxy die Subdomain auf Port 8123 des Servers leiten.

**Nginx Proxy Manager:** Proxy Host anlegen, Scheme `http`, Port `8123`, unter SSL ein neues Let's-Encrypt-Zertifikat
und „Force SSL“. Push funktioniert nur über HTTPS.

Update: `git pull && docker compose up -d --build`

Offene Apps merken die neue Version und laden sich beim nächsten Zurückkehren selbst neu.

### Sichern

Alles liegt im Volume `data`: `haltmich.db` und `vapid.pem`. Geht `vapid.pem` verloren, müssen alle die App einmal
öffnen, damit Push wieder geht. Für eine Sicherung den Container kurz anhalten und das Volume kopieren.

## So funktioniert's

- **Person:** Name und Figur, kein Passwort. Ein Schlüssel (16 Zeichen) holt das Profil auf ein anderes Handy, alternativ
  der QR-Code unter Einstellungen, „Handy wechseln“. Server speichert von Codes und Anmeldungen nur Prüfsummen.
- **Verbinden:** QR-Code oder 8-stelliger Code, 10 Minuten gültig, einmal nutzbar. Ohne gemeinsame Gruppe sieht niemand etwas.
- **Push:** 20 Sekunden nach der letzten Änderung, eine Nachricht pro Runde. Einstellbar: immer, erst ab Orange, nie.
- **Reaktionen:** Bin unterwegs, Ich bring Snack, Umarmung, Ich ruf dich an, Ich übernehm was.
- **Halten:** Finger auf der Figur der anderen Person lassen. Hält sie zurück, pulsiert es auf beiden Handys im selben Takt.
- **Was hilft dir:** ein eigener Tipp pro Skala. Die anderen sehen ihn nur, solange man bei Orange oder Rot steht.
- **Erinnerungen:** feste Uhrzeiten, dazu auf Wunsch 15 Minuten nach Ankunft zuhause. Die Ankunft meldet eine Automation
  auf dem Handy (Kurzbefehle oder MacroDroid), Anleitung steht in den Einstellungen.
- **Verlauf:** sieht nur die Person selbst.

Der Betreiber des Servers kann die Einträge in der Datenbank lesen, sie sind nicht Ende-zu-Ende verschlüsselt.

## Entwickeln

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # Linux: .venv/bin/python
.venv/Scripts/python -m pytest -n 4
.venv/Scripts/python -m uvicorn --factory app.main:create_app --port 8000
```

`http://localhost:8000` und `http://127.0.0.1:8000` haben getrennte Cookies, so lassen sich zwei Personen testen.

Server: FastAPI und SQLite in `app/`. Oberfläche: HTML, CSS und JavaScript ohne Build-Schritt in `static/`.

Fremde Bestandteile in `static/vendor/`: Schrift Gabarito (OFL 1.1), jsQR (Apache 2.0), qrcode-generator (MIT).
