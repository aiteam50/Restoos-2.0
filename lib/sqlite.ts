import { DatabaseSync } from 'node:sqlite';

/** Node's built-in SQLite (Node 22.13+). No native packages to compile on install. */
export type DB = DatabaseSync;
export { DatabaseSync };

const depth = new WeakMap<DB, number>();

/** Wraps fn in a transaction (nested calls use savepoints). Returns a function, like better-sqlite3's db.transaction. */
export function transaction<T>(d: DB, fn: () => T): () => T {
  return () => {
    const n = depth.get(d) ?? 0;
    const sp = `sp_${n}`;
    d.exec(n === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    depth.set(d, n + 1);
    try {
      const r = fn();
      d.exec(n === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return r;
    } catch (e) {
      d.exec(n === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    } finally {
      depth.set(d, n);
    }
  };
}
