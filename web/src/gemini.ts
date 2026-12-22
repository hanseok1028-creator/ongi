/**
 * 14단계: 기기 저장 Gemini 무료 AI 연결 (단독 빌드)
 * ─────────────────────────────────────────────────────────────
 * · 무료 Google AI Studio Gemini API 키는 이 기기의 localStorage('ongi_gemini_api_key')에만 저장한다.
 * · 키는 로그·백업 JSON·IndexedDB DB·GitHub 어디에도 기록하지 않는다.
 * · 단독 서버 번들(server/src/ai/provider.ts)도 같은 localStorage 키를 읽어 브라우저에서
 *   https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent 를 직접 호출한다.
 */

export const GEMINI_KEY_STORAGE = 'ongi_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'ongi_gemini_model';
/* 2026-12 실측: 신규 Google AI Studio 키(AQ. 포맷)는 gemini-2.5-flash 가 404(신규 사용자 제공 중단)이고
 * gemini-3.5-flash-lite 가 HTTP 200 으로 동작한다 → 기본 모델을 gemini-3.5-flash-lite 로 둔다. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';

export const GEMINI_MODELS: { id: string; label: string; note: string }[] = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite', note: '기본 추천 · 신규 무료 키 지원' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash', note: '기존 키용 · 신규 키는 404일 수 있음' },
  { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash', note: '안정적인 보조 모델' },
  { id: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite', note: '가벼운 보조 모델' },
];

export interface GeminiSettings {
  apiKey: string;
  model: string;
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function normalizeModel(model: string | null | undefined): string {
  const m = (model ?? '').trim();
  return GEMINI_MODELS.some((x) => x.id === m) ? m : DEFAULT_GEMINI_MODEL;
}

export function readGeminiSettings(): GeminiSettings {
  const ls = storage();
  const apiKey = (ls?.getItem(GEMINI_KEY_STORAGE) ?? '').trim();
  const model = normalizeModel(ls?.getItem(GEMINI_MODEL_STORAGE));
  return { apiKey, model };
}

export function saveGeminiSettings(apiKey: string, model: string): GeminiSettings {
  const ls = storage();
  const key = apiKey.trim();
  const m = normalizeModel(model);
  try {
    ls?.setItem(GEMINI_KEY_STORAGE, key);
    ls?.setItem(GEMINI_MODEL_STORAGE, m);
  } catch {
    /* localStorage 접근 불가 시 저장하지 않음 */
  }
  return { apiKey: key, model: m };
}

export function clearGeminiSettings(): void {
  const ls = storage();
  try {
    ls?.removeItem(GEMINI_KEY_STORAGE);
    ls?.removeItem(GEMINI_MODEL_STORAGE);
  } catch {
    /* ignore */
  }
}

/* 저장/삭제/모델 변경을 화면 안의 모든 Gemini 카드·배지에 즉시 알린다 */
export const GEMINI_EVENT = 'ongi-gemini-changed';

export function notifyGeminiChanged(connected: boolean): void {
  try {
    window.dispatchEvent(new CustomEvent(GEMINI_EVENT, { detail: { connected } }));
  } catch {
    /* ignore */
  }
}

export function subscribeGeminiChanged(cb: (connected: boolean) => void): () => void {
  const handler = (e: Event) => cb(!!(e as CustomEvent<{ connected?: boolean }>).detail?.connected);
  window.addEventListener(GEMINI_EVENT, handler);
  return () => window.removeEventListener(GEMINI_EVENT, handler);
}

/** 화면에 저장된 키 존재 여부만 살짝 보여 줄 마스킹 (전체 키는 절대 다시 표시하지 않는다) */
export function maskGeminiKey(key: string): string {
  const k = key.trim();
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 4)}••••••${k.slice(-4)}`;
}

function friendlyHttpError(status: number): string {
  if (status === 400 || status === 401 || status === 403) {
    return `API 키가 올바르지 않거나 권한이 없어요 (HTTP ${status}). Google AI Studio에서 키를 다시 확인해 주세요.`;
  }
  if (status === 404) {
    return '선택한 Gemini 모델을 찾을 수 없어요 (404). gemini-3.5-flash-lite 같은 다른 모델을 선택해 주세요.';
  }
  if (status === 429) {
    return '무료 한도를 초과했어요 (429). 잠시 후 다시 시도해 주세요.';
  }
  if (status >= 500) {
    return `Gemini 서버가 잠시 불안정해요 (HTTP ${status}). 잠시 후 다시 시도해 주세요.`;
  }
  return `Gemini 연결에 실패했어요 (HTTP ${status}).`;
}

export type GeminiTestResult = { ok: true } | { ok: false; status?: number; message: string };

/** 입력한 키로 실제 Gemini REST API 를 한 번 호출해 연결을 확인한다. 키는 x-goog-api-key 헤더로만 보낸다. */
export async function testGeminiConnection(apiKey: string, model: string): Promise<GeminiTestResult> {
  const key = apiKey.trim();
  if (!key) return { ok: false, message: 'API 키를 입력해 주세요.' };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: '연결 확인: 한국어로 "연결됨"이라고만 답해.' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 16 },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      await res.text().catch(() => '');
      return { ok: false, status: res.status, message: friendlyHttpError(res.status) };
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
    if (!text) {
      return { ok: false, message: 'Gemini가 빈 응답을 보냈어요. 모델이나 키를 확인해 주세요.' };
    }
    return { ok: true };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      return { ok: false, message: '연결 테스트 시간이 초과됐어요 (15초). 인터넷 연결을 확인하고 다시 시도해 주세요.' };
    }
    return { ok: false, message: '네트워크에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' };
  } finally {
    window.clearTimeout(timer);
  }
}
