require('dotenv').config();
const http = require('http');
const express = require('express');
const { Pool } = require('pg');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-transcribe-live';
const GEMINI_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static('public'));

const dbUrl = process.env.DATABASE_URL || '';
const pool = new Pool({
  connectionString: dbUrl,
  ssl: dbUrl && !/localhost|127\.0\.0\.1/.test(dbUrl) ? { rejectUnauthorized: false } : false,
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS transcriptions (
      id SERIAL PRIMARY KEY,
      text TEXT NOT NULL,
      language VARCHAR(20) NOT NULL DEFAULT 'auto',
      engine VARCHAR(20) NOT NULL DEFAULT 'manual',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
}

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  });

const validId = (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: 'invalid id' });
    return null;
  }
  return id;
};

app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/api/config', (_req, res) => res.json({ geminiEnabled: !!GEMINI_API_KEY, model: GEMINI_MODEL }));

// CREATE
app.post('/api/transcriptions', wrap(async (req, res) => {
  const { text, language, engine } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' });
  const r = await pool.query(
    'INSERT INTO transcriptions (text, language, engine) VALUES ($1,$2,$3) RETURNING *',
    [text.trim(), String(language || 'auto').slice(0, 20), String(engine || 'manual').slice(0, 20)]);
  res.status(201).json(r.rows[0]);
}));

// READ (list with search + pagination)
app.get('/api/transcriptions', wrap(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
  const q = (req.query.q || '').trim();
  const where = q ? 'WHERE text ILIKE $1' : '';
  const params = q ? [`%${q}%`] : [];
  const total = (await pool.query(`SELECT COUNT(*)::int AS c FROM transcriptions ${where}`, params)).rows[0].c;
  const rows = (await pool.query(
    `SELECT * FROM transcriptions ${where} ORDER BY created_at DESC, id DESC
     LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)).rows;
  res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));

// READ one
app.get('/api/transcriptions/:id', wrap(async (req, res) => {
  const id = validId(req, res); if (!id) return;
  const r = await pool.query('SELECT * FROM transcriptions WHERE id=$1', [id]);
  if (!r.rows.length) return res.status(404).json({ error: 'not found' });
  res.json(r.rows[0]);
}));

// UPDATE
app.put('/api/transcriptions/:id', wrap(async (req, res) => {
  const id = validId(req, res); if (!id) return;
  const { text } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' });
  const r = await pool.query(
    'UPDATE transcriptions SET text=$1, updated_at=NOW() WHERE id=$2 RETURNING *', [text.trim(), id]);
  if (!r.rows.length) return res.status(404).json({ error: 'not found' });
  res.json(r.rows[0]);
}));

// DELETE
app.delete('/api/transcriptions/:id', wrap(async (req, res) => {
  const id = validId(req, res); if (!id) return;
  const r = await pool.query('DELETE FROM transcriptions WHERE id=$1', [id]);
  if (!r.rowCount) return res.status(404).json({ error: 'not found' });
  res.status(204).end();
}));

// ---------- Real-time transcription: Browser <-> this server <-> Gemini Live ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (client) => {
  let gemini = null;
  let ready = false;
  let closeTimer = null;
  const send = (obj) => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(obj));

  const closeGemini = () => {
    clearTimeout(closeTimer);
    if (gemini && gemini.readyState <= WebSocket.OPEN) gemini.close();
    gemini = null; ready = false;
    send({ type: 'closed' });
  };

  function startSession(language) {
    if (!GEMINI_API_KEY) return send({ type: 'error', message: 'GEMINI_API_KEY is not set on the server' });
    gemini = new WebSocket(GEMINI_URL + GEMINI_API_KEY);

    gemini.on('open', () => {
      gemini.send(JSON.stringify({
        setup: {
          model: `models/${GEMINI_MODEL}`,
          generationConfig: { responseModalities: ['TEXT'] },
          // [] = automatic language detection (handles Hindi + English mixing)
          inputAudioTranscription: { languageCodes: language && language !== 'auto' ? [language] : [] },
        },
      }));
    });

    gemini.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.setupComplete) { ready = true; return send({ type: 'ready' }); }
      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interimInputTranscription?.text) send({ type: 'interim', text: sc.interimInputTranscription.text });
      if (sc.inputTranscription?.text) send({ type: 'final', text: sc.inputTranscription.text });
    });

    gemini.on('error', (e) => send({ type: 'error', message: 'Gemini error: ' + e.message }));
    gemini.on('close', (code, reason) => {
      if (code !== 1000 && code !== 1005) send({ type: 'error', message: `Gemini closed (${code}) ${reason}` });
      closeGemini();
    });
  }

  client.on('message', (data, isBinary) => {
    if (isBinary) {
      if (ready && gemini?.readyState === WebSocket.OPEN) {
        gemini.send(JSON.stringify({
          realtimeInput: { audio: { data: Buffer.from(data).toString('base64'), mimeType: 'audio/pcm;rate=16000' } },
        }));
      }
      return;
    }
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type === 'start') startSession(msg.language);
    if (msg.type === 'stop' && gemini?.readyState === WebSocket.OPEN) {
      gemini.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      closeTimer = setTimeout(closeGemini, 2500); // wait for last final transcript
    }
  });

  client.on('close', () => { clearTimeout(closeTimer); if (gemini) gemini.close(); });
});

initDb()
  .then(() => server.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`)))
  .catch((e) => { console.error('Database error:', e.message); process.exit(1); });
