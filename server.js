/**
 * METRIC | متریک — Node.js server
 * SQLite + JWT admin + static frontend
 */
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 3000;
const SITE_URL = process.env.SITE_URL || `http://localhost:${PORT}`;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-now';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-this-secret-32chars';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'metric.sqlite');
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

// Ensure data directory exists
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor TEXT,
    kind TEXT NOT NULL,
    city_a TEXT,
    city_b TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
  CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind);

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    email TEXT,
    category TEXT DEFAULT 'general',
    message TEXT NOT NULL,
    status TEXT DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: true }));
app.use(express.json({ limit: '64kb' }));

// ---------- helpers ----------
function authRequired(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function daysAgoISO(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - Number(days || 30));
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// ---------- public API ----------
app.post('/api/event', (req, res) => {
  try {
    const { visitor, kind, cityA, cityB } = req.body || {};
    if (!kind || typeof kind !== 'string') {
      return res.status(400).json({ error: 'kind required' });
    }
    const allowed = new Set(['page_view', 'compare']);
    if (!allowed.has(kind)) {
      return res.status(400).json({ error: 'invalid kind' });
    }
    const v = String(visitor || '').slice(0, 80);
    const a = String(cityA || '').slice(0, 120);
    const b = String(cityB || '').slice(0, 120);
    db.prepare(
      'INSERT INTO events (visitor, kind, city_a, city_b) VALUES (?, ?, ?, ?)'
    ).run(v, kind, a, b);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

app.post('/api/feedback', (req, res) => {
  try {
    const { name, email, category, message } = req.body || {};
    const msg = String(message || '').trim();
    if (msg.length < 5 || msg.length > 3000) {
      return res.status(400).json({ error: 'پیام باید بین ۵ تا ۳۰۰۰ کاراکتر باشد' });
    }
    const cat = String(category || 'general').slice(0, 40);
    db.prepare(
      'INSERT INTO feedback (name, email, category, message) VALUES (?, ?, ?, ?)'
    ).run(
      String(name || '').slice(0, 80) || null,
      String(email || '').slice(0, 160) || null,
      cat,
      msg
    );
    res.json({ ok: true, message: 'پیام شما ثبت شد. متشکریم.' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'ارسال انجام نشد' });
  }
});

app.get('/api/data/ai-note', (req, res) => {
  try {
    const row = db.prepare("SELECT value, updated_at FROM meta WHERE key = 'ai_note'").get();
    if (!row) return res.json(null);
    const parsed = JSON.parse(row.value);
    res.json({
      text: parsed.text,
      source: parsed.source || 'official data',
      updatedAt: row.updated_at
    });
  } catch {
    res.json(null);
  }
});

// ---------- admin API ----------
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    const token = jwt.sign({ role: 'admin', u: username }, JWT_SECRET, {
      expiresIn: '8h'
    });
    return res.json({ token });
  }
  res.status(401).json({ error: 'نام کاربری یا رمز اشتباه است' });
});

app.get('/api/admin/stats', authRequired, (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const since = daysAgoISO(days);

    const totals = {
      events: db.prepare('SELECT COUNT(*) AS c FROM events WHERE created_at >= ?').get(since).c,
      visitors: db
        .prepare(
          "SELECT COUNT(DISTINCT visitor) AS c FROM events WHERE created_at >= ? AND visitor IS NOT NULL AND visitor != ''"
        )
        .get(since).c,
      comparisons: db
        .prepare("SELECT COUNT(*) AS c FROM events WHERE kind = 'compare' AND created_at >= ?")
        .get(since).c
    };

    const daily = db
      .prepare(
        `
      SELECT date(created_at) AS day,
             SUM(CASE WHEN kind = 'page_view' THEN 1 ELSE 0 END) AS visits,
             COUNT(DISTINCT CASE WHEN visitor IS NOT NULL AND visitor != '' THEN visitor END) AS visitors,
             SUM(CASE WHEN kind = 'compare' THEN 1 ELSE 0 END) AS comparisons
      FROM events
      WHERE created_at >= ?
      GROUP BY date(created_at)
      ORDER BY day DESC
    `
      )
      .all(since);

    const popular = db
      .prepare(
        `
      SELECT city_a, city_b, COUNT(*) AS count
      FROM events
      WHERE kind = 'compare' AND created_at >= ?
        AND city_a IS NOT NULL AND city_a != ''
        AND city_b IS NOT NULL AND city_b != ''
      GROUP BY city_a, city_b
      ORDER BY count DESC
      LIMIT 40
    `
      )
      .all(since);

    const feedback = db
      .prepare(
        `
      SELECT id, name, email, category, message, status, created_at
      FROM feedback
      ORDER BY datetime(created_at) DESC
      LIMIT 200
    `
      )
      .all();

    res.json({ totals, daily, popular, feedback, days });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'stats error' });
  }
});

app.patch('/api/admin/feedback/:id', authRequired, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const status = String(req.body?.status || '');
    if (!['new', 'read', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'invalid status' });
    }
    const info = db.prepare('UPDATE feedback SET status = ? WHERE id = ?').run(status, id);
    if (!info.changes) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'update failed' });
  }
});

app.post('/api/admin/ai-refresh', authRequired, async (req, res) => {
  if (!OPENAI_API_KEY) {
    return res.status(400).json({
      error: 'OPENAI_API_KEY تنظیم نشده. در .env قرار دهید.'
    });
  }
  try {
    // Build a short note from popular pairs + simple context (no invented facts)
    const popular = db
      .prepare(
        `
      SELECT city_a, city_b, COUNT(*) AS count
      FROM events WHERE kind = 'compare'
      GROUP BY city_a, city_b
      ORDER BY count DESC LIMIT 8
    `
      )
      .all();

    const list = popular.map((p) => `${p.city_a} ↔ ${p.city_b} (${p.count})`).join('\n') || 'هنوز داده‌ای نیست';

    const prompt = `You write a short bilingual (Persian first, then one English sentence) insight for a city-comparison site.
Only use the popular comparison pairs below as context. Do not invent statistics, distances, or political claims.
Keep under 80 words total. Neutral and helpful tone.

Popular pairs:
${list}`;

    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.4,
        max_tokens: 220,
        messages: [
          { role: 'system', content: 'You are a concise travel-data assistant.' },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (!r.ok) {
      const t = await r.text();
      throw new Error('OpenAI error: ' + t.slice(0, 200));
    }
    const data = await r.json();
    const text = data.choices?.[0]?.message?.content?.trim() || '';
    if (!text) throw new Error('empty AI response');

    const payload = JSON.stringify({
      text,
      source: 'site analytics + model summary'
    });
    db.prepare(
      `INSERT INTO meta (key, value, updated_at) VALUES ('ai_note', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).run(payload);

    res.json({ ok: true, note: text });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || 'AI failed' });
  }
});

// ---------- static + SPA-ish routes ----------
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, { extensions: ['html'] }));

// Pretty compare URLs used in index popular links
app.get('/compare/:a/:b', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

// Fallback
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'not found' });
  }
  res.status(404).sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`METRIC running on ${SITE_URL}`);
  console.log(`Admin: ${SITE_URL}/admin`);
  console.log(`DB: ${DB_PATH}`);
  if (ADMIN_PASSWORD === 'change-me-now' || JWT_SECRET.includes('dev-only')) {
    console.warn('⚠️  Change ADMIN_PASSWORD and JWT_SECRET before production!');
  }
});
