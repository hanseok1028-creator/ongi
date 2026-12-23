import {
  EMOTIONS,
  EMOTION_VOICE_PROFILES,
  WORLD_PRESETS,
  resolveEmotionVoice,
  type AIMeta,
  type AIEngineKind,
  type CharacterDraft,
  type EmotionKey,
  type MessageChoice,
  type VoiceMeta,
} from '@ai-roleplay/shared';
import { aiConfig, IS_STANDALONE } from '../config.js';
import { dominantEmotion } from './emotion.js';
import { LocalMemoryEngineProvider } from './local-engine.js';
import {
  buildChatTurns,
  buildDraftPrompt,
  buildProactivePrompt,
  buildSummaryPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  extractJsonObject,
  type ChatTurn,
} from './prompt.js';
import type {
  LLMProvider,
  ProactiveContext,
  ProactiveResult,
  ReplyContext,
  ReplyResult,
  SummaryContext,
  SummaryResult,
} from './types.js';

export type {
  LLMProvider,
  ProactiveContext,
  ProactiveResult,
  ReplyContext,
  ReplyResult,
  SummaryContext,
  SummaryResult,
} from './types.js';

const localProvider = new LocalMemoryEngineProvider();

const EXT_LABELS: Record<Exclude<AIEngineKind, 'local'>, string> = {
  openai: 'OpenAI API',
  anthropic: 'Anthropic Claude API',
  gemini: 'Google Gemini API',
};

/* ────────────────────────────────────────────────────────────
 * 14단계: 기기 저장 Gemini 무료 키 (단독 빌드 전용)
 * · 키는 브라우저 localStorage('ongi_gemini_api_key')에만 저장된다.
 * · DB·백업 JSON·로그·서버 환경변수 어디에도 기록되지 않는다.
 * ──────────────────────────────────────────────────────────── */
export const GEMINI_KEY_STORAGE = 'ongi_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'ongi_gemini_model';
/* 2026-12 실측: 신규 Google AI Studio 키(AQ. 포맷)는 gemini-2.5-flash → 404(신규 사용자 제공 중단),
 * gemini-3.5-flash-lite → 200 정상 응답 → 기본 모델을 gemini-3.5-flash-lite 로 둔다. */
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'] as const;
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

type SimpleStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function browserStorage(): SimpleStorage | null {
  try {
    const g = globalThis as unknown as { localStorage?: SimpleStorage };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 단독(브라우저) 빌드에서 이 기기의 localStorage 에 저장된 Gemini 키/모델을 읽는다. 서버 모드에서는 항상 null. */
export function getDeviceGeminiConfig(): { apiKey: string; model: string } | null {
  if (!IS_STANDALONE) return null;
  const ls = browserStorage();
  if (!ls) return null;
  const apiKey = (ls.getItem(GEMINI_KEY_STORAGE) ?? '').trim();
  if (!apiKey) return null;
  const stored = (ls.getItem(GEMINI_MODEL_STORAGE) ?? '').trim();
  const model = (GEMINI_MODELS as readonly string[]).includes(stored) ? stored : DEFAULT_GEMINI_MODEL;
  return { apiKey, model };
}

/** 기기 Gemini 호출 실패 사유를 사용자에게 보여 줄 짧은 한국어 안내로 바꾼다. */
export function describeGeminiFallback(err: unknown): string {
  const e = (err ?? {}) as { status?: number; name?: string; message?: string };
  const status = typeof e.status === 'number' ? e.status : undefined;
  const msg = String(e.message ?? '');
  if (status === 401 || status === 403) {
    return `Gemini API 키가 올바르지 않아요 (${status}) — 온기 단독 엔진으로 대화를 이어가요.`;
  }
  if (status === 400) {
    return /api key|api_key|API_KEY/i.test(msg)
      ? 'Gemini API 키가 올바르지 않아요 (400) — 온기 단독 엔진으로 대화를 이어가요.'
      : 'Gemini 요청을 처리하지 못했어요 (400) — 온기 단독 엔진으로 대화를 이어가요.';
  }
  if (status === 404) {
    return 'Gemini 모델을 찾을 수 없어요 (404) — 설정에서 다른 모델을 골라 주세요. 지금은 온기 단독 엔진으로 이어가요.';
  }
  if (status === 429) {
    return 'Gemini 무료 한도에 걸렸어요 (429) — 잠시 후 다시 시도하고, 지금은 온기 단독 엔진으로 이어가요.';
  }
  if (status && status >= 500) {
    return `Gemini 서버가 잠시 불안정해요 (${status}) — 온기 단독 엔진으로 대화를 이어가요.`;
  }
  if (e.name === 'TimeoutError' || e.name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
    return 'Gemini 응답이 늦어지고 있어요 — 온기 단독 엔진으로 대화를 이어가요.';
  }
  if (/failed to fetch|network|offline|load failed/i.test(msg)) {
    return '인터넷에 연결할 수 없어요 — 온기 단독 엔진으로 대화를 이어가요.';
  }
  return 'Gemini 호출에 실패했어요 — 온기 단독 엔진으로 대화를 이어가요.';
}

function timeoutSignal(ms = 25_000): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal) {
    return AbortSignal.timeout(ms);
  }
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

/**
 * 외부 LLM 어댑터 (OpenAI / Anthropic / Gemini).
 * - 서버 환경변수 AI_API_KEY 가 있을 때만 활성화된다. 키는 서버 프로세스 밖으로 나가지 않는다.
 * - 응답이 실패하거나 JSON 파싱에 실패하면 상위 레이어(chatService)가 로컬 엔진으로 자동 폴백한다.
 * - 기억 추출·감정 렉시콘·세계 시계는 외부 모드에서도 로컬 규칙이 안전망으로 함께 동작한다.
 */
class ExternalLLMProvider implements LLMProvider {
  readonly kind: Exclude<AIEngineKind, 'local'>;
  readonly label: string;
  readonly model: string;
  readonly external = true;
  readonly notice: string;
  private readonly apiKey: string;
  /** 단독 빌드에서 사용자가 이 기기에 입력한 Gemini 키인지 여부 */
  readonly deviceKey: boolean;

  constructor(kind: Exclude<AIEngineKind, 'local'>, apiKey: string, model: string, deviceKey = false) {
    this.kind = kind;
    this.label = kind === 'gemini' && deviceKey ? 'Gemini 연결됨' : EXT_LABELS[kind];
    this.model = model;
    this.apiKey = apiKey;
    this.deviceKey = deviceKey;
    this.notice = deviceKey
      ? `Gemini 연결됨 · ${model} (이 기기에 저장된 무료 키로 직접 호출 · 실패 시 온기 단독 엔진으로 자동 폴백)`
      : `${EXT_LABELS[kind]} 연결됨 · ${model} (실패 시 로컬 메모리 엔진으로 자동 폴백)`;
  }

  private async callRaw(
    system: string,
    input: string | ChatTurn[],
  ): Promise<{ text: string; usage?: { promptTokens?: number; completionTokens?: number } }> {
    const initial: ChatTurn[] = typeof input === 'string' ? [{ role: 'user', text: input }] : input;
    const turns: ChatTurn[] = initial.filter((t) => t.text.trim().length > 0);
    if (turns.length === 0) turns.push({ role: 'user', text: '' });
    if (this.kind === 'openai') {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.9,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            ...turns.map((t) => ({ role: t.role === 'model' ? 'assistant' : 'user', content: t.text })),
          ],
        }),
        signal: timeoutSignal(),
      });
      if (!res.ok) {
        await res.text().catch(() => '');
        throw Object.assign(new Error(`openai http ${res.status}`), { status: res.status });
      }
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        text: data.choices?.[0]?.message?.content ?? '',
        usage: data.usage
          ? { promptTokens: data.usage.prompt_tokens, completionTokens: data.usage.completion_tokens }
          : undefined,
      };
    }
    if (this.kind === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 900,
          system,
          messages: turns.map((t) => ({ role: t.role === 'model' ? 'assistant' : 'user', content: t.text })),
        }),
        signal: timeoutSignal(),
      });
      if (!res.ok) {
        await res.text().catch(() => '');
        throw Object.assign(new Error(`anthropic http ${res.status}`), { status: res.status });
      }
      const data = (await res.json()) as {
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      return {
        text: (data.content ?? []).map((b) => b.text ?? '').join(''),
        usage: data.usage
          ? { promptTokens: data.usage.input_tokens, completionTokens: data.usage.output_tokens }
          : undefined,
      };
    }
    // gemini — 키는 URL(?key=)이 아니라 x-goog-api-key 헤더로만 보낸다 (주소창·로그·프록시 기록에 남지 않도록)
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    /* 0.95는 가벼운 flash-lite 모델에서 질문을 흘리고 딴소리로 새기 쉬워 0.8/0.9로 낮춘다.
     * maxOutputTokens 1200은 4문장 + JSON 메타데이터(기억 2개)까지 잘리지 않을 만큼 충분하다. */
    const generationConfig: Record<string, unknown> = {
      temperature: 0.8,
      topP: 0.9,
      maxOutputTokens: 1200,
      responseMimeType: 'application/json',
    };
    /* 2.5-flash 계열은 생각(thinking) 토큰을 끄고 바로 사람처럼 답하게 한다 (응답 속도·짧은 대화 품질) */
    if (this.model.startsWith('gemini-2.5-flash')) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        /* 최근 대화를 실제 user/model 멀티턴 contents로 전달하고, 마지막 user 턴은 방금 보낸 메시지다. */
        contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        generationConfig,
      }),
      signal: timeoutSignal(20_000),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const errBody = (await res.json()) as { error?: { message?: string } };
        detail = errBody.error?.message ?? '';
      } catch {
        /* ignore */
      }
      throw Object.assign(new Error(`gemini http ${res.status}${detail ? `: ${detail}` : ''}`), { status: res.status });
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    return {
      text: (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
      usage: data.usageMetadata
        ? { promptTokens: data.usageMetadata.promptTokenCount, completionTokens: data.usageMetadata.candidatesTokenCount }
        : undefined,
    };
  }

  async generateReply(ctx: ReplyContext): Promise<ReplyResult> {
    const turns = buildChatTurns(ctx);
    /* 다른 제공자 호환용 buildUserPrompt는 현재 메시지가 비어 있을 때만 최후 대체로 쓴다. */
    const { text: raw, usage } = await this.callRaw(
      buildSystemPrompt(ctx),
      turns.length > 0 ? turns : buildUserPrompt(ctx),
    );
    const trimmedRaw = String(raw ?? '').trim();
    if (!trimmedRaw) throw new Error('LLM 응답이 비어 있습니다');
    let json = extractJsonObject(trimmedRaw);
    /* Gemini가 JSON 대신 일반 텍스트로 답해도 깨지지 않고 그대로 자연스럽게 표시한다 */
    let plainFallback = false;
    if (!json || typeof json.content !== 'string' || !json.content.trim()) {
      const cleaned = trimmedRaw.replace(/```(?:json)?/gi, '```').replace(/```/g, '').trim();
      if (cleaned) {
        plainFallback = true;
        const actionMatch = cleaned.match(/^\*([^*\n]+)\*\s*([\s\S]*)$/);
        json = {
          content: actionMatch ? actionMatch[2].trim() || actionMatch[0] : cleaned,
          actionText: actionMatch ? `*${actionMatch[1].trim()}*` : '',
          thought: '',
        };
        if (!String(json.content ?? '').trim()) throw new Error('LLM 응답 텍스트가 비어 있습니다');
      } else {
        throw new Error('LLM 응답 JSON 파싱 실패');
      }
    }
    const content = String(json.content).trim();
    const rawAction = typeof json.actionText === 'string' ? json.actionText.trim() : typeof json.action === 'string' ? json.action.trim() : '';
    /* 자유 대화에서는 행동 묘사를 안 붙이는 것이 자연스럽다 — 모델이 준 경우에만 그대로 사용 */
    const actionText = rawAction;
    /* 5단계: (속마음) 필드 — JSON thought 우선 */
    let thought = typeof json.thought === 'string' ? json.thought.trim() : '';
    if (thought && !/^[\(（].*[\)）]$/.test(thought)) thought = `(${thought})`;
    const rawChoices = Array.isArray(json.choices) ? (json.choices as Record<string, unknown>[]) : [];
    const choices: MessageChoice[] = rawChoices.slice(0, 4).map((c, i) => ({
      id: `c${i + 1}`,
      label: String(c.label ?? `선택 ${i + 1}`),
      text: String(c.text ?? ''),
      tone: String(c.tone ?? 'honest'),
      emoji: ['🌱', '😏', '💗', '💬'][i % 4],
    }));
    /* Gemini가 보내 준 감정 변화량(emotionDelta)을 실제 감정 수치에 반영한다 */
    const emotionDelta: Partial<Record<EmotionKey, number>> = {};
    if (json.emotionDelta && typeof json.emotionDelta === 'object') {
      for (const [k, v] of Object.entries(json.emotionDelta as Record<string, unknown>)) {
        if ((EMOTIONS as readonly string[]).includes(k) && typeof v === 'number' && Number.isFinite(v)) {
          const clamped = Math.max(-20, Math.min(20, v));
          if (clamped !== 0) emotionDelta[k as EmotionKey] = clamped;
        }
      }
    }
    const dom = dominantEmotion(ctx.emotions);
    const resolvedVoice = resolveEmotionVoice(ctx.character.voiceSettings, dom.key);
    const voiceProfile = EMOTION_VOICE_PROFILES[dom.key] ?? EMOTION_VOICE_PROFILES.joy;
    const voiceMeta: VoiceMeta = {
      tone: String(json.voiceTone ?? dom.key),
      emotion: dom.key,
      speed: resolvedVoice.rate,
      pitch: resolvedVoice.pitch,
      durationSec: Math.max(1, Math.round(content.replace(/\s/g, '').length / 5.5)),
      speakText: content,
      emotionLabel: voiceProfile.label,
      emotionVoiceApplied: resolvedVoice.applied,
      profileLabel: resolvedVoice.profileLabel,
    };
    const extraMemories = Array.isArray(json.newMemories)
      ? (json.newMemories as Record<string, unknown>[]).map((m) => ({
          type: String(m.type ?? 'short_term'),
          content: String(m.content ?? ''),
          importance: typeof m.importance === 'number' ? m.importance : undefined,
          keywords: Array.isArray(m.keywords) ? m.keywords.map(String) : undefined,
        }))
      : [];
    // 외부 LLM이 고른 기억 id는 알 수 없으므로 상위 1개(점수 최상위)를 사용한 것으로 기록
    const usedMemoryIds = ctx.memories.length > 0 ? [ctx.memories[0].id] : [];
    if (plainFallback) {
      /* 일반 텍스트 폴백에서는 선택지를 억지로 주지 않는다 (실제 사람이 톡하듯) */
      return {
        content,
        actionText,
        thought,
        choices: [],
        voiceMeta,
        usedMemoryIds,
        engine: this.kind,
        emotionDelta,
        extraMemories,
        usage,
      };
    }
    return {
      content,
      actionText,
      thought,
      choices: choices.length > 0 ? choices : localProvider.generateReplySync(ctx).choices,
      voiceMeta,
      usedMemoryIds,
      engine: this.kind,
      emotionDelta,
      extraMemories,
      usage,
    };
  }

  async summarizeConversation(ctx: SummaryContext): Promise<SummaryResult> {
    try {
      const { text: raw } = await this.callRaw(buildSummaryPrompt(ctx), '대화 요약 JSON만 출력하세요.');
      const json = extractJsonObject(raw);
      if (json && typeof json.content === 'string' && json.content.trim()) {
        const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 4) : []);
        return {
          content: json.content.trim(),
          highlights: {
            events: arr(json.events),
            promises: arr(json.promises),
            relationChanges: arr(json.relationChanges),
            keyFacts: arr(json.keyFacts),
          },
          engine: this.kind,
        };
      }
    } catch {
      /* 폴백 */
    }
    return localProvider.summarizeConversation(ctx);
  }

  async generateProactive(ctx: ProactiveContext): Promise<ProactiveResult> {
    try {
      const { text: raw } = await this.callRaw(buildProactivePrompt(ctx), '지금 선제 메시지를 보내세요.');
      const json = extractJsonObject(raw);
      if (json && typeof json.content === 'string' && json.content.trim()) {
        return {
          content: json.content.trim(),
          actionText: typeof json.actionText === 'string' ? json.actionText.trim() : '',
          engine: this.kind,
        };
      }
    } catch {
      /* 폴백 */
    }
    return localProvider.generateProactive(ctx);
  }

  async draftCharacter(description: string, worldSlug?: string): Promise<CharacterDraft> {
    const preset = WORLD_PRESETS.find((w) => w.slug === worldSlug) ?? WORLD_PRESETS[WORLD_PRESETS.length - 1];
    try {
      const { text: raw } = await this.callRaw(buildDraftPrompt(description, preset.name), '캐릭터 초안 JSON만 출력하세요.');
      const json = extractJsonObject(raw);
      if (json && typeof json.name === 'string') {
        return {
          name: json.name,
          age: String(json.age ?? ''),
          gender: String(json.gender ?? ''),
          appearance: String(json.appearance ?? ''),
          personality: String(json.personality ?? ''),
          speechStyle: String(json.speechStyle ?? ''),
          voice: String(json.voice ?? ''),
          occupation: String(json.occupation ?? ''),
          family: String(json.family ?? ''),
          background: String(json.background ?? ''),
          hobbies: String(json.hobbies ?? ''),
          likesDislikes: String(json.likesDislikes ?? ''),
          worldSetting: String(json.worldSetting ?? preset.name),
          playerRelation: String(json.playerRelation ?? ''),
          tagline: String(json.tagline ?? ''),
          tags: Array.isArray(json.tags) ? json.tags.map(String) : [],
          greeting: String(json.greeting ?? ''),
          color: preset.accent,
          worldSlug: preset.slug,
          reasoning: `${this.label}(${this.model}) 생성 초안`,
        };
      }
    } catch {
      /* 폴백 */
    }
    const local = await localProvider.draftCharacter(description, worldSlug);
    return { ...local, reasoning: `${local.reasoning} · 외부 LLM 호출 실패로 로컬 초안 사용` };
  }
}

