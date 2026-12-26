import bcrypt from 'bcryptjs';
import { openStore } from './store.mjs';

const fallback = process.env.LUMORA_AI_MODE ?? 'mock';
if ((process.env.LUMORA_CHAT_MODE ?? fallback) !== 'mock' ||
    (process.env.LUMORA_IMAGE_MODE ?? fallback) !== 'mock' ||
    !/^demo(?:-|$)/.test(process.env.LUMORA_STORE ?? '')) {
  throw new Error('Usa un almacen demo separado y modo simulado');
}
const db = openStore();
try {
  const hash = await bcrypt.hash('Lumora-Demo-2026!', 12);
  db.exec('BEGIN IMMEDIATE');
  for (const name of ['Ada', 'Bruno']) {
    const email = name.toLowerCase() + '@example.test';
    const result = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
      .run(name, email, hash);
    if (result.changes) db.prepare('INSERT INTO principals (user_id) VALUES (?)').run(result.lastInsertRowid);
  }
  db.exec('COMMIT');
} finally {
  db.close();
}
