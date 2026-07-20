'use strict';
/**
 * Very small JSON-file datastore. No native modules, no external database
 * required — works on any machine that can run Node.js. Good enough for the
 * scale of a single cybercafe (hundreds of members, a handful of machines).
 *
 * If you outgrow this later, swap out the load()/save() calls for a real
 * database — every place in server.js that touches data goes through here.
 */
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');

const DEFAULT_DB = {
  staff: [],
  members: [],
  games: [],
  machines: {},   // machineId -> { machineId, name, role, status, lastSeen }
  sessions: [],   // history log of started/ended sessions
  settings: { pricePerHour: 5 },
};

function ensureFile() {
  if (!fs.existsSync(DB_PATH)) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_DB, null, 2));
  }
}

function load() {
  ensureFile();
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  const data = JSON.parse(raw);
  // fill in any keys missing from an older db.json
  return { ...DEFAULT_DB, ...data };
}

function save(data) {
  // write to a temp file then rename — avoids a corrupted db.json if the
  // process is killed mid-write
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

/** Run `fn(db)` and persist whatever it mutates. Returns fn's return value. */
function transaction(fn) {
  const db = load();
  const result = fn(db);
  save(db);
  return result;
}

module.exports = { load, save, transaction, DB_PATH };
