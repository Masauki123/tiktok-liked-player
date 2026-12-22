# TikTok Liked Player

Ein persönlicher Web-Player für deine gelikten TikTok-Videos: Du verbindest deinen TikTok-Account per **QR-Login** (QR-Code mit der TikTok-App scannen) oder per Browser-Cookies, der Server holt deine Liked-Liste und wandelt die Videos beim Abspielen automatisch in MP3-Audio um. Das Frontend läuft responsiv im Browser – auf dem PC und auf dem Handy (als installierbare PWA).

- **GitHub-Repo:** <https://github.com/Masauki123/tiktok-liked-player>
- **Ein-Klick-Deploy auf Render:** <https://render.com/deploy?repo=https://github.com/Masauki123/tiktok-liked-player>

> **Nur für den persönlichen Gebrauch.** TikTok bietet für eigene Likes keine offizielle API an. Das Projekt nutzt die Web-Session deines Browsers über eine inoffizielle API. Cookies sind wie ein Passwort für deinen Account – niemals teilen oder ins Repository committen.

## Features

- **QR-Login (Handy & PC)**: Ein Klick zeigt einen TikTok-Login-QR-Code, du scannst ihn mit der TikTok-App und bestätigst den Login – der Account wird automatisch verbunden und die Likes werden geladen. Kein Cookies-Export nötig
- **Account alternativ verbinden** über `cookies.txt` (Netscape-Export), JSON-Cookie-Export oder `sessionid=…` (Fallback, falls TikTok den QR-Login blockiert)
- **Sofort-Login im Browser-Fenster (lokal am PC)**: Ein Klick öffnet ein echtes TikTok-Login-Fenster, wartet auf den Login und verbindet den Account automatisch (nicht auf Render/Servern ohne Display verfügbar)
- **Offizieller TikTok-Login** (optional, Login Kit / OAuth 2.0): Button leitet zu TikTok weiter, du bestätigst die Freigabe, der Account wird verknüpft und das Profil angezeigt. Hinweis: Login Kit liefert **keine** gelikten Videos – die Liked-Liste bleibt daher cookie-basiert.
- **Liked-Liste laden** über TikToks Web-API (`favorite/item_list`) – mit automatischem **Browser-Fallback** (Playwright/Chromium bzw. Edge/Chrome): Wenn die direkte HTTP-Abfrage leer bleibt, signiert ein echter Browser die Requests selbst und die JSON-Antworten werden mitgelesen. Inkl. Cover, Titel, Creator, Dauer
- **MP3 on demand**: Wenn die signierte Audio-URL (`music.playUrl`) gültig ist, wandelt `ffmpeg` sie direkt in MP3 um; sonst lädt `yt-dlp` das Video und extrahiert die Tonspur. Alles wird lokal gecacht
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
- **Chromium, Edge oder Chrome** (für den Browser-Fallback der Liked-Liste; im Docker-Image ist Chromium enthalten)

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

### QR-Login (Handy & PC)

1. Im Player auf **„QR-Code anzeigen & mit TikTok verbinden“** tippen. Der Server öffnet headless Chromium auf `tiktok.com/login/qrcode` und zeigt den QR-Code direkt auf der Seite an.
2. Mit der **TikTok-App** scannen: Profil/Menü → QR-Scanner (oder Kamera).
3. Den Login in der App bestätigen. Der Server erkennt die Session, erkennt deinen Username, schließt den QR-Browser und lädt deine Likes – alles automatisch.

Der QR-Code wird automatisch aktualisiert, solange das Panel offen ist; mit **Abbrechen** wird der Login-Job beendet. Der Server braucht dafür Chromium/Edge/Chrome (im Docker-Image enthalten). Wenn TikTok den QR-Login auf deinem Server blockiert (z. B. CAPTCHA oder „zu viele Versuche“ auf einer Cloud-IP), erscheint eine klare Meldung – dann nutze vorübergehend die Cookies unten. Mit `QR_LOGIN=off` lässt sich der QR-Login komplett deaktivieren.

