/**
 * 단독(브라우저) 빌드용 node:sqlite 셰임 — sql.js(SQLite WASM)로 DatabaseSync API 를 구현한다.
 * 서버 코드(server/src/db.ts, services/*)가 쓰는 표면만 지원한다:
 *   db.exec(sql) / db.prepare(sql).run(...params) / .get(...params) / .all(...params)
 */
import type initSqlJs from 'sql.js';

export type SqlJsStatic = Awaited<ReturnType<typeof initSqlJs>>;
export type SqlDatabase = InstanceType<SqlJsStatic['Database']>;
type SqlValue = number | string | Uint8Array | null;

let sqlJs: SqlJsStatic | null = null;
let initialBytes: Uint8Array | null = null;
let activeDb: SqlDatabase | null = null;

/** sql.js 초기화 직후(서버 모듈 import 전) 호출한다. */
export function configureSqlJs(SQ: SqlJsStatic, bytes: Uint8Array | null): void {
  sqlJs = SQ;
  initialBytes = bytes;
}

/** 영구 저장(IndexedDB)용으로 현재 DB 전체 바이트를 내보낸다. */
export function exportActiveDb(): Uint8Array | null {
  if (!activeDb) return null;
  try {
    /* sql.js 의 export() 는 내부적으로 DB 연결을 닫았다 다시 여므로,
       연결 단위 설정(PRAGMA foreign_keys = ON)을 다시 켜 줘야 ON DELETE CASCADE 가 유지된다. */
    const bytes = activeDb.export();
    try {
      activeDb.exec('PRAGMA foreign_keys = ON;');
    } catch {
      /* ignore */
    }
    return bytes;
  } catch {
    return null;
  }
}

function normalizeParam(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return v;
  return String(v);
}

function normalizeArgs(params: unknown[]): SqlValue[] {
  const arr = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
  return arr.map(normalizeParam);
}

class StatementSync {
  private readonly db: SqlDatabase;
  private readonly sql: string;

  constructor(db: SqlDatabase, sql: string) {
    this.db = db;
    this.sql = sql;
  }

  private withStatement<T>(args: unknown[], fn: (stmt: ReturnType<SqlDatabase['prepare']>) => T): T {
    const stmt = this.db.prepare(this.sql);
    try {
      const values = normalizeArgs(args);
      if (values.length > 0) stmt.bind(values);
      return fn(stmt);
    } finally {
      stmt.free();
    }
  }

  run(...params: unknown[]): { changes: number; lastInsertRowid: number } {
    this.withStatement(params, (stmt) => {
      stmt.step();
    });
    let lastInsertRowid = 0;
    try {
      const idStmt = this.db.prepare('SELECT last_insert_rowid() AS id');
      try {
        if (idStmt.step()) lastInsertRowid = Number(idStmt.getAsObject().id ?? 0);
      } finally {
        idStmt.free();
      }
    } catch {
      /* ignore */
    }
    return { changes: this.db.getRowsModified(), lastInsertRowid };
  }

  get(...params: unknown[]): Record<string, unknown> | undefined {
    return this.withStatement(params, (stmt) => {
      if (!stmt.step()) return undefined;
      return stmt.getAsObject() as Record<string, unknown>;
    });
  }

  all(...params: unknown[]): Record<string, unknown>[] {
    return this.withStatement(params, (stmt) => {
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>);
      return rows;
    });
  }
}

export class DatabaseSync {
  constructor(_filename?: string) {
    if (!sqlJs) throw new Error('[ongi-standalone] sql.js 가 아직 초기화되지 않았습니다.');
    const db = initialBytes && initialBytes.length > 0 ? new sqlJs.Database(initialBytes) : new sqlJs.Database();
    activeDb = db;
  }

  exec(sql: string): void {
    if (!activeDb) return;
    activeDb.exec(sql);
  }

  prepare(sql: string): StatementSync {
    if (!activeDb) throw new Error('[ongi-standalone] 데이터베이스가 열려 있지 않습니다.');
    return new StatementSync(activeDb, sql);
  }

  close(): void {
    if (activeDb) {
      activeDb.close();
      activeDb = null;
    }
  }
}

export default { DatabaseSync };
