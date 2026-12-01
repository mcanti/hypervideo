# www2video — HyperFrames Video Studio

Create animated HyperFrames compositions from briefs, project media and websites, preview them, then render MP4. AI assists with the brief and composition; video is rendered by HyperFrames.

Projects retain briefs, settings, media and version history. Upload images, video or audio, or import public direct media links; use `@` in the brief to reference an asset. Select a version to adjust its composition, edit narration and subtitles, compare versions, or export a project package. Existing history can be imported from the project sidebar.

## Architecture

```
www2video/
├── client/          React SPA (Vite + CSS Modules)
│   └── src/
│       ├── pages/Generator.jsx    Main UI
│       └── styles/index.css       Design tokens (Inter, dark theme)
├── server/          Node.js Express backend
│   └── src/
│       ├── index.js               Express app entry
│       ├── routes/
│       │   ├── video.js           Core API: generate, preview, render, download
│       │   └── history.js         History management
│       ├── services/
│       │   ├── composer.js        Gemini AI composition + subtitles
│       │   ├── tts.js             Gemini TTS (Gemini API key, or Vertex AI)
│       │   ├── tts-cache.js       MD5-based TTS audio cache
│       │   ├── hyperframes.js     HyperFrames rendering engine
│       │   ├── website-scraper.js Chrome headless scraping + brand extraction
│       │   └── logger.js          Structured logging (pino)
│       └── middleware/
│           ├── errorHandler.js    Global error handling + AppError classes
│           └── rateLimit.js       Generation queue + rate limiting
├── scripts/
│   └── cleanup.js                 Auto-cleanup of old projects/renders
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── package.json
```

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | 22.x | Required for native ESM support |
| npm | 10.x | |
| util-linux `flock` | — | Required for safe shared database access; installed in the Docker image |
| Docker | 24+ | For production deployment |
| Gemini API Key | — | Get at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| Google Cloud Service Account | — | Optional: run TTS through Vertex AI instead of the Gemini API |

## Quick Start (Development)

```bash
# 1. Clone and install
git clone <repo-url> && cd www2video

# 2. Set up environment
[ -f .env ] || cp .env.example .env
# Edit .env with your GEMINI_API_KEY and TTS settings

# 3. Install dependencies
npm ci
cd server && npm ci && cd ..
cd client && npm ci && cd ..

# 4. Start dev servers (Vite proxy + Node server)
npm run dev
# Client: http://localhost:5173
# Server: http://localhost:3017
```

## Docker pentru dezvoltare locală

Acest fișier pornește separat API-ul cu `node --watch`, interfața Vite cu HMR și serviciul local WhisperX. Nu necesită rețeaua externă sau căile de pe serverul de producție.

```bash
[ -f .env ] || cp .env.example .env
# Completează GEMINI_API_KEY în .env pentru asistent și generarea compozițiilor.
docker compose -f docker-compose.dev.yml up --build
```

Deschide `http://localhost:5173`; API-ul este disponibil și direct la `http://localhost:3017`. Porturile gazdei se pot schimba cu `DEV_CLIENT_PORT` și `DEV_API_PORT` în `.env`. Vite trimite cererile `/api` către containerul API. Directoarele `client/` și `server/` sunt montate din copia de lucru, deci Vite actualizează pagina și API-ul repornește la fiecare salvare. `node_modules` rămâne în volume ale containerelor: după modificarea dependențelor rulează `up --build --renew-anon-volumes`, iar după modificarea fișierelor Docker `up --build`. Serviciul Python de aliniere nu se reîncarcă singur: folosește `restart alignment`. `CHOKIDAR_USEPOLLING` este activ implicit pentru fișierele montate și poate fi setat la `false` în `.env` dacă nu este necesar.

Nararea vocală este un script pe replici (text rostit exact + mod de rostire), generat cu `gemini-3.8-flash-tts` și aceeași cheie `GEMINI_API_KEY`; replicile se editează în timeline. Limba replicilor este cea cerută în brief, altfel cea a textului de pe ecran. Indicațiile despre voce pot fi scrise în orice limbă: sunt traduse în engleză înainte să ajungă la motorul de voce, care altfel putea traduce replicile în limba indicațiilor. Alinierea subtitrărilor recunoaște limba din sunet. Opțional, pentru a trece prin Vertex AI, pune fișierul de service account în `./keys/service-account.json` și configurează `GCLOUD_PROJECT` în `.env`; dacă fișierul există, are prioritate. Directorul `./keys` este creat dacă lipsește și este ignorat de Git; poți folosi alt director cu `DEV_KEYS_DIR`. Fără chei, aplicația pornește, dar funcțiile care au nevoie de serviciile respective nu vor fi disponibile. Căutarea de materiale stock (tab-ul „Materiale”) folosește Pexels pentru video și imagini (`PEXELS_API_KEY` în `.env`, apoi `docker compose -f docker-compose.dev.yml up -d api`) și Openverse pentru audio, fără cheie. Imaginile site-ului ales ca identitate vizuală se salvează în materialele proiectului. Setările generale (watermark, valori implicite) se editează din interfață și se păstrează în `STUDIO_DIR/settings.json`. Prima aliniere WhisperX descarcă modelul necesar și poate dura mai mult.

