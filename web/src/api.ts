import type {
  AIMeta,
  AuthMeResponse,
  AuthResponse,
  BackupRestoreResponse,
  Character,
  CharacterCreateRequest,
  CharacterDetailResponse,
  CharacterDraft,
  CharacterListResponse,
  CharacterShareResponse,
  Conversation,
  ConversationDetailResponse,
  ConversationListResponse,
  EmotionKey,
  EmotionStateRow,
  HealthResponse,
  ImageUploadResponse,
  Memory,
  MemoryListResponse,
  MemorySearchResponse,
  MemoryType,
  SendMessageResponse,
  Story,
  World,
  WorldClock,
  WorldDetailResponse,
  WorldEvent,
  WorldListResponse,
} from '@ai-roleplay/shared';

const API_BASE = '/api';
const TOKEN_KEY = 'zeta_auth_token';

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
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage 접근 불가 시 메모리 토큰 없이 게스트로 동작 */
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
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
  memories: (characterId: string, params: { type?: string; q?: string } = {}) =>
    request<MemoryListResponse>(
      `/characters/${encodeURIComponent(characterId)}/memories${qs({ type: params.type, q: params.q })}`,
    ),
  searchMemories: (characterId: string, q: string) =>
    request<MemorySearchResponse>(`/characters/${encodeURIComponent(characterId)}/memories/search${qs({ q })}`),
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
  createConversation: (characterId: string) =>
    request<Conversation>('/conversations', { method: 'POST', body: JSON.stringify({ characterId }) }),
  conversationDetail: (id: string) =>
    request<ConversationDetailResponse>(`/conversations/${encodeURIComponent(id)}`),
  sendMessage: (id: string, body: { content: string; actionText?: string }) =>
    request<SendMessageResponse>(`/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  markRead: (id: string) =>
    request<Conversation>(`/conversations/${encodeURIComponent(id)}/read`, { method: 'POST' }),

  /* stories */
  stories: (params: { worldId?: string; characterId?: string } = {}) =>
    request<{ stories: Story[] }>(`/stories${qs(params)}`),
  updateStory: (id: string, body: Record<string, unknown>) =>
    request<Story>(`/stories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),

  /* backup (토큰 포함 다운로드) */
  downloadBackup: async (): Promise<Blob> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/backup`, {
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
