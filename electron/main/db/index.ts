import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema>;

let db: Db | null = null;

export function initDb(dbPath: string, migrationsFolder: string): Db {
  mkdirSync(dirname(dbPath), { recursive: true });

  const sqlite = new Database(dbPath);
  // SQLite defaults foreign keys OFF, which would silently skip the
  // ON DELETE CASCADE the schema relies on for deleting an OpenBook.
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");

  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error("Database not initialised — call initDb() first");
  return db;
}

export { schema };
