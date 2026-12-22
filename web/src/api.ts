import type {
  AIEngineKind,
  AIMeta,
  AuthMeResponse,
  BlockCharacterResponse,
  BlockedListResponse,
  EngineSimulationResponse,
  EngineStatusResponse,
  ReportCreateResponse,
  ReportsListResponse,
  SafetySettingsPatch,
  SafetySettingsResponse,
  SafetySummaryResponse,
  StoryChooseResponse,
  StoryEndingsResponse,
  StoryStateView,
  UsageResponse,
  AuthResponse,
  AutonomousSimulateResponse,
  BackupRestoreResponse,
  BranchResponse,
  Character,
  CharacterCreateRequest,
  CharacterDetailResponse,
  CharacterDraft,
  CharacterListResponse,
  CharacterSecretsResponse,
  CharacterShareResponse,
  ChatMode,
  Conversation,
  ConversationDetailResponse,
  ConversationListResponse,
  EmotionKey,
  EmotionStateRow,
  FormalityMode,
  GroupConversation,
  GroupCreateRequest,
  GroupDetailResponse,
  GroupSendResponse,
  HealthResponse,
  ImageUploadResponse,
  Memory,
  MemoryConflictAction,
  MemoryConflictListResponse,
  MemoryConflictResolveResponse,
  MemoryExportPayload,
  MemoryListResponse,
  MemorySearchResponse,
  MemoryTimelineResponse,
  MemoryType,
  OfflineSummaryResponse,
  RegenerateResponse,
  RelationPatchRequest,
  RelationPatchResponse,
  ReplyLength,
  RetrievalMode,
  SecretGateOverview,
  SecretRevealLog,
  SendMessageResponse,
  Story,
  SummarizeResponse,
  UndoResponse,
  World,
  WorldClock,
  WorldDetailResponse,
  WorldEvent,
  WorldListResponse,
  WorldRelationsResponse,
} from '@ai-roleplay/shared';

const API_BASE = '/api';
const TOKEN_KEY = 'ongi_auth_token';

/**
 * 단독(Standalone) 빌드에서는 fetch('/api/...') 를 브라우저 내장 로컬 백엔드(sql.js + IndexedDB)로 보낸다.
 * 서버 모드(__STANDALONE__ === false)에서는 기존처럼 네트워크 fetch 를 그대로 사용한다.
 */
async function appFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (__STANDALONE__) {
    const { standaloneFetch } = await import('./standalone/bridge');
    return standaloneFetch(input, init);
  }
  return fetch(input, init);
}
/* 리브랜딩 이전(ZETA) 세션 토큰 호환용 키 — 읽으면 새 키로 이전하고 지운다. */
const LEGACY_TOKEN_KEY = 'zeta_auth_token';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type AuthListener = (reason: 'expired' | 'changed') => void;
const authListeners = new Set<AuthListener>();

export function onAuthChanged(fn: AuthListener): () => void {
  authListeners.add(fn);
  return () => {
    authListeners.delete(fn);
  };
}

export function notifyAuthChanged(reason: 'expired' | 'changed' = 'changed'): void {
  for (const fn of authListeners) fn(reason);
}

export function getToken(): string | null {
  try {
    const current = window.localStorage.getItem(TOKEN_KEY);
    if (current) return current;
    const legacy = window.localStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacy) {
      window.localStorage.setItem(TOKEN_KEY, legacy);
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    }
  } catch {
    /* localStorage 접근 불가 시 메모리 토큰 없이 게스트로 동작 */
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await appFetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `요청에 실패했습니다 (${res.status})`;
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data.error) message = data.error;
      code = data.code;
    } catch {
      /* ignore */
    }
    /* 만료/무효 세션 토큰이면 즉시 삭제하고 알림 (프론트는 게스트로 재시도) */
    if (res.status === 401 && token && code === 'SESSION_EXPIRED') {
      setToken(null);
      notifyAuthChanged('expired');
    }
    throw new ApiError(message, res.status, code);
  }
  return (await res.json()) as T;
}

