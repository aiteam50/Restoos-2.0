import fs from 'fs';
import { openDb, dbPath } from '../lib/db';

const file = dbPath();
if (process.argv.includes('--reset')) {
  for (const f of [file, file + '-wal', file + '-shm']) if (fs.existsSync(f)) fs.rmSync(f);
  console.log('Removed old database.');
}
const d = openDb(file);
const c = (t: string) => (d.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as any).c;
console.log(`Database ready at ${file}`);
console.log(`users=${c('users')} menu_items=${c('menu_items')} ingredients=${c('ingredients')} orders=${c('orders')}`);
console.log('Demo PINs: Owner 1111, Manager 2222, Cashier 3333, Chef 4444, Riders 5555 / 6666');
