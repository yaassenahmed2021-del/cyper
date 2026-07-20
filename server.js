'use strict';
require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const db = require('./lib/db');
const { verifyPassword, generateToken } = require('./lib/auth');

const PORT = process.env.PORT || 8080;
const PRICE_PER_HOUR = Number(process.env.PRICE_PER_HOUR ?? 5);
const CURRENCY = process.env.CURRENCY || 'SAR';
const API_KEY = process.env.API_KEY || ''; // shared secret every kiosk machine must send

const app = express();
app.use(express.json());

// ── CORS: kiosk windows load lock.html/index.html from file:// and fetch
//    this API cross-origin, so we allow it explicitly. ─────────────────────
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ── Simple shared-secret gate for kiosk-facing endpoints ───────────────────
// Every machine build should have config/server.config.json:apiKey set to the
// same value as API_KEY below (see server/.env.example). This stops random
// internet traffic from reading your member list or starting sessions.
function requireApiKey(req, res, next) {
  if (!API_KEY) return next(); // not configured -> open (fine for LAN-only setups)
  if (req.get('X-API-Key') === API_KEY) return next();
  return res.status(401).json({ error: 'Invalid or missing API key' });
}

// ── Admin dashboard auth (separate from the kiosk API key) ─────────────────
// In-memory token store: token -> staff id. Lost on restart (staff just logs
// in again) — fine for a small admin dashboard, no extra dependency needed.
const adminTokens = new Map();

function requireAdmin(req, res, next) {
  const auth = req.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const staffId = token && adminTokens.get(token);
  if (!staffId) return res.status(401).json({ error: 'Not authenticated' });
  req.staffId = staffId;
  next();
}

// ─── Auth ───────────────────────────────────────────────────────────────────
// Used by BOTH: staff logging in locally at a kiosk (main.js -> staff:verify)
// AND staff logging into the web admin dashboard.
app.post('/api/auth/login', requireApiKey, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const data = db.load();
  const staff = data.staff.find(s => s.username.toLowerCase() === String(username).toLowerCase());
  if (!staff || !verifyPassword(password, staff.salt, staff.hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = generateToken();
  adminTokens.set(token, staff.id);

  res.json({ admin: { id: staff.id, username: staff.username, name: staff.name }, token });
});

// ─── Members (pre-registered by you, the operator) ─────────────────────────
app.get('/api/users', requireApiKey, (req, res) => {
  const data = db.load();
  res.json(data.members.map(m => ({ id: m.id, username: m.username, balance: m.balance })));
});

app.get('/api/members', requireAdmin, (req, res) => {
  const data = db.load();
  res.json(data.members);
});

app.post('/api/members', requireAdmin, (req, res) => {
  const { username, balance } = req.body || {};
  if (!username) return res.status(400).json({ error: 'username required' });
  const member = db.transaction(data => {
    const id = (data.members.at(-1)?.id || 0) + 1;
    const m = { id, username, balance: Number(balance) || 0 };
    data.members.push(m);
    return m;
  });
  res.json(member);
});

app.post('/api/members/:id/topup', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const amount = Number(req.body?.amount);
  if (!amount) return res.status(400).json({ error: 'amount required' });
  const member = db.transaction(data => {
    const m = data.members.find(m => m.id === id);
    if (!m) return null;
    m.balance = Number((m.balance + amount).toFixed(2));
    return m;
  });
  if (!member) return res.status(404).json({ error: 'Member not found' });
  res.json(member);
});

// ─── Games catalog ──────────────────────────────────────────────────────────
app.get('/api/games', requireApiKey, (req, res) => {
  const data = db.load();
  res.json(data.games);
});

// ─── Sessions ───────────────────────────────────────────────────────────────
app.post('/api/sessions', requireApiKey, (req, res) => {
  const { machineId, userId, allocatedMinutes } = req.body || {};
  if (!machineId || !userId || !allocatedMinutes) {
    return res.status(400).json({ error: 'machineId, userId and allocatedMinutes are required' });
  }

  const result = db.transaction(data => {
    const member = data.members.find(m => m.id === userId);
    if (!member) return { error: 'Member not found', status: 404 };

    const cost = Number((PRICE_PER_HOUR * (allocatedMinutes / 60)).toFixed(2));
    if (PRICE_PER_HOUR > 0 && member.balance < cost) {
      return { error: `Insufficient balance (needs ${cost} ${CURRENCY})`, status: 402 };
    }
    member.balance = Number((member.balance - cost).toFixed(2));

    const session = {
      id: (data.sessions.at(-1)?.id || 0) + 1,
      machineId, userId, memberUsername: member.username,
      allocatedMinutes, cost, startedAt: Date.now(), endedAt: null,
    };
    data.sessions.push(session);

    data.machines[machineId] = {
      ...(data.machines[machineId] || {}),
      machineId, status: 'occupied', currentSessionId: session.id, lastSeen: Date.now(),
    };

    return { session, balance: member.balance };
  });

  if (result.error) return res.status(result.status).json({ error: result.error });

  io.emit('machine:update', db.load().machines[machineId]);
  res.json({ allocatedMinutes, balance: result.balance, machineId, userId });
});

// ─── Remote machine commands (admin dashboard -> kiosk, via socket) ────────
app.get('/api/machines', requireAdmin, (req, res) => {
  res.json(Object.values(db.load().machines));
});

app.post('/api/machines/:id/command', requireAdmin, (req, res) => {
  const machineId = Number(req.params.id);
  const { command, payload } = req.body || {};
  if (!command) return res.status(400).json({ error: 'command required' });
  io.emit(`machine:${machineId}:command`, { command, payload });
  res.json({ ok: true });
});

// ─── Admin dashboard (static site) ─────────────────────────────────────────
app.use('/admin', express.static(path.join(__dirname, 'public', 'admin')));
app.get('/', (req, res) => res.redirect('/admin'));

// ─── HTTP + Socket.IO ───────────────────────────────────────────────────────
const server = http.createServer(app);
const io = new Server(server, { path: '/ws', cors: { origin: '*' } });

io.on('connection', socket => {
  socket.on('machine:heartbeat', ({ machineId, role, status }) => {
    if (!machineId) return;
    const updated = db.transaction(data => {
      data.machines[machineId] = {
        ...(data.machines[machineId] || {}),
        machineId, role, status, lastSeen: Date.now(),
      };
      return data.machines[machineId];
    });
    io.emit('machine:update', updated);
  });

  socket.on('service:request', ({ machineId, message }) => {
    console.log(`[service:request] machine ${machineId}: ${message}`);
    io.emit('machine:service_request', { machineId, message, at: Date.now() });
  });

  socket.on('security:tamper_attempt', ({ machineId, reason, count }) => {
    console.warn(`[tamper] machine ${machineId}: ${reason} (attempt #${count})`);
    io.emit('machine:tamper', { machineId, reason, count, at: Date.now() });
  });

  socket.on('command:ack', ({ machineId, command, success }) => {
    console.log(`[command:ack] machine ${machineId} ${command} -> ${success}`);
  });
});

server.listen(PORT, () => {
  console.log(`CyberControl server listening on port ${PORT}`);
  console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
  if (!API_KEY) {
    console.warn('WARNING: API_KEY is not set in .env — kiosk endpoints are open to anyone who can reach this server.');
  }
});
