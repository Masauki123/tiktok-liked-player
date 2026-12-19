# TikTok Liked Player

Ein persönlicher Web-Player für deine gelikten TikTok-Videos: Du verbindest deinen TikTok-Account per Browser-Cookies, der Server holt deine Liked-Liste und wandelt die Videos beim Abspielen automatisch in MP3-Audio um. Das Frontend läuft responsiv im Browser – auf dem PC und auf dem Handy (als installierbare PWA).

- **GitHub-Repo:** <https://github.com/Masauki123/tiktok-liked-player>
- **Ein-Klick-Deploy auf Render:** <https://render.com/deploy?repo=https://github.com/Masauki123/tiktok-liked-player>

> **Nur für den persönlichen Gebrauch.** TikTok bietet für eigene Likes keine offizielle API an. Das Projekt nutzt die Web-Session deines Browsers über eine inoffizielle API. Cookies sind wie ein Passwort für deinen Account – niemals teilen oder ins Repository committen.

## Features

- **Account verbinden** über `cookies.txt` (Netscape-Export), JSON-Cookie-Export oder `sessionid=…`
- **Liked-Liste laden** über TikToks Web-API (`favorite/item_list`), inkl. Cover, Titel, Creator, Dauer
- **MP3 on demand**: Audio wird erst beim ersten Abspielen per `yt-dlp` + `ffmpeg` erzeugt und lokal gecacht
- **Player**: Play/Pause, Vor/Zurück, Seek, Lautstärke, Shuffle, Repeat (Aus/Alle/Einer), Autoplay des nächsten Titels, Prefetch des nächsten Tracks
- **Suche** nach Titel oder Creator, inkrementelles Nachladen bei großen Bibliotheken
- **Handy-tauglich**: responsives Layout, Media-Session-Steuerung (Lock-Screen/Kopfhörer), PWA-Manifest + Service Worker
- **Schutz fürs Hosting**: optionales `APP_PASSWORD` (Cookie-basierte Anmeldung, Audio/Cover ebenfalls geschützt)
- **Auto-Connect** per Umgebungsvariablen (`TIKTOK_USERNAME` + `TIKTOK_COOKIES`) für Hosting mit flüchtigem Speicher
- **Cover-Proxy & Cache**, damit TikTok-CDN-Links nicht im Browser heißverlinkt werden müssen

## Voraussetzungen

- **Node.js** ≥ 20 (getestet mit 22)
- **yt-dlp** (getestet mit 2026.03.17)
- **ffmpeg** (inkl. ffprobe)

Windows (Beispiel):

```bash
winget install yt-dlp ffmpeg
# oder
pip install -U yt-dlp
```

macOS:

```bash
brew install yt-dlp ffmpeg
```

Linux:

```bash
sudo apt install ffmpeg python3-pip
pip install -U yt-dlp
```

## Lokal starten

```bash
npm install
npm start
```

Dann <http://localhost:3000> öffnen.

Standardmäßig wird kein Passwort benötigt (`APP_PASSWORD` leer). Der Server bindet auf `0.0.0.0:3000`. Daten (State, Cookies, MP3s, Cover) landen im Ordner `data/`, der via `.gitignore` ausgeschlossen ist.

### Cookies holen

1. Auf <https://www.tiktok.com/> mit deinem Account einloggen.
2. Cookie-Export-Erweiterung installieren, z. B. **Get cookies.txt LOCALLY** für Chrome/Edge:
   <https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc>
3. Auf tiktok.com die Erweiterung öffnen und `cookies.txt` exportieren.
4. Im Player deinen Username (z. B. `@deinname`) und den kompletten Inhalt der `cookies.txt` einfügen und **Verbinden & Likes laden** klicken.

**Alternative ohne Extension:** DevTools (`F12`) → *Application* → *Cookies* → `https://www.tiktok.com` → Wert von `sessionid` kopieren und als `sessionid=DEIN_WERT` einfügen. Der komplette `cookies.txt`-Export ist aber zuverlässiger (enthält u. a. `ttwid`, `msToken`, `tt_chain_token`).

## Auf GitHub hochladen & online stellen (Handy-Link)

