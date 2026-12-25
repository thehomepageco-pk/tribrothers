#!/usr/bin/env node
/**
 * Restore a JSON backup created by scripts/backup.js.
 * Usage: npm run restore -- backups/<timestamp>
 * This replaces documents in each backed-up collection. It does not drop other collections.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/software';

async function main() {
  const source = process.argv[2];
  if (!source) {
    console.error('Usage: npm run restore -- backups/<timestamp>');
    process.exit(1);
  }
  const dir = path.resolve(source);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('Backup manifest not found:', manifestPath);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  await mongoose.connect(MONGO_URI);

  for (const entry of manifest.collections || []) {
    const file = path.join(dir, `${entry.name}.json`);
    if (!fs.existsSync(file)) {
      console.warn('Skipping missing file', file);
      continue;
    }
    const docs = JSON.parse(fs.readFileSync(file, 'utf8'));
    const collection = mongoose.connection.db.collection(entry.name);
    await collection.deleteMany({});
    if (docs.length) await collection.insertMany(docs);
    console.log(`Restored ${entry.name}: ${docs.length}`);
  }

  await mongoose.disconnect();
  console.log('Restore complete');
}

main().catch(async (err) => {
  console.error(err.message || err);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exit(1);
});
