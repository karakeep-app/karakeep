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

/**
 * Case-insensitive NOT LIKE across SQLite and PostgreSQL.
 */
export function ciNotLike(
  column: Parameters<typeof notLike>[0],
  pattern: string,
): SQL {
  return ACTIVE_DIALECT === "pg"
    ? notIlike(column, pattern)
    : notLike(column, pattern);
}

/**
 * Escape LIKE metacharacters so a user-supplied value matches literally.
 * Backslash is escaped first because it is also the pattern's escape
 * character.
 */
function escapeLikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Case-insensitive literal substring match: WHERE column CONTAINS value.
 * Unlike `ciLike`, `%` and `_` in the value are not treated as wildcards.
 */
export function ciLikeContains(
  column: Parameters<typeof like>[0],
  value: string,
): SQL {
  return ACTIVE_DIALECT === "pg"
    ? sql`${ilike(column, `%${escapeLikeLiteral(value)}%`)} ESCAPE '\\'`
    : sql`${like(column, `%${escapeLikeLiteral(value)}%`)} ESCAPE '\\'`;
}

/**
 * Case-insensitive literal substring non-match: WHERE column NOT CONTAINS
 * value.
 */
export function ciNotLikeContains(
  column: Parameters<typeof notLike>[0],
  value: string,
): SQL {
  return ACTIVE_DIALECT === "pg"
    ? sql`${notIlike(column, `%${escapeLikeLiteral(value)}%`)} ESCAPE '\\'`
    : sql`${notLike(column, `%${escapeLikeLiteral(value)}%`)} ESCAPE '\\'`;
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