GitHub Pages allein reicht **nicht** aus, weil das Backend `yt-dlp` und `ffmpeg` ausführt und Cookies speichert – GitHub Pages hostet nur statische Dateien. Das Repo enthält aber alles für **Render** (kostenloser Docker-Web-Service) inklusive `Dockerfile` und `render.yaml`.

### 1. Repo zu GitHub pushen

```bash
git init
git add .
git commit -m "Initial TikTok liked player"
git branch -M main
git remote add origin https://github.com/DEINNAME/tiktok-liked-player.git
git push -u origin main
```

Stelle sicher, dass `data/` **nicht** im Commit ist (steht in `.gitignore`).

### 2. Auf Render deployen

1. Auf <https://render.com/> anmelden (GitHub-Login).
2. **New → Blueprint** → dein GitHub-Repo auswählen → **Apply**.
3. Render liest `render.yaml` und baut das Docker-Image (`node:22-slim` + `ffmpeg` + `yt-dlp`).
4. Beim Service unter **Environment** setzen:
   - `APP_PASSWORD` = ein selbst gewähltes Passwort (schützt die App im Internet)
   - optional `MAX_LIKES` = `1000` (Standard)
5. Nach dem Deploy bekommst du eine URL wie `https://tiktok-liked-player-xxxx.onrender.com`.

### 3. Auf dem Handy nutzen

- URL im Handy-Browser öffnen, `APP_PASSWORD` eingeben, TikTok-Account verbinden.
- Zum Startbildschirm hinzufügen (PWA): Chrome → Menü → *Zum Startbildschirm hinzufügen* / iOS Safari → *Teilen* → *Zum Home-Bildschirm*.
- Media-Session steuert die Wiedergabe auch über Lock-Screen und Kopfhörer.

**Wichtig beim Render-Free-Plan:**

- Der Service schläft nach ~15 Minuten Inaktivität und startet beim nächsten Aufruf neu (erster Ladevorgang dauert ~30–60 s).
- Die Festplatte ist flüchtig: Like-Liste, Cookies und MP3-Cache gehen bei Neustart/Deploy verloren. Lösungen:
  - **Auto-Connect:** `TIKTOK_USERNAME` und `TIKTOK_COOKIES` als Environment-Variablen setzen. Beim Start verbindet sich der Server automatisch (MP3s werden danach neu erzeugt).
  - Oder Render-**Persistent Disk** (kostenpflichtig) nach `/var/data` mounten und `DATA_DIR=/var/data` setzen.

### Alternative für Handy-Zugriff ohne Cloud

Lokal starten und per Cloudflare Tunnel eine HTTPS-URL erzeugen:

```bash
cloudflared tunnel --url http://localhost:3000
```

Die ausgegebene `https://…trycloudflare.com`-URL auf dem Handy öffnen (Tunnel muss laufen, PC muss an bleiben).

## Umgebungsvariablen

| Variable | Standard | Beschreibung |
| --- | --- | --- |
| `PORT` | `3000` | Server-Port (Render setzt `PORT` selbst) |
| `HOST` | `0.0.0.0` | Bind-Adresse |
| `DATA_DIR` | `./data` | Speicherort für State, Cookies, MP3s, Cover |
| `MAX_LIKES` | `1000` | Maximale Anzahl geladener Likes (1–5000) |
| `APP_PASSWORD` | leer | Optionales Zugriffspasswort für die App (Cookie-Login) |
| `TIKTOK_USERNAME` | leer | Optional: Auto-Connect-Username (z. B. `deinname`) |
| `TIKTOK_COOKIES` | leer | Optional: Cookies für Auto-Connect (cookies.txt-Inhalt oder `sessionid=…`) |
| `YTDLP_PATH` | `yt-dlp` | Pfad/Name der yt-dlp-Binary |
| `FFMPEG_PATH` | `ffmpeg` | Pfad/Name der ffmpeg-Binary |

## Wie es funktioniert

