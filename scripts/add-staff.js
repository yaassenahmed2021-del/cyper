#!/usr/bin/env node
'use strict';
// Usage: node scripts/add-staff.js <username> <password> ["Display Name"]
const db = require('../lib/db');
const { hashPassword } = require('../lib/auth');

const [, , username, password, name] = process.argv;
if (!username || !password) {
  console.error('Usage: node scripts/add-staff.js <username> <password> ["Display Name"]');
  process.exit(1);
}

const staff = db.transaction(data => {
  if (data.staff.some(s => s.username.toLowerCase() === username.toLowerCase())) {
    throw new Error(`Staff "${username}" already exists`);
  }
  const { salt, hash } = hashPassword(password);
  const id = (data.staff.at(-1)?.id || 0) + 1;
  const s = { id, username, salt, hash, name: name || username };
  data.staff.push(s);
  return s;
});

console.log(`✓ Staff account created: ${staff.username} (id ${staff.id})`);