Datele proiectelor, randările și modelele sunt păstrate în volumele separate ale proiectului `www2video-dev`. `docker compose -f docker-compose.dev.yml down` oprește containerele și păstrează volumele; nu folosi `down -v` dacă dorești să păstrezi datele.

## Producție (Coolify)

În Coolify, aplicația folosește **Build Pack: Docker Compose**, cu fișierul `/docker-compose.prod.yml` și domeniul atribuit serviciului `www2video` pe portul 3017. Variabile necesare: `GEMINI_API_KEY` (obligatorie) și `PEXELS_API_KEY`. Volumele de date și randări sunt externe și trebuie să existe pe server. Fișierul trebuie să fie în ramura din care construiește Coolify înainte de a seta domeniul. `docker-compose.yml` este configurația veche, pentru o gazdă cu Caddy.

Local, aceeași configurație se verifică după crearea celor două volume externe:

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
```

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GEMINI_API_KEY` | — | **Required.** Google Gemini API key |
| `GCLOUD_PROJECT` | `gen-lang-client-0575393893` | Google Cloud project ID |
| `TTS_SERVICE_ACCOUNT_PATH` | `/app/keys/service-account.json` | Path to GCloud service account JSON |
| `PORT` | `3017` | Server port |
| `NODE_ENV` | `production` | `development` or `production` |
| `CHROME_HEADLESS_SHELL_PATH` | `/usr/local/bin/chrome-headless-shell` | Chrome binary for website scraping |
| `DB_PATH` | `/app/server/data/www2video.db` | SQLite database path |
| `PROJECTS_DIR` | `/app/server/data/projects` | Composition workspace directory |
| `STUDIO_DIR` | `/app/server/data/studio` | Persistent projects, asset snapshots and version workspaces |
| `RENDERS_DIR` | `/app/server/renders` | MP4 render output directory |
| `LOG_LEVEL` | `info` | pino log level: trace, debug, info, warn, error, fatal |
| `MAX_CONCURRENT_GENERATIONS` | `3` | Max concurrent video generations |
| `MAX_QUEUE_DEPTH` | `10` | Max queue depth before 429 |
| `MAX_AGE_DAYS` | `7` | Auto-cleanup age threshold |

## API Endpoints

### POST `/api/video/generate`
Start video generation from a prompt.

```json
{
  "prompt": "A 10-second product launch video...",
  "options": {
    "duration": 10,
    "width": 1280,
    "height": 720,
    "quality": "draft",
    "useAudio": true,
    "audioPrompt": "Narration text...",
    "voiceName": "Kore",
    "useWebsite": true,
    "sourceUrl": "https://example.com"
  }
}
```
Add `projectId` and `assetIds` in `options` to create a project version. → `202` with `videoId`, `versionId`, `status: "generating"`.

### Project and version APIs

- `GET/POST /api/projects`, `GET/PATCH /api/projects/:id`: manage projects and saved briefs.
- `POST /api/projects/:id/assets/upload` accepts binary media as `application/octet-stream` with `?name=...`; `POST /api/projects/:id/assets/import` accepts a public direct URL.
- `POST /api/video/:id/adjust` takes `projectId`, `parentVersionId`, `instruction` and optional `assetIds`; it creates a separate child version.
- `GET /api/projects/:id/export` downloads a `.www2video` package; `POST /api/projects/import` accepts it as `application/vnd.www2video.project+json`. The package carries the materials, compositions and narration scripts. Rendered MP4s and voices that have a script are left out: the voice is generated again (Gemini calls) the first time a version is previewed or rendered, and may differ slightly; render again for the MP4. Recordings without a script are included. Identical files are stored once; the limit is 4 GiB of distinct content. Archives from the older JSON format (up to 100 MiB) can still be imported.
- `POST /api/projects/import-legacy` copies available old history into a dedicated project and reports skipped entries.

