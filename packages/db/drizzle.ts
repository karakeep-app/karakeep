import "dotenv/config";

import path from "path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import serverConfig from "@karakeep/shared/config";

import dbConfig from "./drizzle.config";
import { instrumentDatabase } from "./instrumentation";
import * as schema from "./schema";
import { openSqliteDatabase } from "./sqlite";

import type { DB } from "./types";

function openDb() {
  const sqlite = openSqliteDatabase(dbConfig.dbCredentials.url, {
    readOnly: serverConfig.degradedMode,
    walMode: serverConfig.database.walMode,
    cacheSizeMb: serverConfig.database.cacheSizeMb,
  });
  if (serverConfig.tracing.enabled) {
    instrumentDatabase(sqlite);
  }
  return sqlite;
}

// Next.js loads this module once for the pages and once for the API route
// handlers, which would open two connections, each with its own page cache.
// Share one connection per process through globalThis instead.
const globalForDb = globalThis as { __karakeepSqlite?: Database.Database };
const sqlite = (globalForDb.__karakeepSqlite ??= openDb());

export const db: DB = drizzle(sqlite, { schema });
export type { DB };

export function getInMemoryDB(runMigrations: boolean) {
  const mem = new Database(":memory:");
  const db = drizzle(mem, { schema, logger: false });
  if (runMigrations) {
    migrate(db, { migrationsFolder: path.resolve(__dirname, "./drizzle") });
  }
  return db;
}
