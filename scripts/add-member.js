#!/usr/bin/env node
'use strict';
// Usage: node scripts/add-member.js <username> [startingBalance]
const db = require('../lib/db');

const [, , username, balance] = process.argv;
if (!username) {
  console.error('Usage: node scripts/add-member.js <username> [startingBalance]');
  process.exit(1);
}

const member = db.transaction(data => {
  if (data.members.some(m => m.username.toLowerCase() === username.toLowerCase())) {
    throw new Error(`Member "${username}" already exists`);
  }
  const id = (data.members.at(-1)?.id || 0) + 1;
  const m = { id, username, balance: Number(balance) || 0 };
  data.members.push(m);
  return m;
});

console.log(`✓ Member registered: ${member.username} (id ${member.id}, balance ${member.balance})`);