**Lokaler Schnell-Login:** Läuft der Server auf deinem PC, erscheint zusätzlich der Button **„Sofort-Login im TikTok-Fenster (PC)“**. Er öffnet ein echtes Edge/Chrome-Fenster bei TikTok; sobald du dort eingeloggt bist, werden Cookies, Username und Likes automatisch übernommen. Auf Servern ohne Display (z. B. Render) wird dieser Button ausgeblendet – dort funktioniert der QR-Login.

### Cookies holen (Fallback)

1. Auf <https://www.tiktok.com/> mit deinem Account einloggen.
2. Cookie-Export-Erweiterung installieren, z. B. **Get cookies.txt LOCALLY** für Chrome/Edge:
   <https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc>
3. Auf tiktok.com die Erweiterung öffnen und `cookies.txt` exportieren.
4. Im Player deinen Username (z. B. `@deinname`) und den kompletten Inhalt der `cookies.txt` einfügen und **Verbinden & Likes laden** klicken.

**Alternative ohne Extension:** DevTools (`F12`) → *Application* → *Cookies* → `https://www.tiktok.com` → Wert von `sessionid` kopieren und als `sessionid=DEIN_WERT` einfügen. Der komplette `cookies.txt`-Export ist aber zuverlässiger (enthält u. a. `ttwid`, `msToken`, `tt_chain_token`).

## Offizieller TikTok-Login (Login Kit) einrichten

Der Button **„Mit TikTok verbinden“** nutzt TikToks offizielles Login Kit (OAuth 2.0). Er funktioniert erst, wenn du eine TikTok-Developer-App anlegst und die Zugangsdaten auf dem Server setzt:

1. Auf <https://developers.tiktok.com/> einloggen und unter **Manage apps** eine App anlegen.
2. Beim Produkt **Login Kit** die **Redirect-URI** eintragen. Sie muss exakt mit der URL deines Servers übereinstimmen und mit `https` beginnen, z. B.:
   ```
   https://tiktok-liked-player-xxxx.onrender.com/api/oauth/tiktok/callback
   ```
   Die passende URL zeigt dir die App auch im gelben Hinweis unter dem Button an (bzw. `http://localhost:3000/api/oauth/tiktok/callback` bei lokalem Test – TikTok verlangt für Redirect-URIs HTTPS, nutze lokal dafür z. B. `cloudflared tunnel`).
3. Beim Service die Umgebungsvariablen setzen (Render: **Environment** → Add Environment Variable):
   - `TIKTOK_CLIENT_KEY` = Client Key deiner TikTok-App
   - `TIKTOK_CLIENT_SECRET` = Client Secret deiner TikTok-App
   - optional `TIKTOK_REDIRECT_URI` (nur nötig, wenn sie von der automatisch abgeleiteten URL abweicht)
   - optional `TIKTOK_SCOPES` (Standard: `user.info.basic`; für den Username zusätzlich `user.info.profile`, sofern in der App aktiviert)
4. Speichern/Redeployen, Seite neu laden → der Button ist aktiv.

**Ablauf:** Klick → Weiterleitung zu `tiktok.com/v2/auth/authorize/` → du loggst dich ein und bestätigst die Freigabe → TikTok leitet zurück zu `/api/oauth/tiktok/callback` → Server tauscht den Code gegen ein Access Token, lädt das Profil und speichert die Verbindung. Tokens bleiben serverseitig und werden nicht an den Browser geschickt.

> **Tipp:** Für die Likes brauchst du zusätzlich eine TikTok-Web-Session. Am einfachsten ist der **QR-Login** oben – er verbindet den Account inklusive Likes. Alternativ kannst du Cookies einfügen. Der Server versucht zuerst die schnelle HTTP-API und fällt bei leerer/blockierter Antwort automatisch auf einen echten (headless) Browser zurück, der die TikTok-Requests selbst signiert. Im Docker-Image ist dafür Chromium enthalten.

