#!/usr/bin/env node
'use strict';
// Usage: node scripts/add-game.js <name> <category> <launchType> <launchPath> [coverImageUrl]
// launchType is one of: steam | epic | battlenet | direct
//   steam:     launchPath = Steam App ID, e.g. 730 (Counter-Strike 2)
//   epic:      launchPath = Epic app name/id
//   battlenet: launchPath = Battle.net product code
//   direct:    launchPath = full path to the game's .exe on the kiosk PC
const db = require('../lib/db');

const [, , name, category, launchType, launchPath, coverImage] = process.argv;
if (!name || !launchType || !launchPath) {
  console.error('Usage: node scripts/add-game.js <name> <category> <launchType> <launchPath> [coverImageUrl]');
  process.exit(1);
}

const game = db.transaction(data => {
  const id = (data.games.at(-1)?.id || 0) + 1;
  const g = { id, name, category: category || '', launchType, launchPath, coverImage: coverImage || '', isActive: true };
  data.games.push(g);
  return g;
});

console.log(`✓ Game added: ${game.name} (id ${game.id})`);