export function getProvider(): LLMProvider {
  /* 14단계: 단독 빌드 — 사용자가 이 기기에 Gemini 무료 키를 저장했으면 브라우저에서 직접 Gemini API 호출 */
  if (IS_STANDALONE) {
    const device = getDeviceGeminiConfig();
    if (device) return new ExternalLLMProvider('gemini', device.apiKey, device.model, true);
    return localProvider;
  }
  const { apiKey, provider, model } = aiConfig();
  if (!apiKey) return localProvider;
  if (provider === 'openai' || provider === 'anthropic' || provider === 'gemini') {
    return new ExternalLLMProvider(provider, apiKey, model);
  }
  return localProvider;
}

export function getLocalProvider(): LocalMemoryEngineProvider {
  return localProvider;
}

export function getAIMeta(): AIMeta {
  if (IS_STANDALONE) {
    const device = getDeviceGeminiConfig();
    if (device) {
      return {
        engine: 'gemini',
        engineLabel: 'Gemini 연결됨',
        externalConnected: true,
        model: device.model,
        notice: `Gemini 연결됨 · ${device.model} — 이 기기에 저장한 무료 Google AI Studio 키로 브라우저에서 직접 Gemini API를 호출합니다. 실패(키 오류·429·오프라인·시간초과) 시 온기 단독 엔진으로 자동 폴백합니다.`,
        limits: [
          'Gemini API 키는 이 기기의 localStorage(ongi_gemini_api_key)에만 저장되며 로그·백업 JSON·GitHub·서버로 전송되지 않습니다.',
          '한 턴의 프롬프트에 캐릭터 14필드·최근 대화 16턴·검색된 기억(비밀 게이트 통과분만)·감정/관계/시간대·모드 설정이 포함되어 Gemini에 전달됩니다.',
          '키가 없거나 네트워크 오프라인, 401/403/429, 시간초과이면 짧은 안내와 함께 온기 단독 엔진으로 자동 폴백합니다.',
          '대화·기억·감정·관계·사용량 기록은 이 기기의 IndexedDB(SQLite WASM)에만 저장됩니다.',
        ],
        serverTime: new Date().toISOString(),
      };
    }
    return {
      engine: 'local',
      engineLabel: '온기 단독 엔진',
      externalConnected: false,
      model: '기기 내 저장 (IndexedDB)',
      notice: '온기 단독 엔진 · 기기 내 저장 — 서버 없이 기기 안에서 규칙 기반 로컬 메모리 엔진으로 동작하며, 모든 데이터는 이 기기에만 저장됩니다.',
      limits: [
        '단독 모드: 외부 AI API 없이 규칙 기반 로컬 메모리 엔진이 응답·기억 추출·감정 변화·초안 생성·대화 요약을 기기 안에서 즉시 처리합니다.',
        '모든 대화·기억·감정·관계·스토리·계정 데이터는 이 기기의 IndexedDB(SQLite WASM)에만 저장되며 밖으로 전송되지 않습니다.',
        '스트리밍은 로컬 SSE 타이핑 효과로 제공되고, 음성 재생은 기기 음성 합성을 사용합니다.',
        '이미지 업로드는 용량 제한과 형식 검증 후 기기 안에 DataURL 로 저장됩니다.',
      ],
      serverTime: new Date().toISOString(),
    };
  }
  const provider = getProvider();
  return {
    engine: provider.kind,
    engineLabel: provider.label,
    externalConnected: provider.external,
    model: provider.model,
    notice: provider.notice,
    limits: [
      '외부 AI 미연결 시 응답·기억 추출·감정 변화·초안 생성·대화 요약은 규칙 기반 로컬 메모리 엔진이 즉시 처리합니다.',
      '하이브리드 기억 검색의 BM25 와 로컬 해시/n-gram 임베딩은 외부 API 없이 결정적으로 동작하며, 외부 임베딩 API 교체 지점은 server/src/ai/retrieval.ts 의 embedText() 입니다.',
      '스트리밍은 SSE 청크 엔드포인트로 제공되며 로컬 엔진은 타이핑 효과로 청크를 전송합니다. 외부 LLM 토큰 단위 스트리밍 어댑터는 generateReplyStream 확장 지점으로 남아 있습니다.',
      '음성 재생은 외부 TTS API 대신 기기(브라우저) 음성 합성을 사용하며, 음성 메타데이터만 저장합니다.',
      '이미지 생성은 외부 이미지 API 미연결 상태로, 캐릭터 이미지는 지정 URL 또는 기본 아바타로 표시됩니다.',
    ],
    serverTime: new Date().toISOString(),
  };
}
