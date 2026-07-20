#!/usr/bin/env node
'use strict';
// Bulk-register members from a CSV file so you don't have to add them one by one.
// CSV format (no header row needed, header is auto-detected and skipped):
//   username,balance
//   ali_gamer,50
//   sara_pro,25.5
//
// Usage: node scripts/import-members.js members.csv
const fs = require('fs');
const db = require('../lib/db');

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/import-members.js <path-to-csv>');
  process.exit(1);
}

const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);

let added = 0, skipped = 0;
db.transaction(data => {
  for (const line of lines) {
    const [usernameRaw, balanceRaw] = line.split(',').map(s => s?.trim());
    if (!usernameRaw || usernameRaw.toLowerCase() === 'username') continue; // skip header
    if (data.members.some(m => m.username.toLowerCase() === usernameRaw.toLowerCase())) {
      skipped++;
      continue;
    }
    const id = (data.members.at(-1)?.id || 0) + 1;
    data.members.push({ id, username: usernameRaw, balance: Number(balanceRaw) || 0 });
    added++;
  }
});

console.log(`✓ Imported ${added} members${skipped ? `, skipped ${skipped} duplicates` : ''}.`);
