import type { AnyColumn, SQL, SQLWrapper } from "drizzle-orm";
import { ilike, like, notIlike, notLike, sql } from "drizzle-orm";
import { alias as sqliteAlias } from "drizzle-orm/sqlite-core";

export type DbDialect = "sqlite" | "pg";

const ACTIVE_DIALECT: DbDialect = "sqlite";

export function getDbDialect(): DbDialect {
  return ACTIVE_DIALECT;
}

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const err = error as { code?: unknown; cause?: unknown };
  if (typeof err.code === "string") {
    return err.code;
  }
  if (err.cause) {
    return getErrorCode(err.cause);
  }
  return undefined;
}

/**
 * Returns true if the database error represents a UNIQUE or PRIMARY KEY
 * constraint violation on either SQLite or PostgreSQL.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  const code = getErrorCode(error);
  return (
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
    code === "23505"
  );
}

/**
 * Returns true if the database error represents a foreign key constraint
 * violation on either SQLite or PostgreSQL, e.g. deleting a row that another
 * row still references with `onDelete: "restrict"`.
 */
export function isForeignKeyConstraintError(error: unknown): boolean {
  const code = getErrorCode(error);
  return code === "SQLITE_CONSTRAINT_FOREIGNKEY" || code === "23503";
}

/**
 * Case-insensitive LIKE across SQLite (LIKE is ASCII case-insensitive) and
 * PostgreSQL (ILIKE).
 */
export function ciLike(
  column: Parameters<typeof like>[0],
  pattern: string,
): SQL {
  return ACTIVE_DIALECT === "pg"
    ? ilike(column, pattern)
    : like(column, pattern);
}

// Builds a LIKE pattern that matches `value` as a literal substring. It must be
// used with an explicit ESCAPE '\' clause, as SQLite has no default one.
function containsPattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

/**
 * Case-insensitive literal substring match across SQLite and PostgreSQL. Unlike
 * `ciLike`, `%`, `_` and `\` in the value have no special meaning.
 */
export function ciContains(
  column: Parameters<typeof like>[0],
  value: string,
): SQL {
  const op = ACTIVE_DIALECT === "pg" ? ilike : like;
  return sql`${op(column, containsPattern(value))} ESCAPE '\\'`;
}

/**
 * Negated form of `ciContains`. Like NOT LIKE, it's NULL for NULL columns.
 */
export function ciNotContains(
  column: Parameters<typeof notLike>[0],
  value: string,
): SQL {
  const op = ACTIVE_DIALECT === "pg" ? notIlike : notLike;
  return sql`${op(column, containsPattern(value))} ESCAPE '\\'`;
}

/**
 * Portable boolean FALSE literal valid in WHERE / COALESCE on both SQLite
 * (>= 3.23) and PostgreSQL.
 */
export function sqlFalse(): SQL {
  return sql`false`;
}

/**
 * 1-based substring search position (0 when not found): INSTR on SQLite,
 * STRPOS on PostgreSQL.
 */
export function sqlInstr(
  haystack: AnyColumn | SQLWrapper,
  needle: string | SQLWrapper,
): SQL<number> {
  return ACTIVE_DIALECT === "pg"
    ? sql<number>`STRPOS(${haystack}, ${needle})`
    : sql<number>`INSTR(${haystack}, ${needle})`;
}

/**
 * UTF-8 byte length of a text column: length(CAST(col AS BLOB)) on SQLite,
 * octet_length(col) on PostgreSQL.
 */
export function sqlByteLength(column: AnyColumn | SQLWrapper): SQL<number> {
  return ACTIVE_DIALECT === "pg"
    ? sql<number>`octet_length(${column})`
    : sql<number>`length(CAST(${column} AS BLOB))`;
}

/**
 * Dialect-neutral table aliasing wrapper so callers never import
 * `drizzle-orm/sqlite-core` or `drizzle-orm/pg-core` directly.
 */
export const aliasTable = sqliteAlias;