```
public/            Statisches Frontend (HTML/CSS/JS, PWA)
server/
  index.js         Start, Auto-Connect
  app.js           Express-Routen, Auth, Audio-/Cover-Streaming
  service.js       Connect/Sync-Logik
  tiktok.js        Profil/secUid, Challenge-Solver, Liked-API, Cover-Cache
  audio.js         yt-dlp + ffmpeg → MP3, Locks, Cache
  cookies.js       Cookie-Parser (Netscape/JSON/Raw) + Netscape-Writer
  store.js         Persistenter State in data/state.json
  config.js        Pfade, Env, Binary-Suche
```

- **Connect:** Cookies werden geparst und gegen `passport/web/account/info` validiert. Danach wird das Profil geladen, die `secUid` extrahiert (inkl. JS-Challenge-Solver, falls TikTok eine WAF-Challenge zeigt) und `api/favorite/item_list` seitenweise mit Cursor paginiert.
- **Audio:** `GET /api/tracks/:id/audio` erzeugt bei Bedarf per `yt-dlp --cookies data/cookies.txt -f bestaudio/best -x --audio-format mp3` eine MP3 in `data/audio/<id>.mp3` und liefert sie mit Range-Support aus. Gleichzeitige Anfragen für denselben Track werden über einen Lock zusammengeführt.
- **Cover:** `GET /api/tracks/:id/cover` lädt das TikTok-Cover serverseitig und cached es in `data/covers/`.
- **Auth:** Bei gesetztem `APP_PASSWORD` wird nach `POST /api/auth` ein HttpOnly-Cookie gesetzt; damit funktionieren auch `<audio>`- und `<img>`-Requests geschützt.

## API-Endpunkte (Kurzüberblick)

| Methode | Pfad | Zweck |
| --- | --- | --- |
| `GET` | `/healthz` | Healthcheck (öffentlich) |
| `POST` | `/api/auth` | Passwort-Login (wenn `APP_PASSWORD` gesetzt) |
| `GET` | `/api/status` | Verbindungsstatus, Tool-Versionen, Auto-Connect-Status |
| `POST` | `/api/connect` | `{ username, cookies }` → verbindet, lädt Likes |
| `POST` | `/api/sync` | Likes erneut laden |
| `POST` | `/api/disconnect` | Cookies + Like-Liste entfernen |
| `GET` | `/api/tracks` | Like-Liste mit `cached`-Flag und Cover-URL |
| `GET` | `/api/tracks/:id/audio` | MP3 (erzeugt bei Bedarf, Range-fähig) |
| `GET` | `/api/tracks/:id/cover` | Cover (Proxy + Cache) |

## Troubleshooting

- **„Session abgelaufen oder ungültig“** → Neu bei TikTok einloggen, Cookies erneut exportieren. Bei Render hilft es, `TIKTOK_COOKIES` zu aktualisieren.
- **„Keine Likes gefunden“** → Prüfe, ob du Likes gesetzt hast und ob die Cookies wirklich von deinem eingeloggten Account stammen. Ein erneutes Synchronisieren kann helfen.
- **Audio-Fehler / yt-dlp schlägt fehl** → `yt-dlp` aktualisieren (`pip install -U yt-dlp` bzw. auf Render neu deployen) und prüfen, ob `ffmpeg` installiert ist. Die Statusleiste oben warnt, wenn Tools fehlen.
- **TikTok blockt mit Challenge** → Cookies neu exportieren; ggf. anderes Netzwerk/VPN testen. Der Server versucht die Challenge automatisch zu lösen.
- **Port belegt** → `PORT=3001 npm start`.
- **Große Bibliothek** → `MAX_LIKES` erhöhen (max. 5000); die UI lädt in 48er-Blöcken nach.

## Tests

```bash
npm test
```

Prüft Cookie-Parser, Item-Normalisierung und die API-Grundlogik (ohne TikTok-Netzwerkzugriff).

## Rechtliches / Sicherheit

- Nutzung auf eigenes Risiko und nur für den persönlichen Gebrauch; das Auslesen der eigenen Likes über inoffizielle Endpunkte kann gegen die TikTok-Nutzungsbedingungen verstoßen und sich jederzeit ändern.
- `data/` enthält deine TikTok-Session-Cookies im Klartext – Ordner schützen, nicht committen, nicht teilen.
- Beim öffentlichen Hosten immer `APP_PASSWORD` setzen.
- Nur Inhalte abspielen/speichern, an denen du die nötigen Rechte hast.
