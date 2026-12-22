/**
 * 온기(Ongi) 단독 실행 브리지
 * ─────────────────────────────────────────────────────────────
 * VITE_STANDALONE=1 빌드에서만 포함된다. 서버 없이(정적 파일만으로) 앱이 동작하도록:
 *   1) sql.js(SQLite WASM)를 초기화하고 IndexedDB 에 저장된 DB 바이트를 불러온다.
 *   2) server/dist 의 실제 백엔드 코드(routes/api.ts · services/* · seed.ts)를
 *      가상 모듈(virtual:ongi-standalone-server)로 불러와 브라우저 안에서 그대로 실행한다.
 *   3) window.fetch('/api/...') 호출을 가로채 로컬 라우터로 전달하고,
 *      요청마다 DB 전체를 IndexedDB 에 영구 저장한다.
 */
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { configureSqlJs, exportActiveDb } from './shims/sqlite';
import { BufferShim } from './shims/buffer';
import { setAfterRequestHook } from './shims/express';
import { loadStoredDb, saveStoredDb } from './idbStore';

type ServerModule = typeof import('virtual:ongi-standalone-server');

let serverModule: ServerModule | null = null;
let readyPromise: Promise<void> | null = null;
let persistChain: Promise<void> = Promise.resolve();

function installGlobals(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.process === 'undefined') g.process = { env: {} };
  if (typeof g.Buffer === 'undefined') g.Buffer = BufferShim;
}

/** 현재 메모리 DB 스냅샷을 IndexedDB 에 저장한다 (호출 즉시 스냅샷을 떠서 순서대로 기록). */
export function persistNow(): Promise<void> {
  const bytes = exportActiveDb();
  if (!bytes) return persistChain;
  persistChain = persistChain
    .then(() => saveStoredDb(bytes))
    .catch(() => {
      /* 저장 실패해도 메모리 DB 는 계속 동작 */
    });
  return persistChain;
}

export function initStandalone(): Promise<void> {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    installGlobals();
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    let stored: Uint8Array | null = null;
    try {
      stored = await loadStoredDb();
    } catch {
      stored = null;
    }
    configureSqlJs(SQL, stored);
    /* 서버 모듈은 sql.js 초기화 뒤에 동적으로 불러온다 (db.ts 의 top-level DatabaseSync 생성 때문) */
    const mod = await import('virtual:ongi-standalone-server');
    serverModule = mod;
    mod.bootServer();
    setAfterRequestHook(() => {
      void persistNow();
    });
    /* 첫 실행 시 시드 데이터, 재실행 시 마이그레이션 결과를 즉시 저장 */
    await persistNow();

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        void persistNow();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void persistNow();
      });
    }
  })();
  return readyPromise;
}

/** api.ts 의 fetch 호출을 대신 처리하는 로컬 요청 함수 */
export async function standaloneFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!readyPromise) await initStandalone();
  await readyPromise;
  if (!serverModule) throw new Error('[ongi-standalone] 서버 모듈이 준비되지 않았습니다.');

  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(urlStr, window.location.href);
  let path = u.pathname;
  if (path === '/api' || path.startsWith('/api/')) path = path.slice(4) || '/';

  const requestMethod = input instanceof Request ? input.method : 'GET';
  const method = (init?.method ?? requestMethod).toUpperCase();
  const headerSource = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const headers: Record<string, string> = {};
  headerSource.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  let bodyText: string | null = null;
  if (typeof init?.body === 'string') bodyText = init.body;
  else if (init?.body != null) bodyText = String(init.body);

  return serverModule.getApiRouter().handle(method, `${path}${u.search}`, headers, bodyText);
}