function qs(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  health: () => request<HealthResponse>('/health'),
  meta: () => request<{ engine: AIMeta; stats: Record<string, number> }>('/meta'),

  /* auth */
  register: (body: { username: string; password: string; displayName?: string }) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { username: string; password: string }) =>
    request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  me: () => request<AuthMeResponse>('/auth/me'),
  updateMe: (body: { displayName: string }) =>
    request<AuthMeResponse>('/auth/me', { method: 'PATCH', body: JSON.stringify(body) }),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/auth/password', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),

  /* uploads */
  uploadImage: (dataUrl: string) =>
    request<ImageUploadResponse>('/uploads/image', { method: 'POST', body: JSON.stringify({ dataUrl }) }),

  /* worlds */
  worlds: () => request<WorldListResponse>('/worlds'),
  worldDetail: (idOrSlug: string) => request<WorldDetailResponse>(`/worlds/${encodeURIComponent(idOrSlug)}`),
  createWorld: (body: { name: string; emoji?: string; accent?: string; tagline?: string; description?: string }) =>
    request<World>('/worlds', { method: 'POST', body: JSON.stringify(body) }),
  setClock: (idOrSlug: string, body: { mode?: WorldClock['mode']; timeScale?: number }) =>
    request<WorldClock>(`/worlds/${encodeURIComponent(idOrSlug)}/clock`, { method: 'PATCH', body: JSON.stringify(body) }),
  advanceClock: (idOrSlug: string, hours: number) =>
    request<WorldClock>(`/worlds/${encodeURIComponent(idOrSlug)}/clock/advance`, {
      method: 'POST',
      body: JSON.stringify({ hours }),
    }),
  ackEvent: (id: string) => request<WorldEvent>(`/events/${encodeURIComponent(id)}/ack`, { method: 'POST' }),
  simulateOffline: (idOrSlug: string, hours: number) =>
    request<AutonomousSimulateResponse>(`/worlds/${encodeURIComponent(idOrSlug)}/offline/simulate`, {
      method: 'POST',
      body: JSON.stringify({ hours }),
    }),

  /* 7단계: 관계 그래프 · 직접 편집 · 비밀 게이트 */
  worldRelations: (idOrSlug: string) =>
    request<WorldRelationsResponse>(`/worlds/${encodeURIComponent(idOrSlug)}/relations`),
  worldSecretGate: (idOrSlug: string) =>
    request<SecretGateOverview>(`/worlds/${encodeURIComponent(idOrSlug)}/secret-gate`),
  patchRelation: (id: string, body: RelationPatchRequest) =>
    request<RelationPatchResponse>(`/relations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  resetRelation: (id: string) =>
    request<RelationPatchResponse>(`/relations/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
  characterSecrets: (characterId: string, viewerCharacterId?: string) =>
    request<CharacterSecretsResponse>(
      `/characters/${encodeURIComponent(characterId)}/secrets${qs({ viewerCharacterId })}`,
    ),
  secretReveals: (params: { worldId?: string; world?: string; characterId?: string } = {}) =>
    request<{ reveals: SecretRevealLog[] }>(`/secret-reveals${qs(params)}`),
  shareMemory: (memoryId: string, characterIds: string[]) =>
    request<Memory>(`/memories/${encodeURIComponent(memoryId)}/share`, {
      method: 'POST',
      body: JSON.stringify({ characterIds }),
    }),

  /* 8단계: 미접속 자율 사건 요약 */
  offlineSummary: () => request<OfflineSummaryResponse>('/offline-summary'),
  ackAllOffline: () => request<OfflineSummaryResponse>('/offline-summary/ack', { method: 'POST' }),

  /* 8단계: 단체 대화 */
  groups: () => request<{ groups: GroupConversation[] }>('/groups'),
  createGroup: (body: GroupCreateRequest) =>
    request<GroupConversation>('/groups', { method: 'POST', body: JSON.stringify(body) }),
  groupDetail: (id: string) => request<GroupDetailResponse>(`/groups/${encodeURIComponent(id)}`),
  updateGroup: (id: string, body: { title?: string }) =>
    request<GroupConversation>(`/groups/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteGroup: (id: string) =>
    request<{ ok: boolean; id: string }>(`/groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendGroupMessage: (id: string, body: { content: string; actionText?: string }) =>
    request<GroupSendResponse>(`/groups/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /* characters */
  characters: (
    params: { world?: string; q?: string; sort?: string; favorite?: boolean; scope?: 'public' | 'all'; mine?: boolean } = {},
  ) =>
    request<CharacterListResponse>(
      `/characters${qs({
        world: params.world,
        q: params.q,
        sort: params.sort,
        favorite: params.favorite ? '1' : undefined,
        scope: params.scope,
        mine: params.mine ? '1' : undefined,
      })}`,
    ),
  myCharacters: () => request<CharacterListResponse>('/characters?mine=1&sort=recent'),
  character: (id: string) => request<CharacterDetailResponse>(`/characters/${encodeURIComponent(id)}`),
  characterByShare: (code: string) =>
    request<CharacterShareResponse>(`/characters/share/${encodeURIComponent(code)}`),
  draftCharacter: (description: string, worldSlug?: string) =>
    request<CharacterDraft>('/characters/draft', {
      method: 'POST',
      body: JSON.stringify({ description, worldSlug }),
    }),
  createCharacter: (body: CharacterCreateRequest) =>
    request<Character>('/characters', { method: 'POST', body: JSON.stringify(body) }),
  updateCharacter: (id: string, body: Partial<CharacterCreateRequest> & Record<string, unknown>) =>
    request<Character>(`/characters/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteCharacter: (id: string) =>
    request<{ ok: boolean; id: string }>(`/characters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  duplicateCharacter: (id: string) =>
    request<Character>(`/characters/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
  toggleFavorite: (id: string) =>
    request<Character>(`/characters/${encodeURIComponent(id)}/favorite`, { method: 'POST' }),

  /* emotions */
  patchEmotions: (id: string, body: { values?: Partial<Record<EmotionKey, number>>; reset?: boolean }) =>
    request<EmotionStateRow>(`/characters/${encodeURIComponent(id)}/emotions`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  /* memories */
  memories: (characterId: string, params: { type?: string; q?: string; mode?: RetrievalMode } = {}) =>
    request<MemoryListResponse>(
      `/characters/${encodeURIComponent(characterId)}/memories${qs({ type: params.type, q: params.q, mode: params.mode })}`,
    ),
  searchMemories: (characterId: string, q: string, mode?: RetrievalMode) =>
    request<MemorySearchResponse>(`/characters/${encodeURIComponent(characterId)}/memories/search${qs({ q, mode })}`),
  memoryTimeline: (characterId: string) =>
    request<MemoryTimelineResponse>(`/memories/timeline${qs({ characterId })}`),
  memoryConflicts: (params: { characterId?: string; status?: 'open' | 'all' | 'resolved' } = {}) =>
    request<MemoryConflictListResponse>(`/memories/conflicts${qs({ characterId: params.characterId, status: params.status })}`),
  resolveMemoryConflict: (id: string, action: MemoryConflictAction) =>
    request<MemoryConflictResolveResponse>(`/memories/conflicts/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  downloadMemoriesExport: async (): Promise<Blob> => {
    const token = getToken();
    const res = await appFetch(`${API_BASE}/memories/export`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let message = `기억 내보내기에 실패했습니다 (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        /* ignore */
      }
      throw new ApiError(message, res.status);
    }
    return res.blob();
  },
  memoryExportData: () => request<MemoryExportPayload>('/memories/export'),
  createMemory: (
    characterId: string,
    body: {
      type: MemoryType;
      content: string;
      keywords?: string[];
      importance?: number;
      pinned?: boolean;
      locked?: boolean;
      accessScope?: string;
      sharedWith?: string[];
    },
  ) =>
    request<Memory>(`/characters/${encodeURIComponent(characterId)}/memories`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMemory: (id: string, body: Record<string, unknown>) =>
    request<Memory>(`/memories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteMemory: (id: string) => request<{ ok: boolean; id: string }>(`/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /* conversations */
  conversations: () => request<ConversationListResponse>('/conversations'),
  createConversation: (
    characterId: string,
    opts: { fresh?: boolean; mode?: ChatMode; title?: string } = {},
  ) =>
    request<Conversation>('/conversations', {
      method: 'POST',
      body: JSON.stringify({ characterId, fresh: opts.fresh, mode: opts.mode, title: opts.title }),
    }),
  conversationDetail: (id: string) =>
    request<ConversationDetailResponse>(`/conversations/${encodeURIComponent(id)}`),
  updateConversation: (
    id: string,
    body: {
      title?: string;
      mode?: ChatMode;
      replyLength?: ReplyLength;
      formalityMode?: FormalityMode;
      pinned?: boolean;
      archived?: boolean;
    },
  ) => request<Conversation>(`/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteConversation: (id: string) =>
    request<{ ok: boolean; id: string }>(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendMessage: (id: string, body: { content: string; actionText?: string }) =>
    request<SendMessageResponse>(`/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  regenerateReply: (id: string, messageId?: string) =>
    request<RegenerateResponse>(`/conversations/${encodeURIComponent(id)}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    }),
  undoMessage: (id: string, messageId: string) =>
    request<UndoResponse>(`/conversations/${encodeURIComponent(id)}/undo`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    }),
  editMessage: (id: string, messageId: string, body: { content: string; actionText?: string }) =>
    request<SendMessageResponse>(`/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/edit`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  branchConversation: (id: string, messageId: string) =>
    request<BranchResponse>(`/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/branch`, {
      method: 'POST',
    }),
  summarizeConversation: (id: string) =>
    request<SummarizeResponse>(`/conversations/${encodeURIComponent(id)}/summarize`, { method: 'POST' }),
  /** SSE 청크 스트리밍 (타이핑 효과) */
  sendMessageStream: async (
    id: string,
    body: { content: string; actionText?: string },
    handlers: {
      onAccepted?: (data: { conversationId: string; userMessage: ConversationDetailResponse['messages'][number] }) => void;
      onChunk?: (chunk: { kind: 'action' | 'thought' | 'content'; text: string }) => void;
      onDone?: (data: SendMessageResponse) => void;
      onError?: (message: string) => void;
    },
  ): Promise<void> => {
    const token = getToken();
    const res = await appFetch(`${API_BASE}/conversations/${encodeURIComponent(id)}/messages/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      let message = `요청에 실패했습니다 (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        /* ignore */
      }
      handlers.onError?.(message);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const dispatch = (block: string) => {
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return;
      let payload: unknown;
      try {
        payload = JSON.parse(dataLines.join('\n'));
      } catch {
        return;
      }
      if (event === 'accepted') handlers.onAccepted?.(payload as { conversationId: string; userMessage: ConversationDetailResponse['messages'][number] });
      else if (event === 'chunk') handlers.onChunk?.(payload as { kind: 'action' | 'thought' | 'content'; text: string });
      else if (event === 'done') handlers.onDone?.(payload as SendMessageResponse);
      else if (event === 'error') handlers.onError?.(String((payload as { error?: string }).error ?? '스트리밍 오류'));
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf('\n\n');
      while (idx >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        dispatch(block);
        idx = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
  },
  markRead: (id: string) =>
    request<Conversation>(`/conversations/${encodeURIComponent(id)}/read`, { method: 'POST' }),

  /* stories */
  stories: (params: { worldId?: string; characterId?: string } = {}) =>
    request<{ stories: Story[] }>(`/stories${qs(params)}`),
  updateStory: (id: string, body: Record<string, unknown>) =>
    request<Story>(`/stories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),

  /* 9단계: 스토리 분기 · 엔딩 */
  characterStory: (characterId: string, params: { conversationId?: string; storyId?: string } = {}) =>
    request<StoryStateView>(`/characters/${encodeURIComponent(characterId)}/story${qs(params)}`),
  storyEndings: (params: { characterId?: string; storyId?: string } = {}) =>
    request<StoryEndingsResponse>(`/story/endings${qs(params)}`),
  chooseStory: (conversationId: string, choiceId: string) =>
    request<StoryChooseResponse>(`/conversations/${encodeURIComponent(conversationId)}/story/choose`, {
      method: 'POST',
      body: JSON.stringify({ choiceId }),
    }),
  restartStory: (conversationId: string) =>
    request<StoryStateView>(`/conversations/${encodeURIComponent(conversationId)}/story/restart`, {
      method: 'POST',
    }),

  /* 10단계: AI 엔진 · 토큰/비용 대시보드 */
  engineStatus: () => request<EngineStatusResponse>('/system/engine-status'),
  usage: () => request<UsageResponse>('/system/usage'),
  simulateEngine: (engine: AIEngineKind) =>
    request<EngineSimulationResponse>('/system/engine-simulation', {
      method: 'POST',
      body: JSON.stringify({ engine }),
    }),

  /* 11단계: 안전 필터 · 신고 · 차단 */
  safetySettings: () => request<SafetySettingsResponse>('/safety/settings'),
  updateSafetySettings: (patch: SafetySettingsPatch) =>
    request<SafetySettingsResponse>('/safety/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  safetySummary: () => request<SafetySummaryResponse>('/safety/summary'),
  reportCharacter: (characterId: string, body: { reason?: string; detail?: string }) =>
    request<ReportCreateResponse>(`/characters/${encodeURIComponent(characterId)}/report`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reports: () => request<ReportsListResponse>('/reports'),
  blockCharacter: (characterId: string) =>
    request<BlockCharacterResponse>(`/characters/${encodeURIComponent(characterId)}/block`, { method: 'POST' }),
  unblockCharacter: (characterId: string) =>
    request<BlockCharacterResponse>(`/characters/${encodeURIComponent(characterId)}/block`, { method: 'DELETE' }),
  blockedCharacters: () => request<BlockedListResponse>('/blocked-characters'),

  /* backup (토큰 포함 다운로드) */
  downloadBackup: async (): Promise<Blob> => {
    const token = getToken();
    const res = await appFetch(`${API_BASE}/backup`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let message = `백업 다운로드에 실패했습니다 (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        /* ignore */
      }
      throw new ApiError(message, res.status);
    }
    return res.blob();
  },
  restoreBackup: (payload: unknown) =>
    request<BackupRestoreResponse>('/backup/restore', { method: 'POST', body: JSON.stringify(payload) }),
};
