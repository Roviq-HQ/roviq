import { type Type } from '@nestjs/common';
import { Field, Int, ObjectType } from '@nestjs/graphql';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { PageInfo } from '@roviq/nestjs-graphql';
import { isUUID } from 'class-validator';
import { type AnyColumn, type SQL, sql } from 'drizzle-orm';

/**
 * Creates a Relay-style Connection type for the given node type.
 * Usage: `const InstituteConnection = createConnectionType(InstituteModel, 'Institute');`
 */
export function createConnectionType<T>(nodeType: Type<T>, name: string) {
  @ObjectType(`${name}Edge`)
  class EdgeType {
    @Field(() => nodeType)
    node!: T;

    @Field()
    cursor!: string;
  }

  @ObjectType(`${name}Connection`)
  class ConnectionType {
    @Field(() => [EdgeType])
    edges!: EdgeType[];

    @Field(() => PageInfo)
    pageInfo!: PageInfo;

    @Field(() => Int)
    totalCount!: number;
  }

  return { ConnectionType, EdgeType };
}

/** Encode a cursor from an object */
export function encodeCursor(data: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(data)).toString('base64url');
}

/** Decode a cursor to an object */
export function decodeCursor(cursor: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf-8'));
}

/** Reverses `encodeCursor({ id })` for keyset pages on a uuid id; anything else is refused. */
export function decodeIdCursor(cursor: string): string {
  const match = /^\{"id":"([0-9a-f-]{36})"\}$/.exec(Buffer.from(cursor, 'base64url').toString());
  const id = match?.[1];
  if (!id || !isUUID(id)) {
    throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
  return id;
}

/** Cursor of a row at `offset` (zero-based) in a list ordered by a column that is not unique. */
export function encodeOffsetCursor(id: string, offset: number): string {
  return encodeCursor({ id, offset });
}

/** Reverses `encodeOffsetCursor` to the offset; any other cursor, an id-only one included, is refused. */
export function decodeOffsetCursor(cursor: string): number {
  const match = /^\{"id":"([0-9a-f-]{36})","offset":(0|[1-9]\d{0,8})\}$/.exec(
    Buffer.from(cursor, 'base64url').toString(),
  );
  if (!match?.[1] || !match[2] || !isUUID(match[1])) {
    throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
  return Number(match[2]);
}

/**
 * A timestamp column as the text of a cursor. It keeps the microseconds that a `Date` drops, so
 * rows created in the same millisecond are neither skipped nor repeated.
 */
export function cursorTimestamp(column: AnyColumn): SQL<string> {
  return sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Replaces the row's `createdAtText` (`cursorTimestamp`) with the cursor of the row. */
export function withCreatedAtCursor<T extends { id: string; createdAtText: string }>({
  createdAtText,
  ...row
}: T): Omit<T, 'createdAtText'> & { cursor: string } {
  return { ...row, cursor: encodeCursor({ createdAt: createdAtText, id: row.id }) };
}

const CREATED_AT_CURSOR =
  /^\{"createdAt":"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)","id":"([0-9a-f-]{36})"\}$/;

/** Reverses `encodeCursor({ createdAt, id })`; anything a database would refuse is refused here. */
export function decodeCreatedAtCursor(cursor: string): { createdAt: string; id: string } {
  const [, createdAt, id] =
    CREATED_AT_CURSOR.exec(Buffer.from(cursor, 'base64url').toString()) ?? [];
  if (!createdAt || !id || !isUUID(id) || !isRealTimestamp(createdAt)) {
    throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
  return { createdAt, id };
}

/** Cursor of a row in a list ordered by a nullable `date` column (`YYYY-MM-DD`), then id. */
export function encodeDateCursor(date: string | null, id: string): string {
  return encodeCursor({ date, id });
}

const DATE_CURSOR = /^\{"date":(?:null|"(\d{4}-\d{2}-\d{2})"),"id":"([0-9a-f-]{36})"\}$/;

/** Reverses `encodeDateCursor`; any other cursor is refused. */
export function decodeDateCursor(cursor: string): { date: string | null; id: string } {
  const match = DATE_CURSOR.exec(Buffer.from(cursor, 'base64url').toString());
  const date = match?.[1] ?? null;
  const id = match?.[2];
  if (!id || !isUUID(id) || (date !== null && !isRealTimestamp(`${date}T00:00:00Z`))) {
    throw new BusinessException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
  return { date, id };
}

/** `Date` moves 30 February to March and knows a year 0; PostgreSQL refuses both. */
function isRealTimestamp(text: string): boolean {
  const date = new Date(text);
  if (Number.isNaN(date.getTime()) || text.startsWith('0000')) return false;
  return date.toISOString().slice(0, 19) === text.slice(0, 19);
}