**Wichtig zur Liked-Liste:** Die Login-Kit-Scopes (`user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`) enthalten **keine Likes**. Auch die Display API liefert nur deine eigenen öffentlichen Videos. Es gibt zwar in der separaten **Research API** einen Endpunkt „Query User Liked Videos“, dieser ist aber genehmigten Forschungsprojekten vorbehalten und nicht für private Web-Apps gedacht. Deshalb: offizieller Login für die Account-Verknüpfung, Cookies für die Liked-Liste → danach werden alle Likes geladen und im Player (Loop/Repeat/Shuffle) abgespielt.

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
3. Render liest `render.yaml` und baut das Docker-Image (`node:22-slim` + `ffmpeg` + `yt-dlp` + `chromium`). Der Browser-Fallback braucht etwas mehr Arbeitsspeicher – auf dem Free-Plan kann der erste Sync dadurch etwas länger dauern.
4. Beim Service unter **Environment** setzen:
   - `APP_PASSWORD` = ein selbst gewähltes Passwort (schützt die App im Internet)
   - optional `MAX_LIKES` = `1000` (Standard)
5. Nach dem Deploy bekommst du eine URL wie `https://tiktok-liked-player-xxxx.onrender.com`.

### 3. Auf dem Handy nutzen

- URL im Handy-Browser öffnen, `APP_PASSWORD` eingeben.
- Auf **„QR-Code anzeigen & mit TikTok verbinden“** tippen, den QR-Code mit der TikTok-App scannen und den Login in der App bestätigen. Danach werden deine Likes automatisch geladen und als MP3 abgespielt.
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
| `TIKTOK_CLIENT_KEY` | leer | Optional: Client Key der TikTok-Developer-App (Login Kit) |
| `TIKTOK_CLIENT_SECRET` | leer | Optional: Client Secret der TikTok-Developer-App (Login Kit) |
| `TIKTOK_REDIRECT_URI` | abgeleitet | Optional: Redirect-URI; Standard ist `<proto>://<host>/api/oauth/tiktok/callback` |
| `TIKTOK_SCOPES` | `user.info.basic` | Komma-getrennte Login-Kit-Scopes |
| `YTDLP_PATH` | `yt-dlp` | Pfad/Name der yt-dlp-Binary |
| `FFMPEG_PATH` | `ffmpeg` | Pfad/Name der ffmpeg-Binary |
| `BROWSER_FETCH` | `auto` | `auto`: HTTP-API zuerst, Browser-Fallback bei leerer Antwort · `always`: Browser zuerst · `off`: kein Browser-Fallback |
| `BROWSER_HEADLESS` | `1` | `0` zeigt das Browser-Fenster beim Likes-Abruf (nur mit Display sinnvoll) |
| `QR_LOGIN` | `auto` | `off` deaktiviert den QR-Login (z. B. wenn er auf dem Server blockiert wird) |
| `PLAYWRIGHT_CHROMIUM_PATH` | automatisch | Optionaler Pfad zu Chromium/Edge/Chrome (im Docker: `/usr/bin/chromium`) |

## Wie es funktioniert

```
public/            Statisches Frontend (HTML/CSS/JS, PWA)
server/
  index.js         Start, Auto-Connect
  app.js           Express-Routen, Auth, Audio-/Cover-Streaming
  service.js       Connect/Sync-Logik
  tiktok.js        Profil/secUid, Challenge-Solver, Liked-API, Cover-Cache
  browser.js       Playwright/Chromium: Login-Fenster + signierter Likes-Abruf
  login.js         Lokaler Login-Job (Fenster öffnen, Session erkennen)
  qr.js            QR-Login-Job (headless QR-Seite, Bild, Session-Polling, Connect)
  oauth.js         Offizieller TikTok-Login (Login Kit / OAuth 2.0)
  audio.js         direkte playUrl + yt-dlp/ffmpeg → MP3, Locks, Cache
  cookies.js       Cookie-Parser (Netscape/JSON/Raw) + Netscape-Writer
  store.js         Persistenter State in data/state.json
  config.js        Pfade, Env, Binary-Suche
```

