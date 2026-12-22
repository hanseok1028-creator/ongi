/**
 * 10단계: AI 엔진 상태 · 턴별 토큰/비용 사용량 로그 서비스
 * · 모든 조회는 요청한 user_id 범위로만 한정된다 (다른 계정 사용량 비노출).
 * · 서버 .env 키는 "설정 여부(boolean)"만 반환하며 실제 키 값은 어떤 응답에도 포함하지 않는다.
 */
import {
  type AIEngineKind,
  type EngineProviderStatus,
  type EngineSimulationResponse,
  type EngineStatusResponse,
  type UsageDailyPoint,
  type UsageKind,
  type UsageLog,
  type UsageResponse,
  type UsageTotals,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { KRW_PER_USD, rowToUsageLog } from '../mappers.js';
import { aiConfig, envKeyStatus, providerKeyConfigured, IS_STANDALONE, type ExternalProviderId } from '../config.js';
import { getAIMeta, getDeviceGeminiConfig, getProvider } from '../ai/provider.js';
import { nowIso, uid } from '../util.js';

export const ENGINE_LABELS: Record<AIEngineKind, string> = {
  local: '로컬 메모리 엔진',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
};

/** 추정 단가 (USD / 1M tokens) — 실제 청구액이 아닌 대시보드용 추정치 */
interface ModelRate {
  input: number;
  output: number;
}

const MODEL_RATES: Record<string, ModelRate> = {
  // OpenAI (공개 가격표 기준 추정)
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1': { input: 2.0, output: 8.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  // Anthropic
  'claude-sonnet-4-5': { input: 3.0, output: 15.0 },
  'claude-haiku-4': { input: 0.8, output: 4.0 },
  // Gemini
  'gemini-3.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
};

const FALLBACK_RATE_BY_ENGINE: Record<Exclude<AIEngineKind, 'local'>, ModelRate> = {
  openai: { input: 0.4, output: 1.6 },
  anthropic: { input: 3.0, output: 15.0 },
  gemini: { input: 0.3, output: 2.5 },
};

export function rateFor(engine: AIEngineKind, model: string | null): ModelRate {
  if (engine === 'local') return { input: 0, output: 0 };
  if (model && MODEL_RATES[model]) return MODEL_RATES[model];
  return FALLBACK_RATE_BY_ENGINE[engine] ?? { input: 0, output: 0 };
}

export function estimateCostUsd(engine: AIEngineKind, model: string | null, promptTokens: number, completionTokens: number): number {
  const rate = rateFor(engine, model);
  const usd = (promptTokens / 1_000_000) * rate.input + (completionTokens / 1_000_000) * rate.output;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/** 한국어 기준 어림 토큰 수 (외부 API 가 실제 usage 를 주지 않을 때의 추정) */
export function estimateTokens(text: string): number {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 1.6));
}

export interface LogUsageInput {
  userId: string;
  conversationId?: string | null;
  characterId?: string | null;
  groupId?: string | null;
  kind: UsageKind;
  engine: AIEngineKind;
  model?: string | null;
  promptText?: string;
  completionText?: string;
  usage?: { promptTokens?: number; completionTokens?: number } | null;
  latencyMs?: number;
  createdAt?: string;
}

export function logUsage(input: LogUsageInput): UsageLog {
  const promptTokens =
    typeof input.usage?.promptTokens === 'number' && input.usage.promptTokens >= 0
      ? Math.round(input.usage.promptTokens)
      : estimateTokens(input.promptText ?? '');
  const completionTokens =
    typeof input.usage?.completionTokens === 'number' && input.usage.completionTokens >= 0
      ? Math.round(input.usage.completionTokens)
      : estimateTokens(input.completionText ?? '');
  const totalTokens = promptTokens + completionTokens;
  const cost = estimateCostUsd(input.engine, input.model ?? null, promptTokens, completionTokens);
  const id = uid('usage');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO usage_logs(
      id, user_id, conversation_id, character_id, group_id, kind, engine, model,
      prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, latency_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.conversationId ?? null,
    input.characterId ?? null,
    input.groupId ?? null,
    input.kind,
    input.engine,
    input.model ?? null,
    promptTokens,
    completionTokens,
    totalTokens,
    cost,
    Math.max(0, Math.round(input.latencyMs ?? 0)),
    ts,
  );
  return rowToUsageLog(db.prepare('SELECT * FROM usage_logs WHERE id = ?').get(id) as Record<string, unknown>);
}

function kstDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
      new Date(iso),
    );
  } catch {
    return iso.slice(0, 10);
  }
}

function addTotals(acc: UsageTotals, row: Record<string, unknown>): void {
  acc.turns += 1;
  acc.promptTokens += Number(row.prompt_tokens ?? 0);
  acc.completionTokens += Number(row.completion_tokens ?? 0);
  acc.totalTokens += Number(row.total_tokens ?? 0);
  acc.estimatedCostUsd += Number(row.estimated_cost_usd ?? 0);
}

function roundTotals(t: UsageTotals): UsageTotals {
  const usd = Math.round(t.estimatedCostUsd * 1_000_000) / 1_000_000;
  return { ...t, estimatedCostUsd: usd, estimatedCostKrw: Math.round(usd * KRW_PER_USD) };
}

const EMPTY_TOTALS = (): UsageTotals => ({
  turns: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  estimatedCostUsd: 0,
  estimatedCostKrw: 0,
});

/** 본인(user_id) 범위 사용량 요약 — 일/누적 합계 · 엔진별 · 종류별 · 최근 로그 */
export function getUsageSummary(userId: string): UsageResponse {
  const rows = db
    .prepare('SELECT * FROM usage_logs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(userId) as Record<string, unknown>[];

  const totals = EMPTY_TOTALS();
  const today = EMPTY_TOTALS();
  const todayStr = kstDate(nowIso());
  const byEngineMap = new Map<AIEngineKind, { engine: AIEngineKind; label: string; turns: number; totalTokens: number; estimatedCostUsd: number }>();
  const byKindMap = new Map<UsageKind, { kind: UsageKind; turns: number; totalTokens: number }>();
  const dailyMap = new Map<string, UsageDailyPoint>();

  for (const r of rows) {
    addTotals(totals, r);
    const date = kstDate(String(r.created_at));
    if (date === todayStr) addTotals(today, r);
    const engine = String(r.engine ?? 'local') as AIEngineKind;
    const eng = byEngineMap.get(engine) ?? {
      engine,
      label: ENGINE_LABELS[engine] ?? engine,
      turns: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    eng.turns += 1;
    eng.totalTokens += Number(r.total_tokens ?? 0);
    eng.estimatedCostUsd += Number(r.estimated_cost_usd ?? 0);
    byEngineMap.set(engine, eng);
    const kind = String(r.kind ?? 'reply') as UsageKind;
    const k = byKindMap.get(kind) ?? { kind, turns: 0, totalTokens: 0 };
    k.turns += 1;
    k.totalTokens += Number(r.total_tokens ?? 0);
    byKindMap.set(kind, k);
    const day = dailyMap.get(date) ?? { date, turns: 0, totalTokens: 0, estimatedCostUsd: 0 };
    day.turns += 1;
    day.totalTokens += Number(r.total_tokens ?? 0);
    day.estimatedCostUsd += Number(r.estimated_cost_usd ?? 0);
    dailyMap.set(date, day);
  }

  /* 최근 14일 (오늘 포함, 최신이 오른쪽) — 빈 날은 0으로 채운다 */
  const daily: UsageDailyPoint[] = [];
  const now = Date.now();
  for (let i = 13; i >= 0; i -= 1) {
    const iso = new Date(now - i * 86_400_000).toISOString();
    const date = kstDate(iso);
    const p = dailyMap.get(date);
    daily.push({
      date,
      turns: p?.turns ?? 0,
      totalTokens: p?.totalTokens ?? 0,
      estimatedCostUsd: p ? Math.round(p.estimatedCostUsd * 1_000_000) / 1_000_000 : 0,
    });
  }

  const logs: UsageLog[] = rows.slice(0, 60).map(rowToUsageLog);
  return {
    scope: 'self',
    userId,
    totals: roundTotals(totals),
    today: roundTotals(today),
    byEngine: [...byEngineMap.values()].map((e) => ({ ...e, estimatedCostUsd: Math.round(e.estimatedCostUsd * 1_000_000) / 1_000_000 })),
    byKind: [...byKindMap.values()],
    daily,
    logs,
    pricingNotice:
      '추정 비용은 공개 단가 기준 어림치(1M 토큰당 USD, 원화 환율 1,400원 가정)이며 실제 청구액과 다를 수 있습니다. 로컬 메모리 엔진은 항상 0원입니다.',
    krwRate: KRW_PER_USD,
  };
}

/* ── 10단계: 엔진 상태 · 전환 시뮬레이션 ─────────────────── */

const PROVIDER_ORDER: AIEngineKind[] = ['local', 'openai', 'anthropic', 'gemini'];

function preferenceRow(userId: string): { preferredEngine: AIEngineKind; updatedAt: string } | null {
  const row = db.prepare('SELECT * FROM engine_preferences WHERE user_id = ?').get(userId) as
    | { preferred_engine?: string; updated_at?: string }
    | undefined;
  if (!row) return null;
  const p = String(row.preferred_engine ?? 'local');
  const preferredEngine = (PROVIDER_ORDER.includes(p as AIEngineKind) ? p : 'local') as AIEngineKind;
  return { preferredEngine, updatedAt: String(row.updated_at ?? '') };
}

function buildProviders(
  active: AIEngineKind,
  providerSetting: string,
  model: string | null,
  deviceGemini: { apiKey: string; model: string } | null = null,
): EngineProviderStatus[] {
  const keyStatus = envKeyStatus();
  return PROVIDER_ORDER.map((id) => {
    if (id === 'local') {
      return {
        id,
        label: '로컬 메모리 엔진',
        external: false,
        active: active === 'local',
        keyConfigured: true,
        selectedByEnv: true,
        keyEnv: '(키 불필요)',
        model: null,
        note: active === 'local' ? '현재 활성 · 규칙 기반 엔진으로 즉시 동작 · 항상 무료' : '외부 API 미연결/오류 시 자동 폴백',
        estimatedCostPerTurnUsd: 0,
      };
    }
    const keyConfigured = providerKeyConfigured(id as ExternalProviderId);
    const selectedByEnv = providerSetting === id;
    const isActive = active === id;
    const providerModel = selectedByEnv ? model : defaultModelFor(id);
    if (IS_STANDALONE) {
      const isGemini = id === 'gemini';
      const deviceConfigured = !!(isGemini && deviceGemini);
      const deviceModel = deviceConfigured && deviceGemini ? deviceGemini.model : isGemini ? 'gemini-3.5-flash-lite' : providerModel;
      return {
        id,
        label: isGemini && deviceConfigured ? 'Gemini 연결됨' : ENGINE_LABELS[id],
        external: true,
        active: active === id,
        keyConfigured: deviceConfigured,
        selectedByEnv: deviceConfigured,
        keyEnv: isGemini ? '기기 localStorage (ongi_gemini_api_key)' : '단독 모드에서는 사용하지 않음',
        model: deviceModel,
        note: deviceConfigured
          ? '현재 활성 · 이 기기에 저장한 무료 Gemini 키로 브라우저에서 직접 호출 (실패 시 온기 단독 엔진 자동 폴백)'
          : isGemini
            ? '무료 Gemini 키를 입력하면 이 기기에서 바로 진짜 AI 대화로 바뀝니다 (키는 localStorage에만 저장)'
            : '단독 모드에서는 Gemini 무료 키만 지원합니다 · 온기 단독 엔진이 기기 안에서 처리합니다',
        estimatedCostPerTurnUsd: estimateCostUsd(id, deviceModel, 1200, 350),
      };
    }
    return {
      id,
      label: ENGINE_LABELS[id],
      external: true,
      active: isActive,
      keyConfigured,
      selectedByEnv,
      keyEnv: 'AI_API_KEY 또는 ' + ({ openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' }[id] ?? ''),
      model: providerModel,
      note: isActive
        ? '현재 활성 · 외부 LLM 연결됨 (실패 시 로컬 자동 폴백)'
        : keyConfigured
          ? selectedByEnv
            ? '키 설정됨 · 활성 대기'
            : '키 설정됨 · .env AI_PROVIDER 를 이 공급자로 바꾸면 활성화'
          : '키 미설정 · .env AI_API_KEY(또는 공급자 전용 키) 없음',
      estimatedCostPerTurnUsd: estimateCostUsd(id, providerModel, 1200, 350),
    };
  });
}

function defaultModelFor(id: AIEngineKind): string | null {
  if (id === 'openai') return 'gpt-4.1-mini';
  if (id === 'anthropic') return 'claude-sonnet-4-5';
  if (id === 'gemini') return 'gemini-2.5-flash';
  return null;
}

const KEY_POLICY =
  '서버 .env 의 API 키는 서버 프로세스만 읽으며, API 응답·프론트엔드에는 실제 키 값을 절대 포함하지 않습니다. 이 화면에는 "설정됨/미설정" boolean 상태만 표시됩니다.';

const STANDALONE_KEY_POLICY =
  "단독 모드: 모든 데이터는 이 기기의 IndexedDB에만 저장됩니다. Gemini API 키는 이 기기의 localStorage(ongi_gemini_api_key)에만 저장되며 서버·로그·백업 JSON·GitHub에는 포함되지 않습니다.";

export function getEngineStatus(userId: string): EngineStatusResponse {
  const meta = getAIMeta();
  if (IS_STANDALONE) {
    const pref = preferenceRow(userId);
    const device = getDeviceGeminiConfig();
    const active: AIEngineKind = device ? 'gemini' : 'local';
    const preferredEngine = pref?.preferredEngine ?? active;
    const applied = preferredEngine === active || preferredEngine === 'local' || (preferredEngine === 'gemini' && !!device);
    return {
      engine: meta,
      activeEngine: active,
      activeEngineLabel: meta.engineLabel,
      apiKeyConfigured: !!device,
      providerSetting: device ? 'device-localStorage' : 'standalone',
      model: device?.model ?? null,
      envKeys: { AI_API_KEY: false, AI_PROVIDER: false, AI_MODEL: false, OPENAI_API_KEY: false, ANTHROPIC_API_KEY: false, GEMINI_API_KEY: false },
      providers: buildProviders(active, device ? 'gemini' : 'standalone', device?.model ?? null, device),
      preference: {
        preferredEngine,
        applied,
        note: device
          ? `Gemini 연결됨 · ${device.model} — 이 기기에 저장한 무료 키로 대화합니다 (실패 시 온기 단독 엔진 자동 폴백).`
          : preferredEngine === 'local'
            ? '온기 단독 엔진 사용 (기기 내 저장 · 무료 · 즉시)'
            : 'Gemini 무료 키를 입력하면 진짜 AI 대화로 바뀝니다. 지금은 온기 단독 엔진으로 동작합니다.',
      },
      simulation: {
        localEngineAvailable: true,
        externalRequiresEnv: false,
        configHint: device
          ? '이 기기에 Gemini 무료 키가 저장되어 있어 대화가 Gemini로 생성됩니다. 키를 지우면 즉시 온기 단독 엔진으로 돌아갑니다.'
          : '위 🔑 Gemini 무료 AI 연결 카드에서 Google AI Studio 무료 키를 입력하면 브라우저에서 Gemini API를 직접 호출합니다. 키가 없어도 온기 단독 엔진으로 항상 동작합니다.',
      },
      keyPolicy: STANDALONE_KEY_POLICY,
      serverTime: nowIso(),
    };
  }
  const { apiKey, provider, model } = aiConfig();
  const active = meta.engine;
  const providerSetting =
    provider === 'openai' || provider === 'anthropic' || provider === 'gemini' ? provider : String(provider);
  const keyConfigured = !!apiKey;
  const providers = buildProviders(active, providerSetting, model);
  const pref = preferenceRow(userId);
  const preferredEngine = pref?.preferredEngine ?? 'local';
  const prefConfigured =
    preferredEngine === 'local'
      ? true
      : preferredEngine === active || (preferredEngine === providerSetting && keyConfigured);
  const preference = {
    preferredEngine,
    applied: prefConfigured,
    note:
      preferredEngine === 'local'
        ? '로컬 메모리 엔진 사용 (무료 · 즉시)'
        : prefConfigured
          ? `${ENGINE_LABELS[preferredEngine]} 사용 중`
          : `${ENGINE_LABELS[preferredEngine]} 키가 서버 .env에 없어 안전하게 로컬 메모리 엔진을 유지합니다.`,
  };

  return {
    engine: meta,
    activeEngine: active,
    activeEngineLabel: meta.engineLabel,
    apiKeyConfigured: keyConfigured,
    providerSetting,
    model: keyConfigured ? model : null,
    envKeys: envKeyStatus(),
    providers,
    preference,
    simulation: {
      localEngineAvailable: true,
      externalRequiresEnv: true,
      configHint:
        '.env 에 AI_PROVIDER=openai|anthropic|gemini 와 AI_API_KEY(또는 OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY)를 설정한 뒤 서버를 재시작하면 해당 외부 LLM으로 전환됩니다.',
    },
    keyPolicy: KEY_POLICY,
    serverTime: nowIso(),
  };
}

export function getPreference(userId: string): { preferredEngine: AIEngineKind; applied: boolean; note: string } {
  const status = getEngineStatus(userId);
  return status.preference;
}

/** 로컬 엔진 ↔ 외부 LLM 전환 "시뮬레이션" — 키가 없으면 안전하게 로컬을 유지한다. */
export function simulateEngine(userId: string, requestedRaw: string): EngineSimulationResponse {
  if (!PROVIDER_ORDER.includes(requestedRaw as AIEngineKind)) {
    throw Object.assign(new Error('engine 은 local | openai | anthropic | gemini 중 하나여야 합니다.'), { status: 400 });
  }
  const requested = requestedRaw as AIEngineKind;
  if (IS_STANDALONE) {
    const device = getDeviceGeminiConfig();
    const active: AIEngineKind = device ? 'gemini' : 'local';
    const meta = getAIMeta();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO engine_preferences(user_id, preferred_engine, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET preferred_engine = excluded.preferred_engine, updated_at = excluded.updated_at`,
    ).run(userId, requested, ts);
    let applied = active === requested;
    let message: string;
    if (requested === 'gemini') {
      if (device) {
        applied = true;
        message = `Gemini(${device.model})가 이 기기에 연결되어 있습니다. 대화는 Gemini로 생성됩니다.`;
      } else {
        message = 'Gemini를 쓰려면 위 🔑 Gemini 무료 AI 연결 카드에서 Google AI Studio 무료 키를 입력해 주세요. 키가 없어 온기 단독 엔진을 유지합니다.';
      }
    } else if (requested === 'local') {
      if (device) {
        applied = false;
        message = '이 기기에 Gemini 키가 저장되어 있어 실제 생성은 Gemini를 따릅니다. 단독 엔진으로 쓰려면 키를 삭제해 주세요.';
      } else {
        applied = true;
        message = '온기 단독 엔진 사용 중 — 규칙 기반으로 즉시 동작하며 비용은 0원입니다.';
      }
    } else {
      message = `단독 모드에서는 Gemini 무료 키만 지원합니다. ${ENGINE_LABELS[requested]} 전환은 서버 모드 .env 설정이 필요해요.`;
    }
    const comparison = PROVIDER_ORDER.map((id) => {
      const isLocal = id === 'local';
      const configured = isLocal ? true : id === 'gemini' ? !!device : false;
      const m = id === 'gemini' && device ? device.model : defaultModelFor(id);
      return {
        engine: id,
        label: ENGINE_LABELS[id],
        model: isLocal ? null : m,
        keyConfigured: configured,
        estimatedCostPerTurnUsd: estimateCostUsd(id, m, 1200, 350),
        speedNote: isLocal ? '즉시 (로컬 계산 · 네트워크 없음 · 실패 없음)' : '네트워크 지연 1~3초 (Gemini 무료 티어)',
        qualityNote: isLocal ? '규칙·템플릿 기반 결정적 응답 (맥락 추론 제한)' : '자연스러운 문장·맥락 추론·감정 표현 고도화 (진짜 AI 대화)',
      };
    });
    return {
      requestedEngine: requested,
      activeEngine: active,
      activeEngineLabel: meta.engineLabel,
      applied,
      fallbackToLocal: active === 'local',
      message,
      comparison,
      preference: { preferredEngine: requested, applied, note: message },
      keyPolicy: STANDALONE_KEY_POLICY,
    };
  }
  const meta = getAIMeta();
  const active = meta.engine;
  const { apiKey, provider, model } = aiConfig();
  const providerSetting = ['openai', 'anthropic', 'gemini'].includes(provider) ? provider : String(provider);
  const keyConfigured = !!apiKey;
  const ts = nowIso();
  db.prepare(
    `INSERT INTO engine_preferences(user_id, preferred_engine, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET preferred_engine = excluded.preferred_engine, updated_at = excluded.updated_at`,
  ).run(userId, requested, ts);

  let applied = false;
  let fallbackToLocal = false;
  let message = '';
  if (requested === 'local') {
    applied = true;
    if (active !== 'local') {
      message =
        '로컬 메모리 엔진을 선택했습니다. 다만 서버 .env에 외부 AI 키가 설정되어 있어 실제 생성은 서버 설정(외부 LLM)을 따릅니다. 외부 호출을 끄려면 서버 .env에서 AI_API_KEY를 제거하고 재시작하세요.';
    } else {
      message = '로컬 메모리 엔진을 사용합니다. 규칙 기반으로 즉시 동작하며 비용은 0원입니다.';
    }
  } else if (active === requested) {
    applied = true;
    message = `${ENGINE_LABELS[requested]}(${model})가 이미 활성화되어 있습니다.`;
  } else if (providerSetting === requested && keyConfigured) {
    applied = true;
    message = `${ENGINE_LABELS[requested]} 키가 설정되어 있습니다. 서버 재시작 후 활성화됩니다.`;
  } else {
    fallbackToLocal = active === 'local';
    message = IS_STANDALONE
      ? '단독 모드에서는 외부 AI API를 사용할 수 없어 온기 단독 엔진(기기 내 저장)을 유지합니다.'
      : `${ENGINE_LABELS[requested]} 전환에는 서버 .env의 ${
          requested === 'openai' ? 'OPENAI_API_KEY 또는 ' : requested === 'anthropic' ? 'ANTHROPIC_API_KEY 또는 ' : 'GEMINI_API_KEY 또는 '
        }AI_API_KEY 와 AI_PROVIDER=${requested} 설정이 필요합니다. 키가 없어 ${fallbackToLocal ? '안전하게 로컬 메모리 엔진을 유지' : '현재 엔진을 유지'}합니다.`;
  }

  const pref = {
    preferredEngine: requested,
    applied: applied || (requested === 'local' && active === 'local'),
    note: applied ? message : fallbackToLocal ? message : message,
  };

  const comparison = PROVIDER_ORDER.map((id) => {
    const isLocal = id === 'local';
    const configured = isLocal ? true : providerKeyConfigured(id as ExternalProviderId);
    const m = id === active ? model : defaultModelFor(id);
    return {
      engine: id,
      label: ENGINE_LABELS[id],
      model: isLocal ? null : m,
      keyConfigured: configured,
      estimatedCostPerTurnUsd: estimateCostUsd(id, m, 1200, 350),
      speedNote: isLocal ? '즉시 (로컬 계산 · 네트워크 없음 · 실패 없음)' : '네트워크 지연 1~5초(모델·부하에 따라 다름)',
      qualityNote: isLocal ? '규칙·템플릿 기반 결정적 응답 (맥락 추론 제한)' : '자연스러운 문장·맥락 추론·감정 표현 고도화',
    };
  });

  return {
    requestedEngine: requested,
    activeEngine: active,
    activeEngineLabel: meta.engineLabel,
    applied,
    fallbackToLocal,
    message,
    comparison,
    preference: pref,
    keyPolicy: IS_STANDALONE ? '단독 모드: 모든 데이터는 이 기기의 IndexedDB에만 저장되며 외부로 전송되지 않습니다.' : KEY_POLICY,
  };
}

/** 라우트에서 엔진 재확인용 (사용하지 않아도 타입 유지) */
export function activeProviderKind(): AIEngineKind {
  return getProvider().kind;
}
