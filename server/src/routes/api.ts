import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  EMOTION_META,
  EMOTIONS,
  MEMORY_SEARCH_WEIGHTS,
  MEMORY_TYPE_META,
  RETRIEVAL_MODES,
  WORLD_PRESETS,
  type AuthMeResponse,
  type AuthStats,
  type BackupPayload,
  type BackupRestoreResponse,
  type BranchResponse,
  type Character,
  type CharacterDetailResponse,
  type CharacterDraft,
  type CharacterDraftRequest,
  type CharacterExpression,
  type CharacterListResponse,
  type CharacterOutfit,
  type CharacterRelation,
  type CharacterSchedule,
  type CharacterShareResponse,
  type Conversation,
  type ConversationListResponse,
  type EmotionKey,
  type EmotionStateRow,
  type ImageUploadResponse,
  type Memory,
  type MemoryAccessScope,
  type MemoryConflictAction,
  type MemoryConflictListResponse,
  type MemoryConflictResolveResponse,
  type MemoryExportPayload,
  type MemoryListResponse,
  type MemorySearchResponse,
  type MemoryTimelineResponse,
  type MemoryType,
  type Message,
  type RegenerateResponse,
  type RetrievalMode,
  type SendMessageResponse,
  type SummarizeResponse,
  type UndoResponse,
  type Story,
  type User,
  type World,
  type WorldDetailResponse,
  type WorldEvent,
  type WorldListResponse,
  type AutonomousSimulateResponse,
  type CharacterSecretsResponse,
  type GroupConversation,
  type GroupDetailResponse,
  type GroupSendResponse,
  type OfflineSummaryResponse,
  type RelationPatchRequest,
  type RelationPatchResponse,
  type SecretGateOverview,
  type SecretRevealLog,
  type WorldRelationsResponse,
  type EngineStatusResponse,
  type EngineSimulationResponse,
  type UsageResponse,
  type StoryStateView,
  type StoryChooseResponse,
  type StoryEndingsResponse,
  type SafetySettingsResponse,
  type SafetySettingsPatch,
  type SafetySummaryResponse,
  type SafetyLog,
  type ReportCreateResponse,
  type ReportsListResponse,
  type BlockCharacterResponse,
  type BlockedListResponse,
} from '@ai-roleplay/shared';
import { db, transaction, countRows, makeShareCode } from '../db.js';
import { LOCAL_USER_ID, MAX_IMAGE_BYTES, SESSION_TTL_DAYS, UPLOADS_DIR, IS_STANDALONE } from '../config.js';
import {
  memoryToBrief,
  normalizeAppearanceMeta,
  normalizeExpressions,
  normalizeOutfits,
  normalizeVoiceSettings,
  rowToCharacter,
  rowToClock,
  rowToConversation,
  rowToEmotionState,
  rowToEvent,
  rowToMemory,
  rowToRelation,
  rowToSchedule,
  rowToStory,
  rowToUser,
  rowToWorld,
} from '../mappers.js';
import {
  favoriteIdsFor,
  getConversationRow,
  getWorldEvents,
  isFavoriteFor,
  listWorldsFor,
  setClock,
  tickClock,
  toggleFavoriteFor,
  worldAccessible,
  worldRowByIdOrSlug,
} from '../services/store.js';
import {
  getWorldRelations,
  listEffectiveRelationsForCharacter,
  patchRelation,
  resetRelation,
} from '../services/relations.js';
import {
  getCharacterSecrets,
  getSecretGateOverview,
  listSecretReveals,
  updateMemorySharedWith,
} from '../services/secrets.js';
import {
  ackAllOffline,
  advanceAndGenerate,
  getOfflineSummary,
  processOfflineForUser,
  simulateOffline,
} from '../services/autonomous.js';
import {
  createGroup,
  deleteGroup,
  getGroupDetail,
  listGroups,
  sendGroupMessage,
  updateGroup,
} from '../services/groups.js';
import {
  chooseStoryBranch,
  getStoryStateForCharacter,
  listEndingsForUser,
  restartStory,
} from '../services/story.js';
import {
  getEngineStatus,
  getUsageSummary,
  simulateEngine,
} from '../services/usage.js';
import {
  blockCharacter,
  blockedIdsFor,
  getSafetySettingsResponse,
  getSafetySummary,
  isBlocked,
  listBlocked,
  listReports,
  reportCharacter,
  safetyLogsFor,
  unblockCharacter,
  updateSafetySettings,
} from '../services/safety.js';
import {
  countsByType,
  getEmotionState,
  getMemory,
  insertMemory,
  listMemories,
  resetEmotionState,
  saveEmotionState,
} from '../services/memoryStore.js';
import {
  branchFromMessage,
  characterAccessible,
  characterRow,
  createConversation,
  deleteConversation,
  editFromMessage,
  getConversationDetail,
  listConversations,
  markConversationRead,
  regenerateReply,
  sendMessage,
  undoFromMessage,
  updateConversation,
  worldOf,
} from '../services/chat.js';
import { summarizeConversation } from '../services/summaryService.js';
import {
  buildMemoryExport,
  buildTimeline,
  listConflictsForUser,
  resolveConflict,
} from '../services/memoryReview.js';
import { getAIMeta, getProvider } from '../ai/provider.js';
import { isRelevantHit, searchMemories, weightsForRetrievalMode } from '../ai/memory.js';
import { dominantEmotion } from '../ai/emotion.js';
import { extractKeywords } from '../ai/text.js';
import { nowIso, randomToken, scryptHash, uid } from '../util.js';

export const api = Router();

type Req = Request;
type Res = Response;
type Next = NextFunction;
type AsyncHandler = (req: Req, res: Res, next: Next) => Promise<unknown>;