### GET `/api/video/:id/status`
Poll generation progress.
→ `{ videoId, status, progress, previewUrl, downloadUrl, error }`

### GET `/api/video/:id/preview`
Serve composition HTML for iframe preview.

### POST `/api/video/:id/render`
Trigger MP4 render from a ready composition; a finished video can be rendered again.
Optional JSON body: `fps` (24, 25, 30, 50, 60; default 30), `quality` (`draft` default, `looks`, `delivery`), `scale` (1 default, 2 or 3 when the renderer has a preset of that size).
→ `202` with `status: "rendering"`; progress reports the current frame.
A failed render leaves the version as it was, with the reason in `warnings`. A render is stopped only if its progress does not change for 20 minutes (hard limit: 4 hours).

### GET `/api/video/:id/download`
Download the final MP4 video.

### DELETE `/api/video/:id`
Delete a video and its files.

### GET `/api/history`
List recent videos (last 50).

### GET `/health`
Health check.

## Maintenance

### Auto-cleanup
The server and cleanup share OS-held `flock` leases on `<DB_PATH>.lock` and `<STUDIO_DIR>/studio.json.lock`. Cleanup holds the studio lease while reading protected versions and acquiring the database lease, so an import cannot race the protected-ID snapshot. Keep both lock files in place and use a filesystem that supports advisory locks. Locks are released automatically if a process exits; local installations need `flock` and `sh` on `PATH`. Do not run older cleanup scripts or external writers against a live database.

```bash
# Run manually
node scripts/cleanup.js

# Or via cron (daily at 3am)
# 0 3 * * * cd /app && node scripts/cleanup.js >> /var/log/www2video-cleanup.log 2>&1
```

### TTS Cache
TTS audio is cached by MD5(text + voice) on disk and in the `tts_cache` SQLite table. Cache is automatically used on subsequent generations with the same text+voice combination.

## Testing

```bash
# Backend unit tests
cd server && npm test

# Backend integration tests
cd server && npm test -- src/routes/video.test.js

# Frontend tests
cd client && npm test

# Watch mode
cd server && npm run test:watch
cd client && npm run test:watch
```

## Key Design Decisions

- **Two-phase generation**: AI composition first (previewable), then user triggers MP4 render
- **sql.js** (SQLite in WASM): Zero-install embedded database, no external DB server needed
- **HyperFrames**: HTML-based video composition with GSAP animations, rendered to MP4 via Chrome headless
- **Gemini 3.5 Flash**: Powers both composition generation and TTS narration
- **Editable subtitles**: Word alignment and manual timing corrections, with SRT/WebVTT export
- **Rate limiting**: Max 3 concurrent generations, queue depth 10, returns 429 when full

## Materiale cerute în brief

Un material poate fi menționat cu `@` sau descris în cuvinte: „un colaj cu imaginile care încep cu «secretary»”, „toate clipurile mele”, „logo-ul nostru”. Alegerea se face după nume, tip și originea materialului (nu după ce se vede în imagine); un număr cerut în brief este respectat. „Caută imagini potrivite pe Pexels” descarcă fotografii sau videoclipuri noi în „Materiale” (cel mult 12 pe căutare, 20 în total; necesită `PEXELS_API_KEY`). Același lucru funcționează în „Ajustare AI”. Sub previzualizare apare lista „Materiale alese din brief”, iar ce lipsește sau nu a ajuns în video apare ca avertisment. Dacă modelul numește fișiere care nu există, sunt înlocuite cu materiale reale sau raportate (`composition-media.js`). Codul: `server/src/services/brief-materials.js`.

## Motorul cu unelte (`ENGINE=agent`)

Generarea, „Ajustare AI” și „Surprinde-mă” pot rula cu un motor în care AI apelează unelte, iar codul verifică rezultatul (`server/src/services/engine/`):

1. **Planificare** (`GEMINI_MODEL_PLANNER`): caută în „Materiale” (`search_materials`), se uită la imagini (`view_materials`), caută pe Pexels/Openverse (`search_stock`) și trimite planul (`submit_plan`): scene, durate, texte, materiale. Se descarcă doar ce apare în plan.
2. **Scriere** (`GEMINI_MODEL_AUTHOR`): compoziția, dintr-o singură bucată, doar cu fișierele din plan.
3. **Verificare și corecții** (maximum 3): `hyperframes lint`, fișiere lipsă, materiale cerute sau necerute, scene fără text, durată, erori 3D, scripturi cu acces la rețea. Ce rămâne apare ca avertisment.

