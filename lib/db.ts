import fs from 'fs';
import path from 'path';
import { DatabaseSync, type DB } from './sqlite';
import { SCHEMA } from './schema';
import { seed } from './seed';
import { migrate } from './migrate';
import { seedRecipes } from './demo';

const g = globalThis as unknown as { __restroosDb?: DB };

/** Opens a database, creates tables if missing, and seeds demo data on first run. */
export function openDb(file: string, { autoSeed = true } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  d.exec(SCHEMA);
  migrate(d);
  const n = d.prepare('SELECT COUNT(*) c FROM users').get() as { c: number };
  if (autoSeed && n.c === 0) seed(d);
  else if (n.c > 0 && (d.prepare('SELECT COUNT(*) c FROM recipes').get() as any).c === 0) seedRecipes(d); // upgrading a Level 1 database
  return d;
}

export function dbPath() {
  return process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'restroos.db');
}

export function db(): DB {
  if (!g.__restroosDb) g.__restroosDb = openDb(dbPath());
  return g.__restroosDb;
}
