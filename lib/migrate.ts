import type { DB } from './sqlite';
import { L2_COLUMNS, L2_INDEXES, SCHEMA_L2 } from './schema';

/** Upgrades a Level 1 database to Level 2 in place. Safe to run on every start. */
export function migrate(d: DB) {
  d.exec(SCHEMA_L2);
  for (const [table, col, def] of L2_COLUMNS) {
    const cols = (d.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name);
    if (!cols.includes(col)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
  // Level 1 stock_movements only allowed manual types; rebuild it to allow 'consumption'.
  const sql = (d.prepare(`SELECT sql FROM sqlite_master WHERE name = 'stock_movements'`).get() as any)?.sql as string;
  if (sql && !sql.includes("'consumption'")) {
    d.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      CREATE TABLE stock_movements_new (
        id INTEGER PRIMARY KEY,
        ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
        type TEXT NOT NULL CHECK (type IN ('stock_in','wastage','staff_meal','spoilage','correction','consumption')),
        qty REAL NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        user_id INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL,
        order_item_id INTEGER,
        po_id INTEGER
      );
      INSERT INTO stock_movements_new (id, ingredient_id, type, qty, reason, user_id, created_at, order_item_id, po_id)
        SELECT id, ingredient_id, type, qty, reason, user_id, created_at, order_item_id, po_id FROM stock_movements;
      DROP TABLE stock_movements;
      ALTER TABLE stock_movements_new RENAME TO stock_movements;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }
  d.exec(L2_INDEXES);
}