Ajustarea modifică fragmente sau scene (`replace_text`, `replace_scene`), iar scenele neatinse sunt verificate să rămână identice. Căutarea de materiale noi este oprită la video-sumar și când cererea spune „doar materialele mele” sau „fără stock”; limite: 5 căutări, 8 fișiere necerute (20 la cerere). „Verificare vizuală” din setările generale (oprită implicit) trimite AI câte un cadru din fiecare scenă. Sub previzualizare, „Ce a făcut AI” arată pașii, materialele, timpul și tokenii; urma completă este în `ai-trace.json`, lângă compoziția versiunii. Fiecare job are un termen total (`ENGINE_DEADLINE_MS`, 9 minute) și un plafon de tokeni (`ENGINE_TOKEN_LIMIT`, 1.000.000).

Evaluare pe scenarii reale, pe o copie a datelor (nu pe stiva de lucru): `node scripts/eval-engine.mjs --base http://127.0.0.1:PORT/api --runs 3 --out rezultat.json`.

## Aspectul videoclipurilor

La fiecare generare se alege o **direcție vizuală** (paletă, fonturi Google, compoziție, mișcare) dintre cele din `server/src/services/art-direction.js`, alta decât ultimele cinci din proiect. În „Setări video” poți fixa una sau poți renunța. Direcția automată nu se aplică dacă ai scris un „Stil vizual” sau folosești identitatea unui site. Culoarea și fontul proiectului se trimit doar dacă le alegi. Promptul compoziției este în `server/src/services/composer.js`: separă regulile tehnice (stricte) de design (liber) și cere ca textele să vină doar din brief și materiale.

## Scene 3D (Three.js)

