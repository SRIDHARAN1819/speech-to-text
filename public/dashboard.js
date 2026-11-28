const $ = (id) => document.getElementById(id);
let page = 1, pages = 1, q = '', timer;

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}
const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
  return r.status === 204 ? null : r.json();
};
const LANG = { auto: 'Auto', 'hi-IN': 'Hindi', 'en-IN': 'English', 'ta-IN': 'Tamil', 'hi-en': 'Hindi+English' };

async function load() {
  try {
    const d = await api(`/api/transcriptions?page=${page}&limit=10&q=${encodeURIComponent(q)}`);
    pages = d.pages;
    if (page > pages) { page = pages; return load(); }
    $('count').textContent = `${d.total} record${d.total === 1 ? '' : 's'}`;
    $('pageInfo').textContent = `Page ${d.page} of ${d.pages}`;
    $('prev').disabled = d.page <= 1; $('next').disabled = d.page >= d.pages;
    const list = $('list'); list.textContent = '';
    if (!d.items.length) {
      list.innerHTML = '<div class="card status">No transcriptions yet. Record one on the Speak page or add one above.</div>';
      return;
    }
    d.items.forEach((i) => list.append(card(i)));
  } catch (e) { toast('Error: ' + e.message); }
}

function card(i) {
  const el = document.createElement('div'); el.className = 'card';
  const meta = document.createElement('div'); meta.className = 'meta';
  const edited = i.updated_at !== i.created_at ? ' · edited' : '';
  meta.textContent = `#${i.id} · ${LANG[i.language] || i.language} · ${i.engine} · ${new Date(i.created_at).toLocaleString()}${edited}`;
  const text = document.createElement('div'); text.className = 'item-text'; text.textContent = i.text;
  const actions = document.createElement('div'); actions.className = 'actions';

  const btn = (label, cls, fn) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; return b; };

  const edit = btn('Edit', 'secondary', () => {
    const ta = document.createElement('textarea'); ta.value = i.text;
    el.replaceChild(ta, text);
    actions.textContent = '';
    actions.append(
      btn('Save', '', async () => {
        try { await api('/api/transcriptions/' + i.id, { method: 'PUT', body: JSON.stringify({ text: ta.value }) }); toast('Updated'); load(); }
        catch (e) { toast('Error: ' + e.message); }
      }),
      btn('Cancel', 'secondary', load));
  });
  const copy = btn('Copy', 'secondary', () => navigator.clipboard.writeText(i.text).then(() => toast('Copied')));
  const del = btn('Delete', 'danger', async () => {
    if (!confirm('Delete this transcription?')) return;
    try { await api('/api/transcriptions/' + i.id, { method: 'DELETE' }); toast('Deleted'); load(); }
    catch (e) { toast('Error: ' + e.message); }
  });
  actions.append(edit, copy, del);
  el.append(meta, text, actions);
  return el;
}

$('addBtn').onclick = async () => {
  const text = $('newText').value;
  if (!text.trim()) return toast('Type something first');
  try { await api('/api/transcriptions', { method: 'POST', body: JSON.stringify({ text }) }); $('newText').value = ''; page = 1; toast('Added'); load(); }
  catch (e) { toast('Error: ' + e.message); }
};
$('search').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); page = 1; load(); }, 300); };
$('prev').onclick = () => { if (page > 1) { page--; load(); } };
$('next').onclick = () => { if (page < pages) { page++; load(); } };
load();
