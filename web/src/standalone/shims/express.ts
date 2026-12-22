/**
 * 단독(브라우저) 빌드용 express 셰임.
 * server/src/routes/api.ts 가 쓰는 Router 표면만 구현한다:
 *   Router() · use(fn) · get/post/patch/delete(path, handler)
 *   req: method·path·params·query·body·headers·auth
 *   res: status()·setHeader()·json()·write()·flushHeaders()·end()·headersSent
 * 반환값은 표준 `Response` 이고, SSE(write/flushHeaders/end)는 ReadableStream 으로 실시간 전달한다.
 */

export type NextFunction = (err?: unknown) => void;
type AnyRequest = Record<string, any>;
type Handler = (req: AnyRequest, res: ShimResponse, next: NextFunction) => unknown;

interface RouteDef {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

let afterRequestHook: (() => void) | null = null;
export function setAfterRequestHook(fn: (() => void) | null): void {
  afterRequestHook = fn;
}

function compilePattern(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const src = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${src}/?$`), keys };
}

const encoder = new TextEncoder();

export class ShimResponse {
  statusCode = 200;
  readonly headers = new Headers();
  headersSentFlag = false;
  ended = false;

  private bodyChunks: Uint8Array[] = [];
  private streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private stream: ReadableStream<Uint8Array> | null = null;
  private resolveResponse!: (res: Response) => void;
  private resolveFinished!: () => void;
  readonly responsePromise: Promise<Response>;
  readonly finishedPromise: Promise<void>;

  constructor() {
    this.responsePromise = new Promise((resolve) => {
      this.resolveResponse = resolve;
    });
    this.finishedPromise = new Promise((resolve) => {
      this.resolveFinished = resolve;
    });
  }

  get headersSent(): boolean {
    return this.headersSentFlag;
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string | number | readonly string[]): this {
    const v = Array.isArray(value) ? value.join(', ') : String(value);
    this.headers.set(name, v);
    return this;
  }

  json(body: unknown): this {
    if (this.ended) return this;
    const text = JSON.stringify(body);
    this.headers.set('Content-Type', 'application/json; charset=utf-8');
    this.headersSentFlag = true;
    this.ended = true;
    this.resolveResponse(new Response(text, { status: this.statusCode, headers: this.headers }));
    this.resolveFinished();
    return this;
  }

  flushHeaders(): void {
    if (this.stream) return;
    this.headersSentFlag = true;
    this.stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.streamController = controller;
        for (const chunk of this.bodyChunks) controller.enqueue(chunk);
        this.bodyChunks = [];
      },
      cancel: () => {
        /* 소비자가 스트림을 닫아도 서버 핸들러는 계속 진행한다 */
      },
    });
    this.resolveResponse(new Response(this.stream, { status: this.statusCode, headers: this.headers }));
  }

  write(chunk: string | Uint8Array): boolean {
    if (this.ended) return false;
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    if (this.streamController) {
      try {
        this.streamController.enqueue(bytes);
      } catch {
        /* 스트림이 이미 닫힘 */
      }
    } else {
      this.bodyChunks.push(bytes);
    }
    return true;
  }

  end(chunk?: string | Uint8Array): this {
    if (chunk !== undefined) this.write(chunk);
    if (this.ended) return this;
    if (!this.stream) this.flushHeaders();
    this.ended = true;
    try {
      this.streamController?.close();
    } catch {
      /* ignore */
    }
    this.resolveFinished();
    return this;
  }
}

class RouterImpl {
  private readonly middlewares: Handler[] = [];
  private readonly routes: RouteDef[] = [];

  use(handler: Handler): this {
    this.middlewares.push(handler);
    return this;
  }

  private add(method: string, pattern: string, handler: Handler): this {
    const { regex, keys } = compilePattern(pattern);
    this.routes.push({ method, regex, keys, handler });
    return this;
  }

  get(pattern: string, handler: Handler): this {
    return this.add('GET', pattern, handler);
  }
  post(pattern: string, handler: Handler): this {
    return this.add('POST', pattern, handler);
  }
  patch(pattern: string, handler: Handler): this {
    return this.add('PATCH', pattern, handler);
  }
  put(pattern: string, handler: Handler): this {
    return this.add('PUT', pattern, handler);
  }
  delete(pattern: string, handler: Handler): this {
    return this.add('DELETE', pattern, handler);
  }

  private fail(res: ShimResponse, err: unknown): void {
    if (res.ended) return;
    const e = (err ?? {}) as Error & { status?: number };
    if (!e.status) console.error('[ongi-standalone api] error:', e);
    res.status(e.status ?? 500).json({
      error: e.status ? e.message : '서버 내부 오류가 발생했습니다.',
      detail: e.message,
    });
  }

  async handle(
    method: string,
    urlWithQuery: string,
    headers: Record<string, string>,
    bodyText: string | null,
  ): Promise<Response> {
    const u = new URL(urlWithQuery, 'http://ongi.local');
    const query: Record<string, string> = {};
    u.searchParams.forEach((v, k) => {
      query[k] = v;
    });
    let body: unknown = {};
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch {
        body = {};
      }
    }
    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) lowerHeaders[k.toLowerCase()] = v;

    let matched: RouteDef | null = null;
    const params: Record<string, string> = {};
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.regex.exec(u.pathname);
      if (m) {
        matched = r;
        r.keys.forEach((key, i) => {
          try {
            params[key] = decodeURIComponent(m[i + 1]);
          } catch {
            params[key] = m[i + 1];
          }
        });
        break;
      }
    }

    const req: AnyRequest = {
      method,
      path: u.pathname,
      originalUrl: urlWithQuery,
      params,
      query,
      body,
      headers: lowerHeaders,
      auth: undefined,
    };
    const res = new ShimResponse();

    const runFrom = (idx: number): void => {
      if (res.ended) return;
      if (idx < this.middlewares.length) {
        const mw = this.middlewares[idx];
        const next: NextFunction = (err?: unknown) => {
          if (err) this.fail(res, err);
          else runFrom(idx + 1);
        };
        try {
          const out = mw(req, res, next);
          if (out && typeof (out as Promise<unknown>).then === 'function') {
            (out as Promise<unknown>).catch((e) => this.fail(res, e));
          }
        } catch (e) {
          this.fail(res, e);
        }
        return;
      }
      if (!matched) {
        res.status(404).json({ error: '요청한 경로를 찾을 수 없습니다.' });
        return;
      }
      const routeNext: NextFunction = (err?: unknown) => {
        if (err) this.fail(res, err);
      };
      try {
        const out = matched.handler(req, res, routeNext);
        if (out && typeof (out as Promise<unknown>).then === 'function') {
          (out as Promise<unknown>).catch((e) => this.fail(res, e));
        }
      } catch (e) {
        this.fail(res, e);
      }
    };
    runFrom(0);

    const response = await res.responsePromise;
    /* 응답이 나간 직후(스트리밍 시작 포함)와 완전히 끝났을 때 DB 스냅샷을 영구 저장한다 */
    if (afterRequestHook) afterRequestHook();
    void res.finishedPromise.then(() => {
      if (afterRequestHook) afterRequestHook();
    });
    return response;
  }
}

/** express 의 Router() 처럼 new 없이 호출하는 팩토리 */
export function Router() {
  return new RouterImpl();
}

export default { Router };