Setarea video **Efecte 3D** (Automat / Mereu / Niciodată) decide dacă o compoziție folosește Three.js. În modul automat, un apel Gemini mic stabilește dacă brief-ul sau ajustarea cer 3D și alege cel mult trei fișe din `server/src/skills/threejs/` (din [cloudai-x/threejs-skills](https://github.com/CloudAI-X/threejs-skills), MIT). Fișele intră în prompt împreună cu regulile din `server/src/services/three-skills.js`, necesare pentru randarea cadru cu cadru.

Compozițiile 3D sunt verificate static și în browser (`hyperframes check`), cu o singură corectare automată; ce rămâne apare ca avertisment lângă previzualizare. Randarea folosește WebGL software (fără GPU), de aceea limita de timp crește cu durata și rezoluția, până la 60 de minute. Modelele 3D încărcate de utilizator (GLB) nu sunt încă acceptate.

## Editor de scene

Din „Editează în timeline” poți selecta un element direct pe imagine sau din lista scenei și îi poți schimba textul, fontul (inclusiv câteva Google Fonts), culorile, fundalul, conturul, umbra, poziția, dimensiunea, ordinea și animația de apariție. Poți adăuga texte, forme, imagini și clipuri din „Materiale”, duplica și șterge elemente sau scene și edita HTML-ul unei scene ori al întregii compoziții. Anulare/refacere cu Ctrl+Z și Ctrl+Shift+Z.

Editorul trimite o listă de operații (`server/src/services/element-editor.js`) peste compoziția versiunii; salvarea creează o versiune nouă. Elementele au un atribut stabil `data-edit-id`. Modificările de cod sunt încercate cu `hyperframes check` înainte de salvare. Scripturile adăugate pentru animații și resincronizare sunt în `timeline-scripts.js`; ele trebuie să funcționeze și în motorul de randare, care rulează scripturile după fonturi și pune un obiect intermediar în locul timeline-ului.

Limite: ce desenează un script (conținutul unui canvas 3D) se editează doar ca întreg; mutarea cu mouse-ul nu există încă (poziția se dă din panou). Codul editat rulează în previzualizare cu drepturile aplicației.

**Poziționare:** pe imagine, click selectează, tragerea mută, iar mânerele redimensionează (colțurile unui text îl măresc, laturile îi schimbă lățimea). Elementul se lipește de centrul cadrului, de marginea de siguranță (6%) și de celelalte elemente; Alt oprește lipirea, Shift blochează o axă sau schimbă păstrarea proporției. Alt+click ajunge la elementul de dedesubt, săgețile mută cu 1 px (10 cu Shift). Tab-ul „Poziție” arată X, Y, lățimea și înălțimea în pixelii videoclipului și aliniază în cadru. Un element „în aranjament” este așezat de containerul lui; „Fă-l liber” îl scoate fără să-l mute.

**Elemente și structură:** „Adaugă element” oferă texte, forme, containere, carduri, pictograme și materialele proiectului (`server/src/services/element-templates.js`). În lista de elemente, tragerea (sau Alt + săgeți) schimbă ordinea și containerul. La mutarea în alt container elementul rămâne unde era pe ecran; animațiile generate care depindeau de vechiul container pot să nu se mai aplice. Scenele și clipurile video nu își schimbă locul în listă.


## Video-sumar dintr-un video

Un video-sumar pornește din tab-ul „Materiale”:

- **YouTube:** lipește linkul în câmpul de import și apasă „Importă”. Alegi confirmarea dreptului de folosire (bifată implicit), narațiunea, durata, intervalul și numărul de cadre; videoclipul apare între materiale, fără să fie încă descărcat. Menționează-l în brief cu `@`. Setările se schimbă din materiale sau din brief. Un link scris direct în brief, într-o cerere de sumar, nu e acceptat: aplicația propune să-l adauge în materiale.
- **Fișier încărcat:** menționează clipul cu `@` într-un brief care cere un sumar; aceleași alegeri apar în tab-ul „Brief”.

Se rezumă un singur video: primul videoclip YouTube menționat. Videoclipul este prelucrat local; ideea de pornire este [bradautomates/claude-video](https://github.com/bradautomates/claude-video) (MIT).

1. `yt-dlp` citește titlul și durata, apoi descarcă videoclipul (maximum 720p, cu pista de sunet originală) sau doar intervalul cerut. Un fișier încărcat nu se descarcă.
2. `ffmpeg` alege cadrele: la schimbările de scenă, completate în pauzele lungi, fără duplicate (JPEG de 512 px, cel mult 40, 70 sau 100).
3. Serviciul `alignment` transcrie sunetul local cu faster-whisper, motorul folosit de WhisperX.
4. Gemini primește **doar cadrele și transcriptul**, nu videoclipul, nu fișierul și nu linkul, și alege ideile și momentele.
5. `ffmpeg` decupează clipurile și cadrele alese, iar descărcarea se șterge. Clipurile au cel mult 8 s, în total cel mult 60 s și 25% din partea analizată; restul momentelor devin cadre.
6. Compoziția și narațiunea se scriu din sumar (numai text). Pe ecran nu se adaugă o linie cu sursa; dacă publici sumarul, menționează sursa în descrierea lui.

**Control asupra costului:** în setările video-sumarului alegi intervalul („De la” / „Până la”, ca `mm:ss`) și numărul de cadre. Un cadru costă aproximativ 260 de tokeni Gemini. Consumul real (cadre, tokeni, MB descărcați, interval) apare sub previzualizare, la „Analiza sursei”. Se analizează cel mult 60 de minute odată, dintr-un videoclip de cel mult 12 ore; transmisiunile în direct sunt refuzate.

Aceeași cerere (video, interval, număr de cadre, durată, brief) refolosește analiza și materialele. Codul: `server/src/services/source-video.js`, `source-footage.js`, `source-frames.js`, `transcription.js`, `source-summary.js`, `youtube-assets.js`, `scripts/transcribe-audio.py`.

**Transcriere:** modelul implicit este `small` (`WHISPER_MODEL`), descărcat la prima folosire în volumul modelelor (aproximativ 500 MB). Pe CPU, 10 minute de vorbire au durat aproximativ 3 minute (i7-9850H); `base` este mai rapid și mai puțin precis. Dezvoltarea și producția au nevoie de serviciul `alignment` reconstruit.

**Placă NVIDIA (numai local, WSL2):** `docker-compose.gpu.yml` rulează transcrierea pe GPU, fără NVIDIA container toolkit și fără drepturi de root (folosește `/dev/dxg` și `/usr/lib/wsl`). Dacă placa nu poate fi folosită, transcrierea continuă pe CPU. Pe o Quadro P620 (4 GB), aceleași 10 minute au durat 70 s. `docker-compose.prod.yml` nu folosește acest fișier.

```bash
docker compose -f docker-compose.dev.yml -f docker-compose.gpu.yml up -d --build
```

Folosește ambele fișiere la fiecare `up`; fără al doilea, serviciul revine pe CPU.

**`yt-dlp`** este instalat în imaginea Docker, cu versiunea din `ARG YTDLP_VERSION`. YouTube se schimbă des: dacă descărcările eșuează, ridică versiunea și reconstruiește (`docker compose -f docker-compose.dev.yml up --build`). YouTube poate bloca serverele din centre de date; atunci încarcă fișierul în „Materiale” (maximum 100 MB) sau setează `YTDLP_COOKIES_FILE`. În afara Docker trebuie un `yt-dlp` recent în `PATH` (sau `YTDLP_PATH`). Descărcarea unui interval transferă mai puțin, dar poate dura mai mult decât descărcarea întreagă.

Termenii YouTube nu permit descărcarea fără drept de folosire; confirmarea din interfață nu înlocuiește acest drept.

## Known Limitations

- No horizontal/vertical format detection for Reels vs landscape
- TTS caching requires DB migration for existing instances
- Chrome headless required for website scraping (not available in all environments)

## Narare și subtitrări pe versiuni

Editorul de narare folosește înregistrarea originală, un timeline nedistructiv de fragmente și pauze, și compilează o copie WAV cu FFmpeg. Aplicarea modificărilor creează o versiune copil; versiunea părinte și fișierul original nu sunt modificate. Subtitrările salvate pot fi exportate ca SRT sau WebVTT. Generarea inițială nu mai estimează sincronizarea din lungimea textului: după generarea audio, deschide editorul și aliniază sau introdu manual timpii. Dacă versiunea nu are narare separată, poți adăuga subtitrări manual fără modificarea sunetului video; pentru aliniere automată este necesară o sursă audio separată.

În editor poți ancora marginile scenelor la începutul sau sfârșitul unui cuvânt. Când un cuvânt este eliminat, ancora păstrează ultimul timp și cere confirmare. Ajustarea automată mută doar tween-urile GSAP directe asociate exclusiv scenei; verifică manual animațiile imbricate, mixte sau neidentificabile în previzualizare.

Docker Compose construiește și pornește automat un serviciu intern `alignment`, separat de imaginea Alpine, cu WhisperX 3.4.2 și PyTorch CPU (și faster-whisper, pentru transcrierea video-sumarului). Nu expune un port extern; aplicația îi trimite audio-ul și transcriptul. Modelele descărcate sunt păstrate în volumul `www2video-models`. Prima cerere pentru o limbă necesită conexiune la internet, descărcarea modelului și mai mult timp; pentru română WhisperX folosește implicit `gigant/romanian-wav2vec2`. Pregătește câțiva GB de spațiu și RAM pentru model și inferența CPU; înregistrările lungi pot necesita mai multă memorie și timp. O singură aliniere este procesată la un moment dat. Dacă serviciul sau modelul nu este disponibil, endpointul returnează eroare 503 și nu inventează timpi; subtitrările pot fi introduse manual.

Pentru dezvoltare, poți porni același worker separat:

```bash
docker build -f alignment/Dockerfile -t www2video-alignment .
docker run --rm -p 127.0.0.1:8080:8080 -v www2video-models:/models www2video-alignment
# în mediul serverului Node:
export WHISPERX_URL=http://127.0.0.1:8080
```

Alternativ, pe Linux glibc, instalează WhisperX și FFmpeg într-un mediu Python separat, setează `WHISPERX_PYTHON` la executabilul acelui mediu și lasă `WHISPERX_URL` neconfigurat. `WHISPERX_URL` are prioritate dacă ambele sunt configurate. Cererile către worker au un timeout de 10 minute și acceptă maximum 100 MiB audio.

API-ul de editare este disponibil la `/api/narration/:projectId/:versionId`: `GET` încarcă sursa și editările salvate, `POST /align` aliniază transcriptul (poate primi `clips` pentru timpii actuali), iar `POST /apply` creează o versiune copil cu audio și subtitrări. `GET /subtitles.srt` și `GET /subtitles.vtt` descarcă subtitrările salvate. Pentru o sursă audio din biblioteca proiectului, folosește `sourceAssetId` în request sau query string.

În editor, începutul sau sfârșitul unei scene poate fi ancorat la o margine a unui cuvânt aliniat, inclusiv la o anumită apariție a lui într-un audio montat. După o tăietură, ancorele lipsă păstrează ultimul timp cunoscut și cer confirmare. Mutarea începutului unei scene deplasează tween-urile GSAP directe care țintesc exclusiv elemente din acea scenă; timeline-urile imbricate, animațiile cu ținte mixte și cele fără ținte DOM identificabile rămân nemodificate. Editorul cere confirmare și verificare manuală în previzualizare pentru aceste situații. Ancorarea creează întotdeauna o versiune copil.
