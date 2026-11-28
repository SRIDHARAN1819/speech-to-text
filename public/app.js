const $ = (id) => document.getElementById(id);
const box = $('transcript'), statusEl = $('status');
const startBtn = $('startBtn'), stopBtn = $('stopBtn'), clearBtn = $('clearBtn');
const engineSel = $('engine'), langSel = $('lang');

let finalText = '', interimText = '', running = false;
let ws, audioCtx, stream, node, source;           // Gemini engine
let recog;                                        // Browser engine
let saveOnClose = false, safetyTimer = null;

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}
function setStatus(html) { statusEl.innerHTML = html; }
function render() {
  if (!finalText && !interimText) { box.innerHTML = '<span class="placeholder">Press Start and speak. Your words will appear here live…</span>'; return; }
  box.textContent = '';
  box.append(finalText);
  const s = document.createElement('span'); s.className = 'interim'; s.textContent = interimText; box.append(s);
}
function joinText(a, b) { return a ? a.replace(/\s+$/, '') + ' ' + b.trim() : b.trim(); }

fetch('/api/config').then(r => r.json()).then(cfg => {
  if (!cfg.geminiEnabled) {
    engineSel.value = 'browser';
    engineSel.querySelector('[value=gemini]').disabled = true;
    setStatus('Gemini key not configured on server — using browser engine.');
  }
}).catch(() => {});

// ---------------- Gemini engine ----------------
async function startGemini() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.binaryType = 'arraybuffer';
  setStatus('Connecting…');

  ws.onopen = () => ws.send(JSON.stringify({ type: 'start', language: langSel.value }));
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'ready') {
      try { await startMic(); setStatus('<span class="rec"></span>Listening…'); }
      catch (e) { setStatus('Microphone error: ' + e.message); stopAll(false); }
    } else if (m.type === 'interim') {
      interimText = m.text; render();
    } else if (m.type === 'final') {
      finalText = joinText(finalText, m.text); interimText = ''; render();
    } else if (m.type === 'error') {
      setStatus('Error: ' + m.message);
      if (!node) { saveOnClose = false; finishSession(); setStatus('Error: ' + m.message); }
    } else if (m.type === 'closed') {
      finishSession();
    }
  };
  ws.onclose = () => { if (running) finishSession(); };
}

async function startMic() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  await audioCtx.audioWorklet.addModule('/pcm-worklet.js');
  source = audioCtx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(audioCtx, 'pcm-processor');
  node.port.onmessage = (e) => { if (ws && ws.readyState === 1) ws.send(e.data); };
  source.connect(node);
}

function stopMic() {
  try { node && node.disconnect(); source && source.disconnect(); } catch {}
  stream && stream.getTracks().forEach(t => t.stop());
  audioCtx && audioCtx.close().catch(() => {});
  node = source = stream = audioCtx = null;
}

// ---------------- Browser engine ----------------
function startBrowser() {
  if (!SR) { setStatus('This browser has no speech recognition. Use Google Chrome.'); running = false; return; }
  recog = new SR();
  recog.lang = langSel.value === 'auto' ? 'hi-IN' : langSel.value;
  recog.continuous = true; recog.interimResults = true;
  recog.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText = joinText(finalText, t); else interim += t;
    }
    interimText = interim; render();
  };
  recog.onerror = (e) => setStatus('Error: ' + e.error);
  recog.onend = () => { if (running) { try { recog.start(); } catch {} } else finishSession(); };
  recog.start();
  setStatus('<span class="rec"></span>Listening…');
}

// ---------------- Controls ----------------
startBtn.onclick = async () => {
  finalText = ''; interimText = ''; render();
  running = true; saveOnClose = false;
  startBtn.disabled = true; stopBtn.disabled = false;
  engineSel.disabled = langSel.disabled = true;
  if (engineSel.value === 'gemini') await startGemini(); else startBrowser();
  if (!running) { startBtn.disabled = false; stopBtn.disabled = true; engineSel.disabled = langSel.disabled = false; }
};

stopBtn.onclick = () => stopAll(true);

function stopAll(save) {
  if (!running) return;
  saveOnClose = save;
  running = false;
  stopBtn.disabled = true;
  setStatus('Finishing…');
  if (engineSel.value === 'gemini') {
    stopMic();
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'stop' }));
    else finishSession();
    safetyTimer = setTimeout(() => finishSession(), 6000); // safety net
  } else {
    recog && recog.stop();
  }
}

async function finishSession() {
  clearTimeout(safetyTimer);
  running = false;
  stopMic();
  if (ws) { try { ws.close(); } catch {} ws = null; }
  startBtn.disabled = false; stopBtn.disabled = true;
  engineSel.disabled = langSel.disabled = false;

  if (!saveOnClose) { setStatus(''); return; }
  saveOnClose = false;
  const text = joinText(finalText, interimText).trim();
  if (!text) { setStatus('Nothing was heard, so nothing was saved.'); return; }
  try {
    const r = await fetch('/api/transcriptions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language: langSel.value, engine: engineSel.value }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    finalText = text; interimText = ''; render();
    setStatus('Saved ✔  <a href="/dashboard.html">View history</a>');
    toast('Saved to history');
  } catch (e) { setStatus('Could not save: ' + e.message); }
}

clearBtn.onclick = () => { if (!running) { finalText = interimText = ''; render(); setStatus(''); } };
