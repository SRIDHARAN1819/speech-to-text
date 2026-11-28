# 🎙️ Speech to Text – Real-time Hindi + English Transcription

A web app where you speak (Hindi, English, or a mix of both) and see the text appear **live**.
Every transcription is stored in PostgreSQL and managed from a **History dashboard with full CRUD**.

**Live demo:** http://speech-to-text-vldb.onrender.com/

## Features
- Real-time transcription with the **Gemini Live API** (`gemini-3.5-transcribe-live`), with automatic language detection for code-switching (Hinglish)
- Second engine: browser speech recognition (Chrome) as a free fallback
- Interim (grey) + final text shown while speaking
- Auto-save to PostgreSQL when you press **Stop & Save**
- Dashboard: **Create, Read, Update, Delete**, search and pagination
- Dockerfile + `render.yaml` for one-click free deployment

## Architecture
```
Browser mic ──(16kHz PCM over WebSocket /ws)──► Node.js server ──WebSocket──► Gemini Live API
     ▲                                              │  (API key stays on server)
     │◄───────── interim / final text ──────────────┘
     │
Dashboard ◄──── REST /api/transcriptions ────► PostgreSQL
```
- `server.js` – Express REST API, WebSocket proxy to Gemini, DB setup (table auto-created)
- `public/pcm-worklet.js` – AudioWorklet that converts mic audio to 16 kHz 16-bit PCM
- `public/app.js` – Speak page logic · `public/dashboard.js` – History page logic

## Run locally
1. Install Node.js 18+
2. Create a free PostgreSQL DB at https://neon.tech and copy the connection string
3. Get a free Gemini key at https://aistudio.google.com/apikey
4. ```bash
   cp .env.example .env     
   npm install
   npm start
   ```
5. Open http://localhost:3000 in Chrome (microphone works on `localhost`)

## REST API
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/transcriptions` | Create `{text, language?, engine?}` |
| GET | `/api/transcriptions?page=1&limit=10&q=word` | List (search + pagination) |
| GET | `/api/transcriptions/:id` | Get one |
| PUT | `/api/transcriptions/:id` | Update `{text}` |
| DELETE | `/api/transcriptions/:id` | Delete |

## Deploy free on Render
1. Push this repo to GitHub
2. Render → **New → Web Service** → connect the repo → Runtime **Docker** → Plan **Free**
   (or use **Blueprint** with the included `render.yaml`)
3. Add environment variables: `DATABASE_URL` (Neon) and `GEMINI_API_KEY`
4. Deploy. Render gives an HTTPS URL, which the microphone requires.