interface AuthInfo {
  userId: string;
  user: (User & { isGuest: boolean }) | null;
  isGuest: boolean;
  token: string | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

function wrap(fn: AsyncHandler) {
  return (req: Req, res: Res, next: Next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function ensureLocalUser(): void {
  const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(LOCAL_USER_ID);
  if (!exists) {
    const salt = 'ongi-local-salt';
    db.prepare(
      `INSERT INTO users(id, username, display_name, password_hash, password_salt, is_guest, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run(LOCAL_USER_ID, 'hanseok', '한석', scryptHash('local-demo', salt), salt, nowIso());
  } else {
    db.prepare('UPDATE users SET is_guest = 1 WHERE id = ?').run(LOCAL_USER_ID);
  }
}

/* ── 인증 미들웨어 (3단계) ──────────────────────────────────
 * · Authorization: Bearer <token>  → 해당 세션의 사용자
 * · 헤더 없음 / 로그인·회원가입 요청 → 로컬 게스트 계정(local-user)
 * · 헤더가 있는데 만료/무효 토큰    → 401 SESSION_EXPIRED (프론트는 토큰을 지우고 게스트로 재시도)
 */
const AUTH_OPTIONAL_PATHS = new Set(['/auth/login', '/auth/register', '/auth/logout', '/health', '/meta']);

api.use((req, res, next) => {
  const header = req.headers.authorization;
  const token = header && header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    req.auth = { userId: LOCAL_USER_ID, user: null, isGuest: true, token: null };
    return next();
  }
  /* 가끔 만료 세션 정리 */
  if (Math.random() < 0.05) db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  const row = db
    .prepare(
      `SELECT s.expires_at, u.id, u.username, u.display_name, u.is_guest, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
    )
    .get(token) as Record<string, unknown> | undefined;
  if (!row || Date.parse(String(row.expires_at)) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    if (AUTH_OPTIONAL_PATHS.has(req.path)) {
      req.auth = { userId: LOCAL_USER_ID, user: null, isGuest: true, token: null };
      return next();
    }
    return res.status(401).json({ error: '세션이 만료되었습니다. 다시 로그인해 주세요.', code: 'SESSION_EXPIRED' });
  }
  const user = rowToUser(row);
  req.auth = { userId: user.id, user, isGuest: user.isGuest, token };
  return next();
});

function getUserId(req: Req): string {
  return req.auth?.userId ?? LOCAL_USER_ID;
}

function isGuestReq(req: Req): boolean {
  return req.auth?.isGuest ?? true;
}

function currentUser(req: Req): User & { isGuest: boolean } {
  if (req.auth?.user) return req.auth.user;
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(LOCAL_USER_ID) as Record<string, unknown> | undefined;
  if (row) return rowToUser(row);
  ensureLocalUser();
  const again = db.prepare('SELECT * FROM users WHERE id = ?').get(LOCAL_USER_ID) as Record<string, unknown>;
  return rowToUser(again);
}

function userStats(userId: string): AuthStats {
  const one = (sql: string, ...params: string[]) => Number((db.prepare(sql).get(...params) as { c: number }).c);
  return {
    characters: one('SELECT COUNT(*) AS c FROM characters WHERE owner_id = ?', userId),
    publicCharacters: one('SELECT COUNT(*) AS c FROM characters WHERE owner_id = ? AND is_public = 1', userId),
    conversations: one('SELECT COUNT(*) AS c FROM conversations WHERE user_id = ?', userId),
    memories: one('SELECT COUNT(*) AS c FROM memories WHERE user_id = ?', userId),
    favorites: one('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?', userId),
    worlds: one('SELECT COUNT(*) AS c FROM worlds WHERE created_by = ?', userId),
  };
}

function createSession(userId: string): string {
  const token = randomToken();
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    now,
    expires,
  );
  return token;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/* ────────────────────────────────────────────────────────────
 * 메타 / 헬스
 * ──────────────────────────────────────────────────────────── */
api.get('/health', (_req, res) => {
  res.json({ ok: true, db: 'sqlite', engine: getAIMeta() });
});

api.get('/meta', (req, res) => {
  const userId = getUserId(req);
  const one = (sql: string, ...params: string[]) => Number((db.prepare(sql).get(...params) as { c: number }).c);
  const worldIds = listWorldsFor(userId).map((w) => w.id);
  const charCount = one(
    `SELECT COUNT(*) AS c FROM characters WHERE (is_public = 1 AND world_id IN (SELECT id FROM worlds WHERE is_builtin = 1 OR created_by = ?)) OR owner_id = ?`,
    userId,
    userId,
  );
  res.json({
    engine: getAIMeta(),
    stats: {
      worlds: worldIds.length,
      characters: charCount,
      memories: one('SELECT COUNT(*) AS c FROM memories WHERE user_id = ?', userId),
      conversations: one('SELECT COUNT(*) AS c FROM conversations WHERE user_id = ?', userId),
      messages: one(
        'SELECT COUNT(*) AS c FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = ?)',
        userId,
      ),
      stories: countRows('stories'),
    },
  });
});

/* ────────────────────────────────────────────────────────────
 * 세계관 / 시계 / 사건 (기본 세계관은 공용, 커스텀은 만든 사용자만)
 * ──────────────────────────────────────────────────────────── */
function worldWithCount(w: World, userId: string): World {
  const ownCount = db
    .prepare('SELECT COUNT(*) AS c FROM characters WHERE world_id = ? AND (is_public = 1 OR owner_id = ?)')
    .get(w.id, userId) as { c: number };
  return { ...w, characterCount: Number(ownCount.c) };
}

api.get('/worlds', (req, res) => {
  const userId = getUserId(req);
  const payload: WorldListResponse = { worlds: listWorldsFor(userId).map((w) => worldWithCount(w, userId)) };
  res.json(payload);
});

api.post('/worlds', (req, res) => {
  const b = (req.body ?? {}) as { name?: string; emoji?: string; accent?: string; tagline?: string; description?: string };
  const name = String(b.name ?? '').trim();
  if (!name) return res.status(400).json({ error: '세계관 이름을 입력해 주세요.' });
  if (name.length > 40) return res.status(400).json({ error: '세계관 이름은 40자 이하로 입력해 주세요.' });
  const id = uid('world');
  const slug = `custom-${id.slice(-6)}`;
  const now = nowIso();
  const userId = getUserId(req);
  db.prepare(
    `INSERT INTO worlds(id, slug, name, emoji, accent, tagline, description, is_builtin, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    id,
    slug,
    name,
    String(b.emoji ?? '✨').slice(0, 4),
    String(b.accent ?? '#C084FC').slice(0, 16),
    String(b.tagline ?? '나만의 세계관').slice(0, 80),
    String(b.description ?? '').slice(0, 300),
    userId,
    now,
  );
  db.prepare(
    `INSERT OR IGNORE INTO world_clock(user_id, world_id, mode, time_scale, current_time, last_tick_at)
     VALUES (?, ?, 'realtime', 1, ?, ?)`,
  ).run(userId, id, now, now);
  const row = db.prepare('SELECT * FROM worlds WHERE id = ?').get(id);
  return res.status(201).json(worldWithCount(rowToWorld(row as Record<string, unknown>), userId));
});

/* 사용자에게 접근 가능한 캐릭터 행만 조회 (11단계: 이 사용자가 차단한 캐릭터는 제외) */
function accessibleCharacterRows(worldId: string, userId: string): Record<string, unknown>[] {
  return db
    .prepare(
      `SELECT * FROM characters WHERE world_id = ? AND (is_public = 1 OR owner_id = ?)
       AND id NOT IN (SELECT character_id FROM blocked_characters WHERE user_id = ?)
       ORDER BY recommend_score DESC`,
    )
    .all(worldId, userId, userId) as Record<string, unknown>[];
}

api.get('/worlds/:idOrSlug', wrap(async (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const clock = tickClock(world.id, userId);
  const fav = favoriteIdsFor(userId);
  const charRows = accessibleCharacterRows(world.id, userId);
  const characters: Character[] = charRows.map((r) => enrichCharacter(rowToCharacter(r, fav.has(String(r.id))), userId));
  const events: WorldEvent[] = getWorldEvents(world.id, userId, 40);
  const schRows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM character_schedules s JOIN characters c ON c.id = s.character_id
       WHERE s.world_id = ? AND (c.is_public = 1 OR c.owner_id = ?) ORDER BY c.name, s.time_start`,
    )
    .all(world.id, userId) as Record<string, unknown>[];
  const schedules: (CharacterSchedule & { characterName: string })[] = schRows.map((r) => ({
    ...rowToSchedule(r),
    characterName: String(r.character_name),
  }));
  const storyRows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM stories s JOIN characters c ON c.id = s.character_id
       WHERE s.world_id = ? AND (c.is_public = 1 OR c.owner_id = ?) ORDER BY s.updated_at DESC`,
    )
    .all(world.id, userId) as Record<string, unknown>[];
  const stories: Story[] = storyRows.map((r) => ({ ...rowToStory(r), characterName: String(r.character_name) }));
  const payload: WorldDetailResponse = { world: worldWithCount(world, userId), clock, characters, events, schedules, stories };
  return res.json(payload);
}));

api.patch('/worlds/:idOrSlug/clock', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) {
    return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  }
  const b = (req.body ?? {}) as { mode?: 'realtime' | 'fast' | 'paused'; timeScale?: number };
  /* 8단계: 사용자별 격리 시계 */
  const clock = setClock(world.id, b, userId);
  return res.json(clock);
});

api.post('/worlds/:idOrSlug/clock/advance', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) {
    return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  }
  const hours = Math.max(1, Math.min(240, Number((req.body ?? {}).hours ?? 1)));
  /* 8단계: 시간 진행 시 해당 사용자 세계관의 자율 사건·관계·선제 연락도 함께 생성 */
  const result = advanceAndGenerate(userId, world, hours);
  return res.json(result.clock);
});

/* 8단계: "+1시간/+6시간/+하루" 시뮬레이션 — 자율 사건·관계 변화·선제 연락·부재 요약까지 한 번에 반환 */
api.post('/worlds/:idOrSlug/offline/simulate', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) {
    return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  }
  const hours = Number((req.body ?? {}).hours ?? 24);
  const payload: AutonomousSimulateResponse = simulateOffline(userId, world, hours);
  return res.json(payload);
});

/* 7단계: 세계관 관계 그래프 · 비밀 게이트 개요 */
api.get('/worlds/:idOrSlug/relations', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const payload: WorldRelationsResponse = getWorldRelations(userId, world);
  return res.json(payload);
});

api.get('/worlds/:idOrSlug/secret-gate', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const payload: SecretGateOverview = getSecretGateOverview(userId, world);
  return res.json(payload);
});

/* 7단계: 관계 직접 편집(시드 기본값 보호 + 사용자별 오버라이드) / 초기화 */
api.patch('/relations/:id', (req, res) => {
  const userId = getUserId(req);
  const b = (req.body ?? {}) as RelationPatchRequest;
  try {
    const payload: RelationPatchResponse = patchRelation(userId, String(req.params.id), b);
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.post('/relations/:id/reset', (req, res) => {
  const userId = getUserId(req);
  try {
    const payload: RelationPatchResponse = resetRelation(userId, String(req.params.id));
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* 8단계: 미접속 자율 사건 요약 / 확인 */
api.get('/offline-summary', (req, res) => {
  const userId = getUserId(req);
  processOfflineForUser(userId);
  const payload: OfflineSummaryResponse = getOfflineSummary(userId, { touch: false });
  return res.json(payload);
});

api.post('/offline-summary/ack', (req, res) => {
  const userId = getUserId(req);
  const payload: OfflineSummaryResponse = ackAllOffline(userId);
  return res.json(payload);
});

/* ────────────────────────────────────────────────────────────
 * 10단계: AI 엔진 상태 · 토큰/비용 사용량 대시보드
 * · 키는 "설정 여부" boolean 만 반환 — 실제 키 값은 절대 응답에 포함하지 않는다.
 * · 사용량은 본인 user_id 범위만 조회한다.
 * ──────────────────────────────────────────────────────────── */
api.get('/system/engine-status', (req, res) => {
  const userId = getUserId(req);
  const payload: EngineStatusResponse = getEngineStatus(userId);
  return res.json(payload);
});

api.get('/system/usage', (req, res) => {
  const userId = getUserId(req);
  const payload: UsageResponse = getUsageSummary(userId);
  return res.json(payload);
});

api.post('/system/engine-simulation', (req, res) => {
  const userId = getUserId(req);
  const engine = String((req.body ?? {}).engine ?? '');
  try {
    const payload: EngineSimulationResponse = simulateEngine(userId, engine);
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* ────────────────────────────────────────────────────────────
 * 9단계: 스토리 모드 진행 · 분기 선택 · 멀티 엔딩 (user_id 별 분리)
 * ──────────────────────────────────────────────────────────── */
api.get('/characters/:id/story', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const { conversationId, storyId } = req.query as { conversationId?: string; storyId?: string };
  try {
    const state: StoryStateView | null = getStoryStateForCharacter(ch.id, userId, {
      conversationId: conversationId || undefined,
      storyId: storyId || undefined,
      create: true,
    });
    if (!state) return res.status(404).json({ error: '이 캐릭터에는 스토리가 없습니다.' });
    return res.json(state);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.get('/story/endings', (req, res) => {
  const userId = getUserId(req);
  const { characterId, storyId } = req.query as { characterId?: string; storyId?: string };
  const payload: StoryEndingsResponse = listEndingsForUser(userId, { characterId, storyId });
  return res.json(payload);
});

api.post('/conversations/:id/story/choose', (req, res) => {
  const userId = getUserId(req);
  const choiceId = String((req.body ?? {}).choiceId ?? '').trim();
  if (!choiceId) return res.status(400).json({ error: 'choiceId가 필요합니다.' });
  try {
    const payload: StoryChooseResponse = chooseStoryBranch(String(req.params.id), userId, choiceId);
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.post('/conversations/:id/story/restart', (req, res) => {
  const userId = getUserId(req);
  try {
    const state: StoryStateView = restartStory(String(req.params.id), userId);
    return res.json(state);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* ────────────────────────────────────────────────────────────
 * 11단계: 안전 필터 설정 · 신고 · 차단 · 안전 점검 요약 (내 계정 기준)
 * ──────────────────────────────────────────────────────────── */
api.get('/safety/settings', (req, res) => {
  const userId = getUserId(req);
  const payload: SafetySettingsResponse = getSafetySettingsResponse(userId);
  return res.json(payload);
});

api.patch('/safety/settings', (req, res) => {
  const userId = getUserId(req);
  const b = (req.body ?? {}) as SafetySettingsPatch & Record<string, unknown>;
  try {
    const payload = updateSafetySettings(userId, {
      filterEnabled: b.filterEnabled === undefined ? undefined : !!b.filterEnabled,
      sensitivity: b.sensitivity === undefined ? undefined : (String(b.sensitivity) as SafetySettingsPatch['sensitivity']),
    });
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.get('/safety/summary', (req, res) => {
  const userId = getUserId(req);
  const payload: SafetySummaryResponse = getSafetySummary(userId);
  return res.json(payload);
});

api.get('/safety/logs', (req, res) => {
  const userId = getUserId(req);
  const limit = Math.max(1, Math.min(200, Number((req.query as { limit?: string }).limit ?? 50)));
  const logs: SafetyLog[] = safetyLogsFor(userId, limit);
  return res.json({ logs, total: logs.length });
});

api.post('/characters/:id/report', (req, res) => {
  const userId = getUserId(req);
  const b = (req.body ?? {}) as { reason?: unknown; detail?: unknown };
  try {
    const payload: ReportCreateResponse = reportCharacter(userId, String(req.params.id), b);
    return res.status(201).json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.get('/reports', (req, res) => {
  const userId = getUserId(req);
  const payload: ReportsListResponse = listReports(userId);
  return res.json(payload);
});

api.post('/characters/:id/block', (req, res) => {
  const userId = getUserId(req);
  try {
    const payload: BlockCharacterResponse = blockCharacter(userId, String(req.params.id));
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.delete('/characters/:id/block', (req, res) => {
  const userId = getUserId(req);
  const payload: BlockCharacterResponse = unblockCharacter(userId, String(req.params.id));
  return res.json(payload);
});

api.get('/blocked-characters', (req, res) => {
  const userId = getUserId(req);
  const payload: BlockedListResponse = listBlocked(userId);
  return res.json(payload);
});

/* 목록을 만들 때 쓰는 헬퍼 — 외부에서 blockedIdsFor 를 활용할 수 있게 유지 */
void blockedIdsFor;

/* 7단계: 비밀 공개 로그 / 캐릭터별 비밀(다른 캐릭터 시점에서는 차단) */
api.get('/secret-reveals', (req, res) => {
  const userId = getUserId(req);
  const { worldId, characterId, world } = req.query as { worldId?: string; characterId?: string; world?: string };
  let resolvedWorldId: string | undefined;
  if (worldId || world) {
    const w = worldRowByIdOrSlug(String(worldId ?? world));
    if (!w || !worldAccessible(w, userId)) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
    resolvedWorldId = w.id;
  }
  const reveals: SecretRevealLog[] = listSecretReveals(userId, { worldId: resolvedWorldId, characterId, limit: 80 });
  return res.json({ reveals });
});

api.get('/characters/:id/secrets', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const viewer = String((req.query as { viewerCharacterId?: string }).viewerCharacterId ?? '').trim() || null;
  try {
    const payload: CharacterSecretsResponse = getCharacterSecrets(userId, ch.id, viewer);
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* 8단계: 단체 대화(Group Chat) */
api.get('/groups', (req, res) => {
  const userId = getUserId(req);
  return res.json({ groups: listGroups(userId) });
});

api.post('/groups', (req, res) => {
  const userId = getUserId(req);
  const b = (req.body ?? {}) as { characterIds?: string[]; title?: string; mode?: GroupConversation['mode'] };
  try {
    const group: GroupConversation = createGroup(userId, {
      characterIds: Array.isArray(b.characterIds) ? b.characterIds : [],
      title: b.title,
      mode: b.mode,
    });
    return res.status(201).json(group);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.get('/groups/:id', (req, res) => {
  const userId = getUserId(req);
  try {
    const payload: GroupDetailResponse = getGroupDetail(userId, String(req.params.id));
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.patch('/groups/:id', (req, res) => {
  const userId = getUserId(req);
  try {
    const updated = updateGroup(userId, String(req.params.id), {
      title: (req.body ?? {}).title === undefined ? undefined : String((req.body ?? {}).title),
    });
    return res.json(updated);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.delete('/groups/:id', (req, res) => {
  const userId = getUserId(req);
  try {
    return res.json(deleteGroup(userId, String(req.params.id)));
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.post('/groups/:id/messages', wrap(async (req, res) => {
  const userId = getUserId(req);
  const b = (req.body ?? {}) as { content?: string; actionText?: string };
  try {
    const payload: GroupSendResponse = await sendGroupMessage(userId, String(req.params.id), {
      content: String(b.content ?? ''),
      actionText: String(b.actionText ?? ''),
    });
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

api.get('/worlds/:idOrSlug/events', (req, res) => {
  const userId = getUserId(req);
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world || !worldAccessible(world, userId)) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  return res.json({ events: getWorldEvents(world.id, userId, 60) });
});

api.post('/events/:id/ack', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM world_events WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '사건을 찾을 수 없습니다.' });
  const world = worldRowByIdOrSlug(String(row.world_id));
  if (!world || !worldAccessible(world, userId)) return res.status(404).json({ error: '사건을 찾을 수 없습니다.' });
  if (row.user_id && String(row.user_id) !== userId) {
    return res.status(403).json({ error: '이 사건을 변경할 수 없습니다.' });
  }
  db.prepare('UPDATE world_events SET acknowledged = 1 WHERE id = ?').run(id);
  return res.json(rowToEvent(db.prepare('SELECT * FROM world_events WHERE id = ?').get(id) as Record<string, unknown>));
});

/* ────────────────────────────────────────────────────────────
 * 캐릭터
 * ──────────────────────────────────────────────────────────── */
function enrichCharacter(c: Character, userId: string): Character {
  const worldRow = db.prepare('SELECT * FROM worlds WHERE id = ?').get(c.worldId);
  const memories = listMemories(c.id, userId);
  const counts = countsByType(memories);
  const emoRow = db.prepare('SELECT * FROM emotion_states WHERE user_id = ? AND character_id = ?').get(userId, c.id);
  let topEmotion: Character['topEmotion'];
  if (emoRow) {
    const es = rowToEmotionState(emoRow as Record<string, unknown>);
    const dom = dominantEmotion(es.values);
    topEmotion = { ...EMOTION_META[dom.key], value: dom.value };
  }
  const w = worldRow ? rowToWorld(worldRow as Record<string, unknown>) : undefined;
  return {
    ...c,
    isFavorite: isFavoriteFor(userId, c.id),
    world: w ? { id: w.id, slug: w.slug, name: w.name, emoji: w.emoji, accent: w.accent, tagline: w.tagline } : undefined,
    memoryCounts: counts,
    topEmotion,
  };
}

api.get('/characters', (req, res) => {
  const { world, q, sort, favorite, scope, mine } = req.query as Record<string, string | undefined>;
  const userId = getUserId(req);
  let sql = 'SELECT * FROM characters WHERE 1=1';
  const params: (string | number)[] = [];
  /* 11단계: 내가 차단한 캐릭터는 홈 탐색·목록에서 즉시 숨김 (다른 사용자에게는 영향 없음) */
  sql += ' AND id NOT IN (SELECT character_id FROM blocked_characters WHERE user_id = ?)';
  params.push(userId);
  if (mine === '1' || mine === 'true') {
    sql += ' AND owner_id = ?';
    params.push(userId);
  } else if (scope === 'public') {
    sql +=
      ' AND is_public = 1 AND world_id IN (SELECT id FROM worlds WHERE is_builtin = 1 OR created_by = ?)';
    params.push(userId);
  } else {
    sql +=
      ' AND ((is_public = 1 AND world_id IN (SELECT id FROM worlds WHERE is_builtin = 1 OR created_by = ?)) OR owner_id = ?)';
    params.push(userId, userId);
  }
  if (world && world !== 'all') {
    const w = worldRowByIdOrSlug(world);
    if (!w || !worldAccessible(w, userId)) return res.json({ characters: [], total: 0 } satisfies CharacterListResponse);
    sql += ' AND world_id = ?';
    params.push(w.id);
  }
  if (favorite === '1' || favorite === 'true') {
    sql += ' AND EXISTS (SELECT 1 FROM favorites f WHERE f.character_id = characters.id AND f.user_id = ?)';
    params.push(userId);
  }
  if (sort === 'popular') sql += ' ORDER BY popularity DESC, recommend_score DESC';
  else if (sort === 'recent') sql += ' ORDER BY created_at DESC';
  else sql += ' ORDER BY recommend_score DESC, popularity DESC';
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  const fav = favoriteIdsFor(userId);
  let list = rows.map((r) => enrichCharacter(rowToCharacter(r, fav.has(String(r.id))), userId));
  if (q && q.trim()) {
    const needle = q.trim().toLowerCase();
    list = list.filter((c) =>
      [c.name, c.tagline, c.personality, c.occupation, c.worldSetting, c.appearance, ...c.tags, c.world?.name ?? '']
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }
  const payload: CharacterListResponse = { characters: list, total: list.length };
  return res.json(payload);
});

api.post('/characters/draft', wrap(async (req, res) => {
  const b = (req.body ?? {}) as CharacterDraftRequest;
  const description = String(b.description ?? '').trim();
  if (description.length < 3) return res.status(400).json({ error: '캐릭터 설명을 조금 더 적어 주세요 (3자 이상).' });
  const provider = getProvider();
  const draftStartMs = Date.now();
  const draft: CharacterDraft = await provider.draftCharacter(description.slice(0, 500), b.worldSlug);
  try {
    // 10단계: 초안 생성도 사용량 로그에 기록
    const { logUsage } = await import('../services/usage.js');
    logUsage({
      userId: getUserId(req),
      kind: 'draft',
      engine: provider.kind,
      model: provider.model,
      promptText: description,
      completionText: JSON.stringify(draft),
      latencyMs: Date.now() - draftStartMs,
    });
  } catch {
    /* 사용량 로그 실패는 초안 응답을 막지 않는다 */
  }
  return res.json(draft);
}));

/* 공유 코드로 캐릭터 열기 (권한 없는 비공개 캐릭터는 404) */
api.get('/characters/share/:code', (req, res) => {
  const userId = getUserId(req);
  const code = String(req.params.code ?? '').trim().toUpperCase();
  const row = db.prepare('SELECT * FROM characters WHERE share_code = ?').get(code) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '공유된 캐릭터를 찾을 수 없습니다.' });
  const ch = rowToCharacter(row, isFavoriteFor(userId, String(row.id)));
  if (!characterAccessible(userId, ch)) {
    return res.status(404).json({ error: '공유된 캐릭터를 찾을 수 없습니다.' });
  }
  const world = worldRowByIdOrSlug(ch.worldId);
  if (world && !worldAccessible(world, userId) && ch.ownerId !== userId) {
    return res.status(404).json({ error: '공유된 캐릭터를 찾을 수 없습니다.' });
  }
  const payload: CharacterShareResponse = { characterId: ch.id, character: enrichCharacter(ch, userId) };
  return res.json(payload);
});

api.get('/characters/:id', wrap(async (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const ch = characterRow(id);
  if (!ch || !characterAccessible(userId, ch)) {
    return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  }
  /* 11단계: 차단한 캐릭터 상세는 숨김 (차단 해제 시 다시 접근) */
  if (isBlocked(userId, id)) {
    return res.status(404).json({ error: '차단한 캐릭터입니다. 더보기의 차단 목록에서 해제하면 다시 볼 수 있어요.', code: 'CHARACTER_BLOCKED' });
  }
  const world = worldOf(ch);
  if (!worldAccessible(world, userId) && ch.ownerId !== userId) {
    return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  }
  const clock = tickClock(world.id, userId);
  const emotions = getEmotionState(userId, ch.id);
  /* 7단계: 시드 기본값 + 사용자별 오버라이드를 병합한 유효 관계(배지·최근 사건 포함) */
  const relations: CharacterRelation[] = listEffectiveRelationsForCharacter(userId, ch.id);
  const memories = listMemories(ch.id, userId);
  const storyRows = db
    .prepare('SELECT * FROM stories WHERE character_id = ? ORDER BY updated_at DESC')
    .all(ch.id) as Record<string, unknown>[];
  const stories: Story[] = storyRows.map((r) => ({ ...rowToStory(r), characterName: ch.name }));
  const schRows = db.prepare('SELECT * FROM character_schedules WHERE character_id = ? ORDER BY time_start').all(ch.id) as Record<string, unknown>[];
  const convRows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? AND character_id = ? ORDER BY last_message_at DESC')
    .all(userId, ch.id) as Record<string, unknown>[];
  const enriched = enrichCharacter({ ...ch, isFavorite: isFavoriteFor(userId, ch.id) }, userId);
  const payload: CharacterDetailResponse = {
    character: enriched,
    world: worldWithCount(world, userId),
    emotions,
    relations,
    memories,
    memoryCounts: countsByType(memories),
    stories,
    schedules: schRows.map(rowToSchedule),
    conversations: convRows.map(rowToConversation),
    clock,
  };
  return res.json(payload);
}));

const CHARACTER_EDITABLE: Record<string, { col: string; max: number }> = {
  name: { col: 'name', max: 30 },
  age: { col: 'age', max: 20 },
  gender: { col: 'gender', max: 12 },
  appearance: { col: 'appearance', max: 600 },
  personality: { col: 'personality', max: 600 },
  speechStyle: { col: 'speech_style', max: 400 },
  voice: { col: 'voice', max: 200 },
  occupation: { col: 'occupation', max: 120 },
  family: { col: 'family', max: 400 },
  background: { col: 'background', max: 800 },
  hobbies: { col: 'hobbies', max: 300 },
  likesDislikes: { col: 'likes_dislikes', max: 400 },
  worldSetting: { col: 'world_setting', max: 500 },
  playerRelation: { col: 'player_relation', max: 400 },
  tagline: { col: 'tagline', max: 120 },
  greeting: { col: 'greeting', max: 400 },
};
const FIELD_LABEL: Record<string, string> = {
  name: '캐릭터 이름',
  age: '나이',
  gender: '성별',
  appearance: '외모',
  personality: '성격',
  speechStyle: '말투',
  voice: '목소리',
  occupation: '직업',
  family: '가족관계',
  background: '배경',
  hobbies: '취미',
  likesDislikes: '호불호',
  worldSetting: '세계관 설명',
  playerRelation: '플레이어와의 관계',
  tagline: '한 줄 소개',
  greeting: '첫 인사',
};

function validateCharacterFields(input: Record<string, unknown>): string | null {
  for (const [key, meta] of Object.entries(CHARACTER_EDITABLE)) {
    if (key in input && input[key] != null) {
      const val = String(input[key]);
      if (val.length > meta.max) {
        return `${FIELD_LABEL[key] ?? key}은(는) ${meta.max}자 이하로 입력해 주세요.`;
      }
    }
  }
  if ('name' in input) {
    const name = String(input.name ?? '').trim();
    if (!name) return '캐릭터 이름을 입력해 주세요.';
  }
  return null;
}

function validImageUrl(raw: unknown): { ok: boolean; value: string | null; error?: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null };
  const url = String(raw).trim();
  if (url.startsWith('data:')) {
    /* 단독(Standalone) 모드: 서버 업로드 디렉터리가 없으므로 업로드 API 가 돌려준 DataURL 을 그대로 DB 에 저장한다 */
    if (IS_STANDALONE) {
      const m = url.match(/^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return { ok: false, value: null, error: 'PNG · JPEG · WebP 이미지만 저장할 수 있어요.' };
      if (url.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64) {
        return { ok: false, value: null, error: `이미지는 ${(MAX_IMAGE_BYTES / 1024 / 1024).toFixed(1)}MB 이하만 저장할 수 있어요.` };
      }
      return { ok: true, value: url };
    }
    return { ok: false, value: null, error: '이미지는 업로드 API로 저장한 주소를 사용해 주세요. (data: URL 직접 저장 불가)' };
  }
  if (url.length > 400) return { ok: false, value: null, error: '이미지 주소가 너무 깁니다.' };
  const allowed = /^(https?:\/\/|\/(?:uploads|characters)\/)/i.test(url);
  if (!allowed) {
    return { ok: false, value: null, error: '이미지 주소는 https:// 또는 /uploads/…, /characters/… 경로만 허용됩니다.' };
  }
  return { ok: true, value: url };
}

function buildImagePrompt(input: {
  name: string;
  gender: string;
  age: string;
  appearance: string;
  hair: string;
  background: string;
  pose: string;
  outfits: CharacterOutfit[];
}): string {
  const parts = [
    input.name ? `${input.name}` : '',
    [input.gender, input.age ? `${input.age}세` : ''].filter(Boolean).join(' '),
    input.appearance,
    input.hair ? `헤어: ${input.hair}` : '',
    input.background ? `배경: ${input.background}` : '',
    input.pose ? `자세: ${input.pose}` : '',
    input.outfits.length > 0 ? `의상: ${input.outfits.map((o) => o.name).join(', ')}` : '',
  ].filter(Boolean);
  return parts.join(', ').slice(0, 1000);
}

function uniqueShareCode(): string {
  for (let i = 0; i < 8; i += 1) {
    const code = makeShareCode();
    const exists = db.prepare('SELECT 1 AS x FROM characters WHERE share_code = ?').get(code);
    if (!exists) return code;
  }
  return `${makeShareCode()}${makeShareCode()}`.slice(0, 12);
}

api.post('/characters', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const userId = getUserId(req);
  const guest = isGuestReq(req);

  const name = String(b.name ?? '').trim();
  if (!name) return res.status(400).json({ error: '캐릭터 이름을 입력해 주세요.' });
  const fieldError = validateCharacterFields(b);
  if (fieldError) return res.status(400).json({ error: fieldError });

  const world = worldRowByIdOrSlug(String(b.worldSlug ?? 'custom'));
  if (!world || !worldAccessible(world, userId)) {
    return res.status(400).json({ error: '세계관을 찾을 수 없습니다.' });
  }

  const wantsPublic = b.isPublic !== false;
  if (guest && wantsPublic) {
    return res
      .status(403)
      .json({ error: '공개 캐릭터 등록은 로그인 후 이용할 수 있어요. 로그인하거나 비공개로 저장해 주세요.', code: 'LOGIN_REQUIRED' });
  }
  const isPublic = guest ? 0 : wantsPublic ? 1 : 0;

  const img = validImageUrl(b.imageUrl);
  if (!img.ok) return res.status(400).json({ error: img.error });

  const tags = Array.isArray(b.tags) ? b.tags.map((t) => String(t).trim().slice(0, 20)).filter(Boolean).slice(0, 8) : [];
  const expressions = normalizeExpressions(b.expressions);
  const outfits = normalizeOutfits(b.outfits);
  const meta = normalizeAppearanceMeta(b.appearanceMeta);
  if (!meta.imagePrompt) {
    meta.imagePrompt = buildImagePrompt({
      name,
      gender: String(b.gender ?? ''),
      age: String(b.age ?? ''),
      appearance: String(b.appearance ?? ''),
      hair: meta.hair,
      background: meta.background,
      pose: meta.pose,
      outfits,
    });
  }
  const voiceSettings = normalizeVoiceSettings({
    ...(typeof b.voiceSettings === 'object' && b.voiceSettings ? (b.voiceSettings as Record<string, unknown>) : {}),
    sampleLine: (b.voiceSettings as Record<string, unknown> | undefined)?.sampleLine ?? String(b.greeting ?? ''),
  });
  const greeting = String(b.greeting ?? '');
  if (!voiceSettings.sampleLine) voiceSettings.sampleLine = greeting || `안녕, 나는 ${name}야.`;

  const id = uid('char');
  const now = nowIso();
  db.prepare(
    `INSERT INTO characters(
      id, world_id, owner_id, share_code, name, age, gender, appearance, personality, speech_style, voice,
      occupation, family, background, hobbies, likes_dislikes, world_setting, player_relation,
      tagline, tags, greeting, color, image_url, expressions, outfits, appearance_meta, voice_settings,
      popularity, recommend_score, is_public, is_favorite, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 50, ?, 0, ?, ?)`,
  ).run(
    id,
    world.id,
    userId,
    uniqueShareCode(),
    name,
    String(b.age ?? ''),
    String(b.gender ?? ''),
    String(b.appearance ?? ''),
    String(b.personality ?? ''),
    String(b.speechStyle ?? ''),
    String(b.voice ?? ''),
    String(b.occupation ?? ''),
    String(b.family ?? ''),
    String(b.background ?? ''),
    String(b.hobbies ?? ''),
    String(b.likesDislikes ?? ''),
    String(b.worldSetting ?? ''),
    String(b.playerRelation ?? ''),
    String(b.tagline ?? ''),
    JSON.stringify(tags),
    greeting,
    String(b.color || world.accent).slice(0, 16),
    img.value,
    JSON.stringify(expressions),
    JSON.stringify(outfits),
    JSON.stringify(meta),
    JSON.stringify(voiceSettings),
    isPublic,
    now,
    now,
  );

  /* 기본 감정 성향(베이스라인) 초기화 — 사용자별 */
  resetEmotionState(userId, id, {});

  /* 첫 기억 2개 자동 생성: 세계관 정보 + 플레이어 관계 (이 사용자 소유) */
  if (String(b.worldSetting ?? '').trim()) {
    insertMemory({
      userId,
      characterId: id,
      worldId: world.id,
      type: 'world',
      content: `세계관: ${String(b.worldSetting).trim().slice(0, 200)}`,
      keywords: [...extractKeywords(String(b.worldSetting), 5), '세계관'],
      importance: 55,
      accessScope: 'shared',
    });
  }
  if (String(b.playerRelation ?? '').trim()) {
    insertMemory({
      userId,
      characterId: id,
      worldId: world.id,
      type: 'person',
      content: `플레이어와의 관계: ${String(b.playerRelation).trim().slice(0, 200)}`,
      keywords: [...extractKeywords(String(b.playerRelation), 5), '관계'],
      importance: 65,
      accessScope: 'character',
    });
  }

  const created = characterRow(id)!;
  return res.status(201).json(enrichCharacter(created, userId));
});

api.patch('/characters/:id', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const current = rowToCharacter(row, isFavoriteFor(userId, id));
  if (!characterAccessible(userId, current)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  if (row.owner_id !== userId) {
    return res.status(403).json({ error: '기본 제공 캐릭터는 수정할 수 없습니다. 내가 만든 캐릭터만 편집할 수 있어요.' });
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  if ('isPublic' in b && b.isPublic && isGuestReq(req)) {
    return res.status(403).json({ error: '공개 캐릭터 등록은 로그인 후 이용할 수 있어요.', code: 'LOGIN_REQUIRED' });
  }
  const fieldError = validateCharacterFields(b);
  if (fieldError) return res.status(400).json({ error: fieldError });

  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [key, meta] of Object.entries(CHARACTER_EDITABLE)) {
    if (key in b) {
      sets.push(`${meta.col} = ?`);
      params.push(b[key] == null ? null : String(b[key]).trim());
    }
  }
  if ('color' in b) {
    sets.push('color = ?');
    params.push(String(b.color ?? '#7C5CFF').slice(0, 16));
  }
  if ('imageUrl' in b) {
    const img = validImageUrl(b.imageUrl);
    if (!img.ok) return res.status(400).json({ error: img.error });
    sets.push('image_url = ?');
    params.push(img.value);
  }
  if ('tags' in b && Array.isArray(b.tags)) {
    sets.push('tags = ?');
    params.push(JSON.stringify(b.tags.map((t) => String(t).trim().slice(0, 20)).filter(Boolean).slice(0, 8)));
  }
  if ('isPublic' in b) {
    sets.push('is_public = ?');
    params.push(b.isPublic ? 1 : 0);
  }
  if ('expressions' in b && Array.isArray(b.expressions)) {
    sets.push('expressions = ?');
    params.push(JSON.stringify(normalizeExpressions(b.expressions)));
  }
  if ('outfits' in b && Array.isArray(b.outfits)) {
    sets.push('outfits = ?');
    params.push(JSON.stringify(normalizeOutfits(b.outfits)));
  }
  if ('appearanceMeta' in b && b.appearanceMeta && typeof b.appearanceMeta === 'object') {
    const mergedMeta = normalizeAppearanceMeta({
      ...current.appearanceMeta,
      ...(b.appearanceMeta as Record<string, unknown>),
      seasonalOutfits: {
        ...current.appearanceMeta.seasonalOutfits,
        ...((b.appearanceMeta as Record<string, unknown>).seasonalOutfits as Record<string, unknown> | undefined),
      },
    });
    sets.push('appearance_meta = ?');
    params.push(JSON.stringify(mergedMeta));
  }
  if ('voiceSettings' in b && b.voiceSettings && typeof b.voiceSettings === 'object') {
    sets.push('voice_settings = ?');
    params.push(JSON.stringify(normalizeVoiceSettings({ ...current.voiceSettings, ...(b.voiceSettings as Record<string, unknown>) })));
  }
  if (sets.length === 0) return res.json(enrichCharacter(current, userId));
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE characters SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return res.json(enrichCharacter(characterRow(id)!, userId));
});

api.delete('/characters/:id', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  if (row.owner_id !== userId) {
    if (!row.is_public) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
    return res.status(403).json({ error: '기본 제공 캐릭터는 삭제할 수 없습니다.' });
  }
  db.prepare('DELETE FROM characters WHERE id = ?').run(id);
  return res.json({ ok: true, id });
});

api.post('/characters/:id/duplicate', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const src = characterRow(id);
  if (!src || !characterAccessible(userId, src)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const world = worldRowByIdOrSlug(src.worldId);
  if (!world || (!worldAccessible(world, userId) && src.ownerId !== userId)) {
    return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  }
  const newId = uid('char');
  const now = nowIso();
  const copyName = `${src.name} (복제)`.slice(0, 30);
  db.prepare(
    `INSERT INTO characters(
      id, world_id, owner_id, share_code, name, age, gender, appearance, personality, speech_style, voice,
      occupation, family, background, hobbies, likes_dislikes, world_setting, player_relation,
      tagline, tags, greeting, color, image_url, expressions, outfits, appearance_meta, voice_settings,
      popularity, recommend_score, is_public, is_favorite, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 50, 0, 0, ?, ?)`,
  ).run(
    newId,
    src.worldId,
    userId,
    uniqueShareCode(),
    copyName,
    src.age,
    src.gender,
    src.appearance,
    src.personality,
    src.speechStyle,
    src.voice,
    src.occupation,
    src.family,
    src.background,
    src.hobbies,
    src.likesDislikes,
    src.worldSetting,
    src.playerRelation,
    src.tagline,
    JSON.stringify(src.tags),
    src.greeting,
    src.color,
    src.imageUrl,
    JSON.stringify(src.expressions),
    JSON.stringify(src.outfits),
    JSON.stringify(src.appearanceMeta),
    JSON.stringify(src.voiceSettings),
    now,
    now,
  );
  resetEmotionState(userId, newId, {});
  /* 내 기억만 복제 (다른 사용자 기억은 절대 복사되지 않음) */
  const myMemories = listMemories(id, userId);
  for (const m of myMemories) {
    insertMemory({
      userId,
      characterId: newId,
      worldId: src.worldId,
      type: m.type,
      content: m.content,
      keywords: m.keywords,
      importance: m.importance,
      pinned: m.pinned,
      locked: m.locked,
      accessScope: m.accessScope,
      conflictFlag: m.conflictFlag,
    });
  }
  return res.status(201).json(enrichCharacter(characterRow(newId)!, userId));
});

api.post('/characters/:id/favorite', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const ch = characterRow(id);
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  toggleFavoriteFor(userId, id);
  return res.json(enrichCharacter(ch, userId));
});

/* ────────────────────────────────────────────────────────────
 * 감정 (사용자별 × 캐릭터별 격리)
 * ──────────────────────────────────────────────────────────── */
api.get('/characters/:id/emotions', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  return res.json(getEmotionState(userId, ch.id));
});

api.patch('/characters/:id/emotions', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const b = (req.body ?? {}) as { values?: Partial<Record<EmotionKey, number>>; reset?: boolean };
  if (b.reset) return res.json(resetEmotionState(userId, ch.id));
  const current = getEmotionState(userId, ch.id);
  const next = { ...current.values };
  if (b.values) {
    for (const k of EMOTIONS) {
      if (typeof b.values[k] === 'number') next[k] = Math.max(0, Math.min(100, Math.round(b.values[k] as number)));
    }
  }
  return res.json(saveEmotionState(userId, ch.id, next, current.baseline, current.lastTrigger));
});

/* ────────────────────────────────────────────────────────────
 * 기억 (7종 · 사용자별 소유)
 * ──────────────────────────────────────────────────────────── */
api.get('/characters/:id/memories', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const { type, q } = req.query as { type?: string; q?: string };
  const all = listMemories(ch.id, userId);
  let list: Memory[] = all;
  if (type && type !== 'all' && (MEMORY_TYPE_META as Record<string, unknown>)[type]) {
    list = list.filter((m) => m.type === type);
  }
  const modeParam = String((req.query as { mode?: string }).mode ?? 'hybrid');
  const mode: RetrievalMode = (RETRIEVAL_MODES as readonly string[]).includes(modeParam) ? (modeParam as RetrievalMode) : 'hybrid';
  if (q && q.trim()) {
    list = searchMemories(list, q.trim(), { limit: 200, mode }).filter(isRelevantHit);
  }
  const payload: MemoryListResponse = { memories: list, counts: countsByType(all) };
  return res.json(payload);
});

api.get('/characters/:id/memories/search', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const q = String((req.query as { q?: string }).q ?? '').trim();
  const modeParam = String((req.query as { mode?: string }).mode ?? 'hybrid');
  const mode: RetrievalMode = (RETRIEVAL_MODES as readonly string[]).includes(modeParam) ? (modeParam as RetrievalMode) : 'hybrid';
  const all = listMemories(ch.id, userId);
  const hits = searchMemories(all, q, { limit: 10, mode }).map((m) => ({ ...m, score_breakdown: m.scoreBreakdown }));
  const weights = weightsForRetrievalMode(mode);
  const payload: MemorySearchResponse = {
    query: q,
    retrieval_mode: mode,
    hits,
    pipeline: {
      candidateCount: all.length,
      weights,
      steps: [
        `1. 후보 기억 ${all.length}개 로드 (사용자 ${userId} · 캐릭터 ${ch.id} · 세계관 ${ch.worldId} 격리)`,
        mode === 'keyword'
          ? '2. [키워드 모드] 조사 제거 단어 + 한글 2-gram 겹침 점수 계산'
          : `2. [${mode === 'embedding' ? '로컬 임베딩' : '하이브리드'} 모드] 조사 제거 단어 + 한글 2-gram + BM25(TF-IDF 포화) + 로컬 해시/n-gram 임베딩 코사인 유사도 계산`,
        mode === 'keyword'
          ? '3. 키워드 45% + 중요도 30% + 최근성 14일 반감 15% + 접근 빈도 5% + 고정 5% 가중 합산'
          : mode === 'embedding'
            ? '3. 임베딩 50% + BM25 15% + 키워드 10% + 중요도 13% + 최근성 7% + 빈도 3% + 고정 2% 가중 합산'
            : '3. 키워드 25% + BM25 20% + 임베딩 15% + 중요도 20% + 최근성 10% + 빈도 5% + 고정 5% 가중 합산',
        '4. 비밀(secret) 기억은 키워드 겹침 0.35 미만이면 제외',
        '5. 상위 K개 반환 + retrieval_mode · score_breakdown 첨부',
      ],
    },
  };
  return res.json(payload);
});

api.post('/characters/:id/memories', (req, res) => {
  const userId = getUserId(req);
  const ch = characterRow(String(req.params.id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const b = (req.body ?? {}) as {
    type?: string;
    content?: string;
    keywords?: string[];
    importance?: number;
    pinned?: boolean;
    locked?: boolean;
    accessScope?: string;
    sharedWith?: string[];
    conversationId?: string;
  };
  const type = b.type as MemoryType;
  if (!type || !(type in MEMORY_TYPE_META)) return res.status(400).json({ error: '올바른 기억 종류(7종)가 아닙니다.' });
  const content = String(b.content ?? '').trim();
  if (!content) return res.status(400).json({ error: '기억 내용을 입력해 주세요.' });
  if (content.length > 500) return res.status(400).json({ error: '기억 내용은 500자 이하로 입력해 주세요.' });
  const scope =
    b.accessScope && ['character', 'shared', 'secret'].includes(b.accessScope) ? (b.accessScope as MemoryAccessScope) : undefined;
  const created = insertMemory({
    userId,
    characterId: ch.id,
    worldId: ch.worldId,
    conversationId: b.conversationId ?? null,
    type,
    content,
    keywords: b.keywords,
    importance: typeof b.importance === 'number' ? b.importance : undefined,
    pinned: !!b.pinned,
    locked: !!b.locked,
    accessScope: scope,
  });
  let out = created;
  if (Array.isArray(b.sharedWith) && b.sharedWith.length > 0) {
    try {
      out = updateMemorySharedWith(userId, created.id, b.sharedWith);
    } catch (err) {
      const e = err as Error & { status?: number };
      return res.status(e.status ?? 400).json({ error: e.message });
    }
  }
  return res.status(201).json(out);
});

/* ── 6단계: 기억 타임라인 · 충돌 검토 · 내보내기 (반드시 /memories/:id 앞에 등록) ── */
api.get('/memories/export', (req, res) => {
  const userId = getUserId(req);
  const payload: MemoryExportPayload = buildMemoryExport(userId);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="ongi-memories-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  return res.json(payload);
});

api.get('/memories/timeline', (req, res) => {
  const userId = getUserId(req);
  const characterId = String((req.query as { characterId?: string }).characterId ?? '').trim();
  if (!characterId) return res.status(400).json({ error: 'characterId가 필요합니다.' });
  const ch = characterRow(characterId);
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const payload: MemoryTimelineResponse = buildTimeline(ch.id, userId);
  return res.json(payload);
});

api.get('/memories/conflicts', (req, res) => {
  const userId = getUserId(req);
  const { characterId, status } = req.query as { characterId?: string; status?: string };
  if (characterId) {
    const ch = characterRow(characterId);
    if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  }
  const st = status === 'all' || status === 'resolved' || status === 'open' ? status : 'all';
  const payload: MemoryConflictListResponse = listConflictsForUser(userId, characterId, st);
  return res.json(payload);
});

api.post('/memories/conflicts/:id/resolve', (req, res) => {
  const userId = getUserId(req);
  const action = String((req.body ?? {}).action ?? '');
  if (!['keep_old', 'replace', 'merge'].includes(action)) {
    return res.status(400).json({ error: 'action 은 keep_old | replace | merge 중 하나여야 합니다.' });
  }
  try {
    const payload: MemoryConflictResolveResponse = resolveConflict(
      String(req.params.id),
      userId,
      action as MemoryConflictAction,
    );
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

function ownedMemory(req: Req, res: Res): Memory | null {
  const userId = getUserId(req);
  const m = getMemory(String(req.params.id));
  if (!m || m.userId !== userId) {
    res.status(404).json({ error: '기억을 찾을 수 없습니다.' });
    return null;
  }
  const ch = characterRow(m.characterId);
  if (!ch || !characterAccessible(userId, ch)) {
    res.status(404).json({ error: '기억을 찾을 수 없습니다.' });
    return null;
  }
  return m;
}

api.get('/memories/:id', (req, res) => {
  const m = ownedMemory(req, res);
  if (!m) return;
  return res.json(m);
});

api.patch('/memories/:id', (req, res) => {
  const userId = getUserId(req);
  const m = ownedMemory(req, res);
  if (!m) return;
  const id = m.id;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if ('content' in b && String(b.content).trim()) {
    sets.push('content = ?');
    params.push(String(b.content).trim().slice(0, 500));
  }
  if ('type' in b && typeof b.type === 'string' && b.type in MEMORY_TYPE_META) {
    sets.push('type = ?');
    params.push(b.type);
  }
  if ('keywords' in b && Array.isArray(b.keywords)) {
    sets.push('keywords = ?');
    params.push(JSON.stringify(b.keywords.map(String).slice(0, 10)));
  }
  if ('importance' in b && typeof b.importance === 'number') {
    sets.push('importance = ?');
    params.push(Math.max(0, Math.min(100, Math.round(b.importance))));
  }
  for (const flag of ['pinned', 'locked', 'conflictFlag'] as const) {
    if (flag in b) {
      const col = flag === 'conflictFlag' ? 'conflict_flag' : flag;
      sets.push(`${col} = ?`);
      params.push(b[flag] ? 1 : 0);
    }
  }
  if ('accessScope' in b && ['character', 'shared', 'secret'].includes(String(b.accessScope))) {
    sets.push('access_scope = ?');
    params.push(String(b.accessScope));
  }
  if (sets.length > 0) {
    sets.push('updated_at = ?');
    params.push(nowIso(), id);
    db.prepare(`UPDATE memories SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }
  /* 7단계: 비밀 공유 허용 목록(shared_with) — 같은 세계관 캐릭터에게만 명시 공유 */
  if ('sharedWith' in b) {
    try {
      updateMemorySharedWith(userId, id, b.sharedWith);
    } catch (err) {
      const e = err as Error & { status?: number };
      return res.status(e.status ?? 400).json({ error: e.message });
    }
  }
  return res.json(getMemory(id));
});

api.post('/memories/:id/share', (req, res) => {
  const m = ownedMemory(req, res);
  if (!m) return;
  const b = (req.body ?? {}) as { characterIds?: unknown; sharedWith?: unknown };
  try {
    const updated = updateMemorySharedWith(userIdFromBodyReq(req), m.id, b.characterIds ?? b.sharedWith ?? []);
    return res.json(updated);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

function userIdFromBodyReq(req: Req): string {
  return getUserId(req);
}

api.delete('/memories/:id', (req, res) => {
  const m = ownedMemory(req, res);
  if (!m) return;
  if (m.locked) return res.status(409).json({ error: '잠긴 기억은 삭제할 수 없습니다. 먼저 잠금을 해제해 주세요.' });
  db.prepare('DELETE FROM memories WHERE id = ?').run(m.id);
  return res.json({ ok: true, id: m.id });
});

/* ────────────────────────────────────────────────────────────
 * 대화 / 메시지 (사용자별 격리)
 * ──────────────────────────────────────────────────────────── */
api.get('/conversations', wrap(async (req, res) => {
  const payload: ConversationListResponse = await listConversations(getUserId(req));
  return res.json(payload);
}));

api.post('/conversations', (req, res) => {
  const b = (req.body ?? {}) as { characterId?: string; fresh?: boolean; mode?: Conversation['mode']; title?: string };
  const characterId = String(b.characterId ?? '');
  if (!characterId) return res.status(400).json({ error: 'characterId가 필요합니다.' });
  try {
    const conv: Conversation = createConversation(getUserId(req), characterId, {
      fresh: !!b.fresh,
      mode: b.mode,
      title: b.title,
    });
    return res.status(201).json(conv);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* ── 5단계: 대화 세션 관리 (제목·모드·길이·말투·핀·아카이브·삭제) ── */
api.patch('/conversations/:id', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const updated = updateConversation(String(req.params.id), getUserId(req), {
      title: b.title === undefined ? undefined : String(b.title),
      mode: b.mode as Conversation['mode'] | undefined,
      replyLength: b.replyLength as Conversation['replyLength'] | undefined,
      formalityMode: b.formalityMode as Conversation['formalityMode'] | undefined,
      pinned: b.pinned === undefined ? undefined : !!b.pinned,
      archived: b.archived === undefined ? undefined : !!b.archived,
    });
    return res.json(updated);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.delete('/conversations/:id', (req, res) => {
  try {
    return res.json(deleteConversation(String(req.params.id), getUserId(req)));
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.post('/conversations/:id/regenerate', wrap(async (req, res) => {
  const b = (req.body ?? {}) as { messageId?: string };
  try {
    const payload: RegenerateResponse = await regenerateReply(
      String(req.params.id),
      getUserId(req),
      b.messageId ? String(b.messageId) : undefined,
    );
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

api.post('/conversations/:id/undo', (req, res) => {
  const b = (req.body ?? {}) as { messageId?: string };
  const messageId = String(b.messageId ?? '');
  if (!messageId) return res.status(400).json({ error: 'messageId가 필요합니다.' });
  try {
    const payload: UndoResponse = undoFromMessage(String(req.params.id), getUserId(req), messageId);
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

api.post('/conversations/:id/messages/:messageId/edit', wrap(async (req, res) => {
  const b = (req.body ?? {}) as { content?: string; actionText?: string };
  try {
    const payload: SendMessageResponse = await editFromMessage(
      String(req.params.id),
      getUserId(req),
      String(req.params.messageId),
      { content: String(b.content ?? ''), actionText: String(b.actionText ?? '') },
    );
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

api.post('/conversations/:id/messages/:messageId/branch', (req, res) => {
  try {
    const payload: BranchResponse = branchFromMessage(
      String(req.params.id),
      getUserId(req),
      String(req.params.messageId),
    );
    return res.status(201).json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

/* ── 6단계: 지금 요약하기 (수동 대화 요약) ── */
api.post('/conversations/:id/summarize', wrap(async (req, res) => {
  try {
    const payload: SummarizeResponse = await summarizeConversation(String(req.params.id), getUserId(req));
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

/* ── 5단계: SSE 청크 스트리밍 엔드포인트 (외부 LLM 어댑터 스트리밍 대비 + 로컬 타이핑 효과) ── */
api.post('/conversations/:id/messages/stream', wrap(async (req, res) => {
  const b = (req.body ?? {}) as { content?: string; actionText?: string };
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const payload: SendMessageResponse = await sendMessage(String(req.params.id), getUserId(req), {
      content: String(b.content ?? ''),
      actionText: String(b.actionText ?? ''),
    });
    send('accepted', { conversationId: payload.conversation.id, userMessage: payload.userMessage });
    const chunks: { kind: 'action' | 'thought' | 'content'; text: string }[] = [];
    const pushChunks = (kind: 'action' | 'thought' | 'content', text: string) => {
      const chars = Array.from(text);
      const size = kind === 'content' ? 3 : 4;
      for (let i = 0; i < chars.length; i += size) {
        chunks.push({ kind, text: chars.slice(i, i + size).join('') });
      }
    };
    pushChunks('action', payload.reply.actionText);
    pushChunks('thought', payload.reply.thought);
    pushChunks('content', payload.reply.content);
    /* 로컬 엔진은 계산이 즉시 끝나므로 청크를 조금씩 흘려 타이핑 효과를 낸다 */
    for (const c of chunks) {
      send('chunk', c);
      await sleep(payload.reply.engine === 'local' ? 14 : 8);
    }
    send('done', payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    send('error', { error: e.message, status: e.status ?? 400 });
  }
  res.end();
}));

api.get('/conversations/:id', wrap(async (req, res) => {
  try {
    const detail = await getConversationDetail(String(req.params.id), getUserId(req));
    return res.json(detail);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

api.post('/conversations/:id/messages', wrap(async (req, res) => {
  const b = (req.body ?? {}) as { content?: string; actionText?: string };
  try {
    const payload: SendMessageResponse = await sendMessage(String(req.params.id), getUserId(req), {
      content: String(b.content ?? ''),
      actionText: String(b.actionText ?? ''),
    });
    return res.json(payload);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
}));

api.post('/conversations/:id/read', (req, res) => {
  const userId = getUserId(req);
  const conv = getConversationRow(String(req.params.id));
  if (!conv) return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
  if (conv.userId !== userId) return res.status(403).json({ error: '이 대화에 접근할 수 없습니다.' });
  const updated = markConversationRead(conv.id, userId);
  if (!updated) return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
  return res.json(updated);
});

/* ────────────────────────────────────────────────────────────
 * 스토리
 * ──────────────────────────────────────────────────────────── */
api.get('/stories', (req, res) => {
  const userId = getUserId(req);
  const { worldId, characterId } = req.query as { worldId?: string; characterId?: string };
  let sql = `SELECT s.*, c.name AS character_name FROM stories s JOIN characters c ON c.id = s.character_id
             WHERE (c.is_public = 1 OR c.owner_id = ?)`;
  const params: string[] = [userId];
  if (worldId) {
    const w = worldRowByIdOrSlug(worldId);
    if (!w || !worldAccessible(w, userId)) return res.json({ stories: [] });
    sql += ' AND s.world_id = ?';
    params.push(w.id);
  }
  if (characterId) {
    sql += ' AND s.character_id = ?';
    params.push(characterId);
  }
  sql += ' ORDER BY s.updated_at DESC';
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  return res.json({ stories: rows.map((r) => ({ ...rowToStory(r), characterName: String(r.character_name) })) });
});

api.post('/stories', (req, res) => {
  const b = (req.body ?? {}) as { characterId?: string; title?: string; premise?: string };
  const userId = getUserId(req);
  const ch = characterRow(String(b.characterId ?? ''));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const title = String(b.title ?? '').trim();
  if (!title) return res.status(400).json({ error: '스토리 제목을 입력해 주세요.' });
  const id = uid('story');
  const now = nowIso();
  db.prepare(
    `INSERT INTO stories(id, world_id, character_id, title, premise, status, current_chapter, branches, ending_state, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', 1, '[]', NULL, ?, ?)`,
  ).run(id, ch.worldId, ch.id, title.slice(0, 80), String(b.premise ?? '').slice(0, 500), now, now);
  return res.status(201).json({
    ...rowToStory(db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Record<string, unknown>),
    characterName: ch.name,
  });
});

api.patch('/stories/:id', (req, res) => {
  const userId = getUserId(req);
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '스토리를 찾을 수 없습니다.' });
  const ch = characterRow(String(row.character_id));
  if (!ch || !characterAccessible(userId, ch)) return res.status(404).json({ error: '스토리를 찾을 수 없습니다.' });
  if (ch.ownerId !== userId) {
    return res.status(403).json({ error: '기본 제공 캐릭터의 스토리는 수정할 수 없습니다.' });
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if (typeof b.currentChapter === 'number') {
    sets.push('current_chapter = ?');
    params.push(Math.max(1, Math.round(b.currentChapter)));
  }
  if (typeof b.status === 'string' && ['active', 'completed', 'paused'].includes(b.status)) {
    sets.push('status = ?');
    params.push(b.status);
  }
  if ('endingState' in b) {
    sets.push('ending_state = ?');
    params.push(b.endingState == null ? null : String(b.endingState));
  }
  if (Array.isArray(b.branches)) {
    sets.push('branches = ?');
    params.push(JSON.stringify(b.branches));
  }
  if (sets.length === 0) return res.json(rowToStory(row));
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE stories SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return res.json(rowToStory(db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Record<string, unknown>));
});

/* ────────────────────────────────────────────────────────────
 * 백업 / 복원 (JSON) — 현재 사용자 소유 데이터만 내보내고,
 * 복원도 현재 사용자의 데이터만 교체한다 (다른 계정 데이터 불가침)
 * ──────────────────────────────────────────────────────────── */
const BACKUP_TABLES = [
  'worlds',
  'characters',
  'memories',
  'emotion_states',
  'character_relations',
  'conversations',
  'messages',
  'world_events',
  'world_clock',
  'character_schedules',
  'stories',
  'favorites',
  'conversation_summaries',
  'memory_conflicts',
  'relation_events',
  'secret_reveals',
  'group_conversations',
  'group_members',
  'group_messages',
  'user_presence',
  'story_progress',
  'story_endings',
  'usage_logs',
  'engine_preferences',
  'safety_logs',
  'safety_settings',
  'safety_setting_history',
  'reports',
  'blocked_characters',
] as const;

api.get('/backup', (req, res) => {
  const userId = getUserId(req);
  const ownChars = db.prepare('SELECT id FROM characters WHERE owner_id = ?').all(userId) as { id: string }[];
  const ownCharIds = ownChars.map((c) => c.id);
  const ownWorlds = db.prepare('SELECT id FROM worlds WHERE created_by = ?').all(userId) as { id: string }[];
  const ownWorldIds = ownWorlds.map((w) => w.id);
  const ownConvs = db.prepare('SELECT id FROM conversations WHERE user_id = ?').all(userId) as { id: string }[];
  const ownConvIds = ownConvs.map((c) => c.id);
  const inList = (ids: string[]) => (ids.length ? ids.map(() => '?').join(',') : "''");

  const data: Record<string, unknown[]> = {};
  data.worlds = db.prepare(`SELECT * FROM worlds WHERE created_by = ?`).all(userId) as Record<string, unknown>[];
  data.characters = db.prepare(`SELECT * FROM characters WHERE owner_id = ?`).all(userId) as Record<string, unknown>[];
  data.memories = db.prepare(`SELECT * FROM memories WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  data.emotion_states = db.prepare(`SELECT * FROM emotion_states WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  data.character_relations = ownCharIds.length
    ? (db
        .prepare(
          `SELECT * FROM character_relations WHERE (user_id IS NULL OR user_id = ?)
             AND (from_character_id IN (${inList(ownCharIds)}) OR to_character_id IN (${inList(ownCharIds)}))`,
        )
        .all(userId, ...ownCharIds, ...ownCharIds) as Record<string, unknown>[])
    : [];
  data.conversations = db.prepare(`SELECT * FROM conversations WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  data.messages = ownConvIds.length
    ? (db.prepare(`SELECT * FROM messages WHERE conversation_id IN (${inList(ownConvIds)})`).all(...ownConvIds) as Record<string, unknown>[])
    : [];
  data.world_events = db.prepare(`SELECT * FROM world_events WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  data.world_clock = db.prepare('SELECT * FROM world_clock WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  const ownGroups = db.prepare('SELECT id FROM group_conversations WHERE user_id = ?').all(userId) as { id: string }[];
  const ownGroupIds = ownGroups.map((g) => g.id);
  data.relation_events = db.prepare('SELECT * FROM relation_events WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.secret_reveals = db.prepare('SELECT * FROM secret_reveals WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.group_conversations = db.prepare('SELECT * FROM group_conversations WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.group_members = ownGroupIds.length
    ? (db.prepare(`SELECT * FROM group_members WHERE group_id IN (${inList(ownGroupIds)})`).all(...ownGroupIds) as Record<string, unknown>[])
    : [];
  data.group_messages = ownGroupIds.length
    ? (db.prepare(`SELECT * FROM group_messages WHERE group_id IN (${inList(ownGroupIds)})`).all(...ownGroupIds) as Record<string, unknown>[])
    : [];
  data.user_presence = db.prepare('SELECT * FROM user_presence WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.character_schedules = ownCharIds.length
    ? (db
        .prepare(`SELECT * FROM character_schedules WHERE character_id IN (${inList(ownCharIds)})`)
        .all(...ownCharIds) as Record<string, unknown>[])
    : [];
  data.stories = ownCharIds.length
    ? (db.prepare(`SELECT * FROM stories WHERE character_id IN (${inList(ownCharIds)})`).all(...ownCharIds) as Record<string, unknown>[])
    : [];
  data.favorites = db.prepare(`SELECT * FROM favorites WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  data.conversation_summaries = db
    .prepare(`SELECT * FROM conversation_summaries WHERE user_id = ?`)
    .all(userId) as Record<string, unknown>[];
  data.memory_conflicts = db.prepare(`SELECT * FROM memory_conflicts WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
  /* 9~11단계: 스토리 진행/엔딩 · 사용량 · 안전/신고/차단도 내 계정 범위만 백업 */
  data.story_progress = db.prepare('SELECT * FROM story_progress WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.story_endings = db.prepare('SELECT * FROM story_endings WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.usage_logs = db.prepare('SELECT * FROM usage_logs WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.engine_preferences = db.prepare('SELECT * FROM engine_preferences WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.safety_logs = db.prepare('SELECT * FROM safety_logs WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.safety_settings = db.prepare('SELECT * FROM safety_settings WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.safety_setting_history = db.prepare('SELECT * FROM safety_setting_history WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.reports = db.prepare('SELECT * FROM reports WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  data.blocked_characters = db.prepare('SELECT * FROM blocked_characters WHERE user_id = ?').all(userId) as Record<string, unknown>[];

  const payload: BackupPayload = {
    format: 'ai-roleplay-backup',
    version: 1,
    exportedAt: nowIso(),
    data: data as unknown as BackupPayload['data'],
  };
  res.setHeader('Content-Disposition', `attachment; filename="ongi-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  return res.json(payload);
});

api.post('/backup/restore', (req, res) => {
  const userId = getUserId(req);
  if (isGuestReq(req)) {
    return res.status(403).json({ error: '백업 복원은 로그인 후 이용할 수 있어요.', code: 'LOGIN_REQUIRED' });
  }
  const body = (req.body ?? {}) as Partial<BackupPayload> & { data?: Record<string, unknown> };
  if (body.format !== 'ai-roleplay-backup' || !body.data || typeof body.data !== 'object') {
    return res.status(400).json({ error: '온기 백업 JSON 파일이 아닙니다. (format: ai-roleplay-backup 필요)' });
  }
  const data = body.data as Record<string, unknown>;
  if (!Array.isArray(data.worlds) || !Array.isArray(data.characters)) {
    return res.status(400).json({ error: '백업 파일에 worlds/characters 데이터가 없습니다.' });
  }
  const restored: Record<string, number> = {};
  try {
    transaction(() => {
      /* 1) 현재 사용자의 기존 데이터만 삭제 (다른 사용자 데이터는 보존) */
      db.prepare('DELETE FROM story_progress WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM story_endings WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM usage_logs WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM engine_preferences WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM safety_logs WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM safety_settings WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM safety_setting_history WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM reports WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM blocked_characters WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM group_messages WHERE group_id IN (SELECT id FROM group_conversations WHERE user_id = ?)').run(userId);
      db.prepare('DELETE FROM group_members WHERE group_id IN (SELECT id FROM group_conversations WHERE user_id = ?)').run(userId);
      db.prepare('DELETE FROM group_conversations WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM relation_events WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM secret_reveals WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM character_relations WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = ?)').run(userId);
      db.prepare('DELETE FROM conversation_summaries WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM memory_conflicts WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM conversations WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM memories WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM emotion_states WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM favorites WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM world_events WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM characters WHERE owner_id = ?').run(userId);
      db.prepare('DELETE FROM worlds WHERE created_by = ? AND is_builtin = 0').run(userId);

      const forceColumns: Record<string, Record<string, string>> = {
        worlds: { created_by: userId, is_builtin: '0' },
        characters: { owner_id: userId, is_favorite: '0' },
        memories: { user_id: userId },
        emotion_states: { user_id: userId },
        conversations: { user_id: userId },
        world_events: { user_id: userId },
        favorites: { user_id: userId },
        conversation_summaries: { user_id: userId },
        memory_conflicts: { user_id: userId },
        relation_events: { user_id: userId },
        secret_reveals: { user_id: userId },
        group_conversations: { user_id: userId },
        world_clock: { user_id: userId },
        user_presence: { user_id: userId },
        story_progress: { user_id: userId },
        story_endings: { user_id: userId },
        usage_logs: { user_id: userId },
        engine_preferences: { user_id: userId },
        safety_logs: { user_id: userId },
        safety_settings: { user_id: userId },
        safety_setting_history: { user_id: userId },
        reports: { user_id: userId },
        blocked_characters: { user_id: userId },
      };

      for (const t of BACKUP_TABLES) {
        const rows = Array.isArray(data[t]) ? (data[t] as Record<string, unknown>[]) : [];
        const cols = (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
        let n = 0;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const merged: Record<string, unknown> = { ...row, ...(forceColumns[t] ?? {}) };
          if (t === 'worlds') {
            /* 기본 세계관/다른 사용자의 세계관과 id·slug 충돌 시 건너뜀 */
            const conflict = db.prepare('SELECT 1 AS x FROM worlds WHERE id = ? OR slug = ?').get(String(merged.id), String(merged.slug));
            if (conflict) continue;
          }
          if (t === 'characters') {
            const w = db.prepare('SELECT 1 AS x FROM worlds WHERE id = ?').get(String(merged.world_id));
            if (!w) continue;
            /* 공유 코드 충돌 방지 */
            if (merged.share_code) {
              const sc = db.prepare('SELECT 1 AS x FROM characters WHERE share_code = ?').get(String(merged.share_code));
              if (sc) merged.share_code = uniqueShareCode();
            }
          }
          if (t === 'conversations' || t === 'memories' || t === 'emotion_states') {
            const chOk = db.prepare('SELECT 1 AS x FROM characters WHERE id = ?').get(String(merged.character_id));
            if (!chOk) continue;
          }
          if (t === 'character_relations') {
            const a = db.prepare('SELECT 1 AS x FROM characters WHERE id = ?').get(String(merged.from_character_id));
            const b2 = db.prepare('SELECT 1 AS x FROM characters WHERE id = ?').get(String(merged.to_character_id));
            if (!a || !b2) continue;
          }
          const useCols = cols.filter((c) => c in merged);
          if (useCols.length === 0) continue;
          const sql = `INSERT OR IGNORE INTO ${t}(${useCols.join(', ')}) VALUES (${useCols.map(() => '?').join(', ')})`;
          const vals = useCols.map((c) => {
            const v = merged[c];
            if (v === undefined || v === null) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            if (typeof v === 'number' || typeof v === 'string') return v;
            return JSON.stringify(v);
          });
          try {
            db.prepare(sql).run(...vals);
            n += 1;
          } catch {
            /* FK/제약 위반 행은 건너뜀 */
          }
        }
        restored[t] = n;
      }
    });
  } catch (err) {
    return res.status(400).json({ error: `복원 실패: ${(err as Error).message}` });
  }
  ensureLocalUser();
  const payload: BackupRestoreResponse = { ok: true, restored };
  return res.json(payload);
});

/* ────────────────────────────────────────────────────────────
 * 이미지 업로드 (검증 후 server/uploads/ 저장 — data: URL 직접 저장 안 함)
 * ──────────────────────────────────────────────────────────── */
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

api.post('/uploads/image', (req, res) => {
  const b = (req.body ?? {}) as { dataUrl?: string; filename?: string };
  const dataUrl = String(b.dataUrl ?? '');
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) {
    return res.status(400).json({ error: 'PNG · JPEG · WebP 이미지만 업로드할 수 있어요.' });
  }
  const mime = m[1] === 'image/jpg' ? 'image/jpeg' : (m[1] as 'image/png' | 'image/jpeg' | 'image/webp');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length === 0) return res.status(400).json({ error: '빈 이미지 파일입니다.' });
  if (buf.length > MAX_IMAGE_BYTES) {
    return res.status(413).json({
      error: `이미지는 ${(MAX_IMAGE_BYTES / 1024 / 1024).toFixed(1)}MB 이하만 업로드할 수 있어요.`,
    });
  }
  const valid =
    (mime === 'image/png' && buf.length > 8 && buf.subarray(0, 8).equals(PNG_SIG)) ||
    (mime === 'image/jpeg' && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (mime === 'image/webp' && buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP');
  if (!valid) {
    return res.status(400).json({ error: '이미지 파일 내용(매직 바이트)이 형식과 일치하지 않아요.' });
  }
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const filename = `${uid('img')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  /* 단독(Standalone) 모드: 서버 업로드 디렉터리가 없으므로 DataURL 로 DB 에 함께 저장한다 (용량 제한·매직바이트 검증은 동일) */
  const payload: ImageUploadResponse = IS_STANDALONE
    ? { url: `data:${mime};base64,${m[2]}`, mime, size: buf.length }
    : { url: `/uploads/${filename}`, mime, size: buf.length };
  return res.status(201).json(payload);
});

/* ────────────────────────────────────────────────────────────
 * 인증 (회원가입 / 로그인 / 내 정보 / 로그아웃 / 계정 변경)
 * ──────────────────────────────────────────────────────────── */
api.post('/auth/register', (req, res) => {
  const b = (req.body ?? {}) as { username?: string; password?: string; displayName?: string };
  const username = String(b.username ?? '').trim().toLowerCase();
  const password = String(b.password ?? '');
  const rawDisplay = String(b.displayName ?? '').trim();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ error: '아이디는 영문 소문자/숫자/밑줄 3~20자로 입력해 주세요.' });
  }
  if (password.length < 6) return res.status(400).json({ error: '비밀번호는 6자 이상이어야 합니다.' });
  if (password.length > 100) return res.status(400).json({ error: '비밀번호는 100자 이하로 입력해 주세요.' });
  if (rawDisplay.length > 20) return res.status(400).json({ error: '닉네임은 20자 이하로 입력해 주세요.' });
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
  const id = uid('user');
  const salt = crypto.randomBytes(16).toString('hex');
  const now = nowIso();
  const displayName = rawDisplay || username;
  db.prepare(
    `INSERT INTO users(id, username, display_name, password_hash, password_salt, is_guest, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(id, username, displayName, scryptHash(password, salt), salt, now);
  const token = createSession(id);
  return res.status(201).json({
    token,
    user: { id, username, displayName, createdAt: now, isGuest: false },
  });
});

api.post('/auth/login', (req, res) => {
  const b = (req.body ?? {}) as { username?: string; password?: string };
  const username = String(b.username ?? '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as Record<string, unknown> | undefined;
  if (!row) return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  if (String(row.id) === LOCAL_USER_ID) {
    return res.status(401).json({ error: '로컬 게스트 계정은 직접 로그인할 수 없어요. 회원가입 후 이용해 주세요.' });
  }
  const hash = scryptHash(String(b.password ?? ''), String(row.password_salt));
  if (!safeEqual(hash, String(row.password_hash))) {
    return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }
  const token = createSession(String(row.id));
  const user = rowToUser(row);
  return res.json({ token, user });
});

api.get('/auth/me', (req, res) => {
  const user = currentUser(req);
  const payload: AuthMeResponse = {
    ...user,
    isGuest: user.isGuest,
    stats: userStats(user.id),
  };
  return res.json(payload);
});

api.patch('/auth/me', (req, res) => {
  if (isGuestReq(req)) {
    return res.status(403).json({ error: '닉네임 변경은 로그인 후 이용할 수 있어요.', code: 'LOGIN_REQUIRED' });
  }
  const b = (req.body ?? {}) as { displayName?: string };
  const displayName = String(b.displayName ?? '').trim();
  if (displayName.length < 1) return res.status(400).json({ error: '닉네임을 입력해 주세요.' });
  if (displayName.length > 20) return res.status(400).json({ error: '닉네임은 20자 이하로 입력해 주세요.' });
  const userId = getUserId(req);
  db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, userId);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
  const user = rowToUser(row);
  const payload: AuthMeResponse = { ...user, isGuest: false, stats: userStats(userId) };
  return res.json(payload);
});

api.post('/auth/password', (req, res) => {
  if (isGuestReq(req)) {
    return res.status(403).json({ error: '비밀번호 변경은 로그인 후 이용할 수 있어요.', code: 'LOGIN_REQUIRED' });
  }
  const b = (req.body ?? {}) as { currentPassword?: string; newPassword?: string };
  const userId = getUserId(req);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  const currentHash = scryptHash(String(b.currentPassword ?? ''), String(row.password_salt));
  if (!safeEqual(currentHash, String(row.password_hash))) {
    return res.status(401).json({ error: '현재 비밀번호가 올바르지 않습니다.' });
  }
  const newPassword = String(b.newPassword ?? '');
  if (newPassword.length < 6) return res.status(400).json({ error: '새 비밀번호는 6자 이상이어야 합니다.' });
  if (newPassword.length > 100) return res.status(400).json({ error: '새 비밀번호는 100자 이하로 입력해 주세요.' });
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(scryptHash(newPassword, salt), salt, userId);
  /* 현재 세션을 제외한 다른 기기의 세션은 무효화 */
  if (req.auth?.token) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, req.auth.token);
  }
  return res.json({ ok: true });
});

api.post('/auth/logout', (req, res) => {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(header.slice(7).trim());
  }
  return res.json({ ok: true });
});

/* 공통 에러 핸들러 (index.ts 에서 등록) */
export function apiErrorHandler(err: unknown, _req: Req, res: Res, _next: Next): void {
  const e = err as Error & { status?: number };
  console.error('[api] error:', e);
  if (res.headersSent) return;
  res.status(e.status ?? 500).json({ error: e.status ? e.message : '서버 내부 오류가 발생했습니다.', detail: e.message });
}