- **Connect (QR):** `POST /api/login/qr/start` startet einen Job, der headless Chromium auf `tiktok.com/login/qrcode` öffnet, die QR-Canvas als PNG (`/api/login/qr/image`) ausliefert und alle 1,5 s die Browser-Cookies prüft. Nach dem Scan in der TikTok-App wird die Session erkannt, der Username aus der Seite gelesen, die Cookies werden gespeichert und die Likes wie beim Cookie-Connect geladen. Bricht der Job ab oder läuft er ab, wird der Browser geschlossen.
- **Connect (Cookies):** Cookies werden geparst und gegen `passport/web/account/info` validiert. Danach wird das Profil geladen, die `secUid` extrahiert (inkl. JS-Challenge-Solver, falls TikTok eine WAF-Challenge zeigt) und `api/favorite/item_list` seitenweise mit Cursor paginiert. Bleibt die HTTP-Antwort leer oder wird blockiert, öffnet der Server headless Chromium/Edge mit denselben Cookies, klickt den Likes-Tab im Profil, scrollt und liest die signierten `item_list`-Antworten mit. Der Login im sichtbaren Fenster (`POST /api/login/browser`) ist nur verfügbar, wenn der Server lokal mit Display läuft.
- **Audio:** `GET /api/tracks/:id/audio` erzeugt bei Bedarf eine MP3 in `data/audio/<id>.mp3` und liefert sie mit Range-Support aus. Zuerst wird versucht, die in der Like-Liste enthaltene signierte `music.playUrl` direkt per `ffmpeg` umzuwandeln; ist sie abgelaufen oder fehlt sie, folgt `yt-dlp --cookies data/cookies.txt -f bestaudio/best -x --audio-format mp3`. Gleichzeitige Anfragen für denselben Track werden über einen Lock zusammengeführt.
- **Cover:** `GET /api/tracks/:id/cover` lädt das TikTok-Cover serverseitig und cached es in `data/covers/`.
- **Auth:** Bei gesetztem `APP_PASSWORD` wird nach `POST /api/auth` ein HttpOnly-Cookie gesetzt; damit funktionieren auch `<audio>`- und `<img>`-Requests geschützt.

## API-Endpunkte (Kurzüberblick)

| Methode | Pfad | Zweck |
| --- | --- | --- |
| `GET` | `/healthz` | Healthcheck (öffentlich) |
| `POST` | `/api/auth` | Passwort-Login (wenn `APP_PASSWORD` gesetzt) |
| `GET` | `/api/status` | Verbindungsstatus, Tool-Versionen, Auto-Connect-Status, OAuth-/Login-/QR-Status |
| `POST` | `/api/login/qr/start` | Startet den QR-Login (headless Browser öffnet TikTok-QR-Seite) |
| `GET` | `/api/login/qr/status` | QR-Login-Status inkl. `qrVersion` (`starting`/`qr`/`connecting`/`done`/`error`) |
| `GET` | `/api/login/qr/image` | Aktuelles QR-Code-Bild (PNG, no-store) |
| `POST` | `/api/login/qr/cancel` | Bricht einen laufenden QR-Login ab |
| `POST` | `/api/login/browser` | Öffnet lokal ein TikTok-Login-Fenster und verbindet danach automatisch |
| `GET` | `/api/login/browser/status` | Fortschritt des lokalen Login-Fensters (`starting`/`waiting`/`connecting`/`done`/`error`) |
| `GET` | `/api/oauth/tiktok/start` | Startet den offiziellen TikTok-Login (Redirect zu TikTok) |
| `GET` | `/api/oauth/tiktok/callback` | OAuth-Callback: Code-Tausch, Profil laden, verbinden |
| `POST` | `/api/oauth/tiktok/disconnect` | Offiziellen TikTok-Login trennen |
| `POST` | `/api/connect` | `{ username, cookies }` → verbindet, lädt Likes |
| `POST` | `/api/sync` | Likes erneut laden |
| `POST` | `/api/disconnect` | Cookies + Like-Liste entfernen |
| `GET` | `/api/tracks` | Like-Liste mit `cached`-Flag und Cover-URL |
| `GET` | `/api/tracks/:id/audio` | MP3 (erzeugt bei Bedarf, Range-fähig) |
| `GET` | `/api/tracks/:id/cover` | Cover (Proxy + Cache) |

