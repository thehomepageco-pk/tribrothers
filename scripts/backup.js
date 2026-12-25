#!/usr/bin/env node
/**
 * Write a JSON backup of the Tri Brothers database.
 * Usage: npm run backup
 * Optional: BACKUP_DIR=/path npm run backup
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/software';

async function main() {
  await mongoose.connect(MONGO_URI);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const root = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
  const dir = path.join(root, stamp);
  fs.mkdirSync(dir, { recursive: true });

  const collections = await mongoose.connection.db.listCollections().toArray();
  const manifest = { createdAt: new Date().toISOString(), database: mongoose.connection.name, collections: [] };

  for (const info of collections) {
    const name = info.name;
    if (!name || name.startsWith('system.')) continue;
    const docs = await mongoose.connection.db.collection(name).find({}).toArray();
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(docs, null, 2));
    manifest.collections.push({ name, count: docs.length });
  }

  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Backup written to ${dir}`);
  console.log(manifest.collections.map((c) => `${c.name}: ${c.count}`).join('\n'));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err.message || err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});