## Troubleshooting

- **„Session abgelaufen oder ungültig“** → Neu bei TikTok einloggen, Cookies erneut exportieren. Bei Render hilft es, `TIKTOK_COOKIES` zu aktualisieren.
- **„Keine Likes gefunden“** → Prüfe, ob du Likes gesetzt hast und ob die Cookies wirklich von deinem eingeloggten Account stammen. Ein erneutes Synchronisieren kann helfen.
- **Audio-Fehler / yt-dlp schlägt fehl** → `yt-dlp` aktualisieren (`pip install -U yt-dlp` bzw. auf Render neu deployen) und prüfen, ob `ffmpeg` installiert ist. Die Statusleiste oben warnt, wenn Tools fehlen. Meist klappt zuerst der direkte Weg über `music.playUrl`.
- **Likes bleiben leer / Browser-Fallback schlägt fehl** → Prüfe, ob Chromium/Edge/Chrome installiert ist (`chromium` ist im Docker-Image enthalten). Lokal kann `PLAYWRIGHT_CHROMIUM_PATH` gesetzt werden. Mit `BROWSER_FETCH=off` lässt sich der Browser-Fallback abschalten, mit `always` erzwingen.
- **QR-Login zeigt keinen Code / meldet eine Blockade** → `server/qr.js` ist auf dem Server erreichbar? Im Docker-Image muss Chromium installiert sein (`PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium`). Falls TikTok die Cloud-IP blockiert („zu viele Versuche“, CAPTCHA): 30–60 Min. warten, `QR_LOGIN=off` setzen und vorübergehend Cookies einfügen. Lokal funktioniert der QR-Login meist sofort.
- **„Sofort-Login im TikTok-Fenster“ wird nicht angezeigt** → Das ist auf Servern ohne Display (Render, Linux ohne `DISPLAY`) normal. Lokal starten (`npm start`) oder QR-Login/Cookies nutzen. Falls TikTok das Login-Fenster mit „zu viele Versuche“ blockiert: 30–60 Min. warten, QR-Code im Fenster nutzen oder anderes Netz (Handy-Hotspot) probieren.
- **TikTok blockt mit Challenge** → Cookies neu exportieren; ggf. anderes Netzwerk/VPN testen. Der Server versucht die Challenge automatisch zu lösen.
- **„Mit TikTok verbinden“ ist ausgegraut / meldet „nicht konfiguriert“** → `TIKTOK_CLIENT_KEY` und `TIKTOK_CLIENT_SECRET` setzen und neu deployen. Der gelbe Hinweis unter dem Button zeigt die exakt einzutragende Redirect-URI.
- **TikTok-Login-Fehler „redirect_uri mismatch“** → In der TikTok-Developer-App muss exakt dieselbe Redirect-URI eingetragen sein (inkl. `https://`, ohne Parameter/Fragment).
- **OAuth-Login klappt, aber keine Likes** → Das ist erwartet: Login Kit gibt keine Likes frei. Cookies im Feld darunter einfügen; danach werden die Likes geladen.
- **Port belegt** → `PORT=3001 npm start`.
- **Große Bibliothek** → `MAX_LIKES` erhöhen (max. 5000); die UI lädt in 48er-Blöcken nach.

## Tests

```bash
npm test
```

Prüft Cookie-Parser, Item-Normalisierung, Browser-Helfer, die HTTP/Browser-Fallback-Logik, QR-Helfer und die API-Grundlogik (ohne TikTok-Netzwerkzugriff).

## Rechtliches / Sicherheit

- Nutzung auf eigenes Risiko und nur für den persönlichen Gebrauch; das Auslesen der eigenen Likes über inoffizielle Endpunkte kann gegen die TikTok-Nutzungsbedingungen verstoßen und sich jederzeit ändern.
- `data/` enthält deine TikTok-Session-Cookies im Klartext – Ordner schützen, nicht committen, nicht teilen.
- Beim öffentlichen Hosten immer `APP_PASSWORD` setzen.
- Nur Inhalte abspielen/speichern, an denen du die nötigen Rechte hast.
