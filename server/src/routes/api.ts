import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import {
  EMOTION_META,
  EMOTIONS,
  MEMORY_SEARCH_WEIGHTS,
  MEMORY_TYPE_META,
  WORLD_PRESETS,
  type BackupPayload,
  type BackupRestoreResponse,
  type Character,
  type CharacterCreateRequest,
  type CharacterDraft,
  type CharacterDraftRequest,
  type CharacterListResponse,
  type CharacterRelation,
  type CharacterSchedule,
  type Conversation,
  type ConversationListResponse,
  type EmotionKey,
  type EmotionStateRow,
  type Memory,
  type MemoryAccessScope,
  type MemoryListResponse,
  type MemorySearchResponse,
  type MemoryType,
  type Message,
  type SendMessageResponse,
  type Story,
  type World,
  type WorldDetailResponse,
  type WorldEvent,
  type WorldListResponse,
} from '@ai-roleplay/shared';
import { db, transaction, countRows } from '../db.js';
import { LOCAL_USER_ID } from '../config.js';
import {
  memoryToBrief,
  rowToCharacter,
  rowToClock,
  rowToConversation,
  rowToEmotionState,
  rowToEvent,
  rowToMemory,
  rowToRelation,
  rowToSchedule,
  rowToStory,
  rowToWorld,
} from '../mappers.js';
import {
  advanceClock,
  getClock,
  getConversationRow,
  getWorldEvents,
  listWorlds,
  setClock,
  tickClock,
  worldRowByIdOrSlug,
} from '../services/store.js';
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
  characterRow,
  createConversation,
  getConversationDetail,
  listConversations,
  markConversationRead,
  sendMessage,
  worldOf,
} from '../services/chat.js';
import { getAIMeta, getProvider } from '../ai/provider.js';
import { searchMemories } from '../ai/memory.js';
import { dominantEmotion, topEmotions } from '../ai/emotion.js';
import { extractKeywords } from '../ai/text.js';
import { nowIso, randomToken, scryptHash, uid } from '../util.js';

export const api = Router();

type Req = Request;
type Res = Response;
type Next = NextFunction;
type AsyncHandler = (req: Req, res: Res, next: Next) => Promise<unknown>;

function wrap(fn: AsyncHandler) {
  return (req: Req, res: Res, next: Next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/* ── 인증(3단계 대비): Authorization Bearer 세션 토큰이 있으면 해당 사용자, 없으면 로컬 사용자 ── */
function getUserId(req: Req): string {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token) as
      | { user_id: string; expires_at: string }
      | undefined;
    if (row && Date.parse(row.expires_at) > Date.now()) return row.user_id;
  }
  return LOCAL_USER_ID;
}

export function ensureLocalUser(): void {
  const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(LOCAL_USER_ID);
  if (!exists) {
    const salt = 'zeta-local-salt';
    db.prepare(
      `INSERT INTO users(id, username, display_name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(LOCAL_USER_ID, 'hanseok', '한석', scryptHash('local-demo', salt), salt, nowIso());
  }
}

/* ────────────────────────────────────────────────────────────
 * 메타 / 헬스
 * ──────────────────────────────────────────────────────────── */
api.get('/health', (_req, res) => {
  res.json({ ok: true, db: 'sqlite', engine: getAIMeta() });
});

api.get('/meta', (_req, res) => {
  res.json({
    engine: getAIMeta(),
    stats: {
      worlds: countRows('worlds'),
      characters: countRows('characters'),
      memories: countRows('memories'),
      conversations: countRows('conversations'),
      messages: countRows('messages'),
      stories: countRows('stories'),
    },
  });
});

/* ────────────────────────────────────────────────────────────
 * 세계관 / 시계 / 사건
 * ──────────────────────────────────────────────────────────── */
function worldWithCount(w: World): World {
  const c = db.prepare('SELECT COUNT(*) AS c FROM characters WHERE world_id = ?').get(w.id) as { c: number };
  return { ...w, characterCount: Number(c.c) };
}

api.get('/worlds', (_req, res) => {
  const payload: WorldListResponse = { worlds: listWorlds().map(worldWithCount) };
  res.json(payload);
});

api.post('/worlds', (req, res) => {
  const b = (req.body ?? {}) as { name?: string; emoji?: string; accent?: string; tagline?: string; description?: string };
  const name = String(b.name ?? '').trim();
  if (!name) return res.status(400).json({ error: '세계관 이름을 입력해 주세요.' });
  const id = uid('world');
  const slug = `custom-${id.slice(-6)}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO worlds(id, slug, name, emoji, accent, tagline, description, is_builtin, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    id,
    slug,
    name.slice(0, 40),
    String(b.emoji ?? '✨').slice(0, 4),
    String(b.accent ?? '#C084FC').slice(0, 16),
    String(b.tagline ?? '').slice(0, 80),
    String(b.description ?? '').slice(0, 300),
    getUserId(req),
    now,
  );
  db.prepare(`INSERT INTO world_clock(world_id, mode, time_scale, current_time, last_tick_at) VALUES (?, 'realtime', 1, ?, ?)`).run(
    id,
    now,
    now,
  );
  const row = db.prepare('SELECT * FROM worlds WHERE id = ?').get(id);
  return res.status(201).json(worldWithCount(rowToWorld(row as Record<string, unknown>)));
});

api.get('/worlds/:idOrSlug', wrap(async (req, res) => {
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const clock = tickClock(world.id);
  const charRows = db.prepare('SELECT * FROM characters WHERE world_id = ? ORDER BY recommend_score DESC').all(world.id) as Record<string, unknown>[];
  const characters: Character[] = charRows.map(rowToCharacter);
  const events: WorldEvent[] = getWorldEvents(world.id, 40);
  const schRows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM character_schedules s JOIN characters c ON c.id = s.character_id
       WHERE s.world_id = ? ORDER BY c.name, s.time_start`,
    )
    .all(world.id) as Record<string, unknown>[];
  const schedules: (CharacterSchedule & { characterName: string })[] = schRows.map((r) => ({
    ...rowToSchedule(r),
    characterName: String(r.character_name),
  }));
  const storyRows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM stories s JOIN characters c ON c.id = s.character_id
       WHERE s.world_id = ? ORDER BY s.updated_at DESC`,
    )
    .all(world.id) as Record<string, unknown>[];
  const stories: Story[] = storyRows.map((r) => ({ ...rowToStory(r), characterName: String(r.character_name) }));
  const payload: WorldDetailResponse = { world: worldWithCount(world), clock, characters, events, schedules, stories };
  return res.json(payload);
}));

api.patch('/worlds/:idOrSlug/clock', (req, res) => {
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const b = (req.body ?? {}) as { mode?: 'realtime' | 'fast' | 'paused'; timeScale?: number };
  const clock = setClock(world.id, b);
  return res.json(clock);
});

api.post('/worlds/:idOrSlug/clock/advance', (req, res) => {
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  const hours = Math.max(-720, Math.min(720, Number((req.body ?? {}).hours ?? 1)));
  const clock = advanceClock(world.id, hours);
  const label = hours >= 0 ? `+${hours}시간` : `${hours}시간`;
  db.prepare(
    `INSERT INTO world_events(id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
     VALUES (?, ?, NULL, NULL, 'world_event', ?, ?, ?, 1)`,
  ).run(uid('evt'), world.id, `세계 시간 진행 (${label})`, `${world.name}의 세계 시계가 ${label} 진행되었다.`, nowIso());
  return res.json(clock);
});

api.get('/worlds/:idOrSlug/events', (req, res) => {
  const world = worldRowByIdOrSlug(String(req.params.idOrSlug));
  if (!world) return res.status(404).json({ error: '세계관을 찾을 수 없습니다.' });
  return res.json({ events: getWorldEvents(world.id, 60) });
});

api.post('/events/:id/ack', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM world_events WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: '사건을 찾을 수 없습니다.' });
  db.prepare('UPDATE world_events SET acknowledged = 1 WHERE id = ?').run(id);
  return res.json(rowToEvent(db.prepare('SELECT * FROM world_events WHERE id = ?').get(id) as Record<string, unknown>));
});

/* ────────────────────────────────────────────────────────────
 * 캐릭터
 * ──────────────────────────────────────────────────────────── */
function enrichCharacter(c: Character): Character {
  const worldRow = db.prepare('SELECT * FROM worlds WHERE id = ?').get(c.worldId);
  const memories = listMemories(c.id);
  const counts = countsByType(memories);
  const emoRow = db.prepare('SELECT * FROM emotion_states WHERE character_id = ?').get(c.id);
  let topEmotion: Character['topEmotion'];
  if (emoRow) {
    const es = rowToEmotionState(emoRow as Record<string, unknown>);
    const dom = dominantEmotion(es.values);
    topEmotion = { ...EMOTION_META[dom.key], value: dom.value };
  }
  const w = worldRow ? rowToWorld(worldRow as Record<string, unknown>) : undefined;
  return {
    ...c,
    world: w ? { id: w.id, slug: w.slug, name: w.name, emoji: w.emoji, accent: w.accent, tagline: w.tagline } : undefined,
    memoryCounts: counts,
    topEmotion,
  };
}

api.get('/characters', (req, res) => {
  const { world, q, sort, favorite } = req.query as Record<string, string | undefined>;
  let sql = 'SELECT * FROM characters WHERE is_public = 1';
  const params: (string | number)[] = [];
  if (world && world !== 'all') {
    const w = worldRowByIdOrSlug(world);
    if (!w) return res.json({ characters: [], total: 0 } satisfies CharacterListResponse);
    sql += ' AND world_id = ?';
    params.push(w.id);
  }
  if (favorite === '1' || favorite === 'true') sql += ' AND is_favorite = 1';
  if (sort === 'popular') sql += ' ORDER BY popularity DESC, recommend_score DESC';
  else if (sort === 'recent') sql += ' ORDER BY created_at DESC';
  else sql += ' ORDER BY recommend_score DESC, popularity DESC';
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  let list = rows.map((r) => enrichCharacter(rowToCharacter(r)));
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
  const draft: CharacterDraft = await provider.draftCharacter(description.slice(0, 500), b.worldSlug);
  return res.json(draft);
}));

api.get('/characters/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  const ch = characterRow(id);
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const world = worldOf(ch);
  const clock = tickClock(world.id);
  const emotions = getEmotionState(ch.id);
  const relRows = db
    .prepare('SELECT * FROM character_relations WHERE from_character_id = ? OR to_character_id = ? ORDER BY updated_at DESC')
    .all(ch.id, ch.id) as Record<string, unknown>[];
  const relations: CharacterRelation[] = relRows.map((r) => {
    const rel = rowToRelation(r);
    const from = characterRow(rel.fromCharacterId);
    const to = characterRow(rel.toCharacterId);
    return { ...rel, fromName: from?.name, toName: to?.name };
  });
  const memories = listMemories(ch.id);
  const storyRows = db
    .prepare('SELECT * FROM stories WHERE character_id = ? ORDER BY updated_at DESC')
    .all(ch.id) as Record<string, unknown>[];
  const stories: Story[] = storyRows.map((r) => ({ ...rowToStory(r), characterName: ch.name }));
  const schRows = db.prepare('SELECT * FROM character_schedules WHERE character_id = ? ORDER BY time_start').all(ch.id) as Record<string, unknown>[];
  const convRows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? AND character_id = ? ORDER BY last_message_at DESC')
    .all(getUserId(req), ch.id) as Record<string, unknown>[];
  return res.json({
    character: enrichCharacter(ch),
    world: worldWithCount(world),
    emotions,
    relations,
    memories,
    memoryCounts: countsByType(memories),
    stories,
    schedules: schRows.map(rowToSchedule),
    conversations: convRows.map(rowToConversation),
    clock,
  });
}));

const CHARACTER_EDITABLE: Record<string, string> = {
  name: 'name',
  age: 'age',
  gender: 'gender',
  appearance: 'appearance',
  personality: 'personality',
  speechStyle: 'speech_style',
  voice: 'voice',
  occupation: 'occupation',
  family: 'family',
  background: 'background',
  hobbies: 'hobbies',
  likesDislikes: 'likes_dislikes',
  worldSetting: 'world_setting',
  playerRelation: 'player_relation',
  tagline: 'tagline',
  greeting: 'greeting',
  color: 'color',
  imageUrl: 'image_url',
};

api.post('/characters', (req, res) => {
  const b = (req.body ?? {}) as CharacterCreateRequest;
  const name = String(b.name ?? '').trim();
  if (!name) return res.status(400).json({ error: '캐릭터 이름을 입력해 주세요.' });
  const world = worldRowByIdOrSlug(String(b.worldSlug ?? 'custom'));
  if (!world) return res.status(400).json({ error: '세계관을 찾을 수 없습니다.' });
  const userId = getUserId(req);
  const id = uid('char');
  const now = nowIso();
  db.prepare(
    `INSERT INTO characters(
      id, world_id, owner_id, name, age, gender, appearance, personality, speech_style, voice,
      occupation, family, background, hobbies, likes_dislikes, world_setting, player_relation,
      tagline, tags, greeting, color, image_url, expressions, outfits, voice_settings,
      popularity, recommend_score, is_public, is_favorite, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 50, ?, 0, ?, ?)`,
  ).run(
    id,
    world.id,
    userId,
    name.slice(0, 30),
    String(b.age ?? '').slice(0, 20),
    String(b.gender ?? '').slice(0, 12),
    String(b.appearance ?? '').slice(0, 600),
    String(b.personality ?? '').slice(0, 600),
    String(b.speechStyle ?? '').slice(0, 400),
    String(b.voice ?? '').slice(0, 200),
    String(b.occupation ?? '').slice(0, 120),
    String(b.family ?? '').slice(0, 400),
    String(b.background ?? '').slice(0, 800),
    String(b.hobbies ?? '').slice(0, 300),
    String(b.likesDislikes ?? '').slice(0, 400),
    String(b.worldSetting ?? '').slice(0, 500),
    String(b.playerRelation ?? '').slice(0, 400),
    String(b.tagline ?? '').slice(0, 120),
    JSON.stringify(Array.isArray(b.tags) ? b.tags.slice(0, 8).map(String) : []),
    String(b.greeting ?? '').slice(0, 400),
    String(b.color || world.accent).slice(0, 16),
    b.imageUrl ? String(b.imageUrl).slice(0, 400) : null,
    JSON.stringify(Array.isArray(b.expressions) ? b.expressions : []),
    JSON.stringify(Array.isArray(b.outfits) ? b.outfits : []),
    JSON.stringify({
      pitch: b.voiceSettings?.pitch ?? '보통',
      speed: b.voiceSettings?.speed ?? '보통',
      timbre: b.voiceSettings?.timbre ?? '',
      sampleLine: b.voiceSettings?.sampleLine ?? '',
    }),
    b.isPublic === false ? 0 : 1,
    now,
    now,
  );

  /* 기본 감정 성향(베이스라인) 초기화 */
  resetEmotionState(id, {});

  /* 첫 기억 2개 자동 생성: 세계관 정보 + 플레이어 관계 (텅 빈 기억 탭 방지) */
  if (b.worldSetting?.trim()) {
    insertMemory({
      characterId: id,
      worldId: world.id,
      type: 'world',
      content: `세계관: ${String(b.worldSetting).slice(0, 200)}`,
      keywords: [...extractKeywords(String(b.worldSetting), 5), '세계관'],
      importance: 55,
      accessScope: 'shared',
    });
  }
  if (b.playerRelation?.trim()) {
    insertMemory({
      characterId: id,
      worldId: world.id,
      type: 'person',
      content: `플레이어와의 관계: ${String(b.playerRelation).slice(0, 200)}`,
      keywords: [...extractKeywords(String(b.playerRelation), 5), '관계'],
      importance: 65,
      accessScope: 'character',
    });
  }

  const created = characterRow(id)!;
  return res.status(201).json(enrichCharacter(created));
});

api.patch('/characters/:id', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  if (row.owner_id !== getUserId(req)) {
    return res.status(403).json({ error: '기본 제공 캐릭터는 수정할 수 없습니다. 내가 만든 캐릭터만 편집할 수 있어요.' });
  }
  const b = (req.body ?? {}) as Record<string, unknown>;
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [key, col] of Object.entries(CHARACTER_EDITABLE)) {
    if (key in b) {
      sets.push(`${col} = ?`);
      params.push(b[key] == null ? null : String(b[key]));
    }
  }
  if ('tags' in b && Array.isArray(b.tags)) {
    sets.push('tags = ?');
    params.push(JSON.stringify(b.tags.map(String)));
  }
  if ('isPublic' in b) {
    sets.push('is_public = ?');
    params.push(b.isPublic ? 1 : 0);
  }
  if ('expressions' in b && Array.isArray(b.expressions)) {
    sets.push('expressions = ?');
    params.push(JSON.stringify(b.expressions));
  }
  if ('outfits' in b && Array.isArray(b.outfits)) {
    sets.push('outfits = ?');
    params.push(JSON.stringify(b.outfits));
  }
  if ('voiceSettings' in b && b.voiceSettings && typeof b.voiceSettings === 'object') {
    sets.push('voice_settings = ?');
    params.push(JSON.stringify(b.voiceSettings));
  }
  if (sets.length === 0) return res.json(enrichCharacter(characterRow(id)!));
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE characters SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return res.json(enrichCharacter(characterRow(id)!));
});

api.delete('/characters/:id', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  if (row.owner_id !== getUserId(req)) {
    return res.status(403).json({ error: '기본 제공 캐릭터는 삭제할 수 없습니다.' });
  }
  db.prepare('DELETE FROM characters WHERE id = ?').run(id);
  return res.json({ ok: true, id });
});

api.post('/characters/:id/favorite', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  db.prepare('UPDATE characters SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?').run(nowIso(), id);
  return res.json(enrichCharacter(characterRow(id)!));
});

/* ────────────────────────────────────────────────────────────
 * 감정
 * ──────────────────────────────────────────────────────────── */
api.get('/characters/:id/emotions', (req, res) => {
  const ch = characterRow(String(req.params.id));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  return res.json(getEmotionState(ch.id));
});

api.patch('/characters/:id/emotions', (req, res) => {
  const ch = characterRow(String(req.params.id));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const b = (req.body ?? {}) as { values?: Partial<Record<EmotionKey, number>>; reset?: boolean };
  if (b.reset) return res.json(resetEmotionState(ch.id));
  const current = getEmotionState(ch.id);
  const next = { ...current.values };
  if (b.values) {
    for (const k of EMOTIONS) {
      if (typeof b.values[k] === 'number') next[k] = Math.max(0, Math.min(100, Math.round(b.values[k] as number)));
    }
  }
  return res.json(saveEmotionState(ch.id, next, current.baseline, current.lastTrigger));
});

/* ────────────────────────────────────────────────────────────
 * 기억 (7종)
 * ──────────────────────────────────────────────────────────── */
api.get('/characters/:id/memories', (req, res) => {
  const ch = characterRow(String(req.params.id));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const { type, q } = req.query as { type?: string; q?: string };
  const all = listMemories(ch.id);
  let list: Memory[] = all;
  if (type && type !== 'all' && (MEMORY_TYPE_META as Record<string, unknown>)[type]) {
    list = list.filter((m) => m.type === type);
  }
  if (q && q.trim()) {
    list = searchMemories(list, q.trim(), { limit: 200 }).filter((m) => (m.scoreBreakdown?.keyword ?? 0) > 0.05);
  }
  const payload: MemoryListResponse = { memories: list, counts: countsByType(all) };
  return res.json(payload);
});

api.get('/characters/:id/memories/search', (req, res) => {
  const ch = characterRow(String(req.params.id));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const q = String((req.query as { q?: string }).q ?? '').trim();
  const all = listMemories(ch.id);
  const hits = searchMemories(all, q, { limit: 10 });
  const payload: MemorySearchResponse = {
    query: q,
    hits,
    pipeline: {
      candidateCount: all.length,
      weights: MEMORY_SEARCH_WEIGHTS,
      steps: [
        `1. 후보 기억 ${all.length}개 로드 (캐릭터 ${ch.id} · 세계관 ${ch.worldId} 격리)`,
        '2. 질의 토큰화 (조사 제거 단어 + 한글 2-gram) 후 키워드 겹침 점수 계산',
        '3. 중요도(30%) + 최근성 14일 반감(15%) + 접근 빈도(5%) + 고정(5%) 가중 합산',
        '4. 비밀(secret) 기억은 키워드 겹침 0.35 미만이면 제외',
        '5. 상위 K개 반환 + 점수 근거(breakdown) 첨부',
      ],
    },
  };
  return res.json(payload);
});

api.post('/characters/:id/memories', (req, res) => {
  const ch = characterRow(String(req.params.id));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const b = (req.body ?? {}) as {
    type?: string;
    content?: string;
    keywords?: string[];
    importance?: number;
    pinned?: boolean;
    locked?: boolean;
    accessScope?: string;
    conversationId?: string;
  };
  const type = b.type as MemoryType;
  if (!type || !(type in MEMORY_TYPE_META)) return res.status(400).json({ error: '올바른 기억 종류(7종)가 아닙니다.' });
  const content = String(b.content ?? '').trim();
  if (!content) return res.status(400).json({ error: '기억 내용을 입력해 주세요.' });
  const scope = b.accessScope && ['character', 'shared', 'secret'].includes(b.accessScope) ? (b.accessScope as MemoryAccessScope) : undefined;
  const created = insertMemory({
    characterId: ch.id,
    worldId: ch.worldId,
    conversationId: b.conversationId ?? null,
    type,
    content: content.slice(0, 500),
    keywords: b.keywords,
    importance: typeof b.importance === 'number' ? b.importance : undefined,
    pinned: !!b.pinned,
    locked: !!b.locked,
    accessScope: scope,
  });
  return res.status(201).json(created);
});

api.get('/memories/:id', (req, res) => {
  const m = getMemory(String(req.params.id));
  if (!m) return res.status(404).json({ error: '기억을 찾을 수 없습니다.' });
  return res.json(m);
});

api.patch('/memories/:id', (req, res) => {
  const id = String(req.params.id);
  const m = getMemory(id);
  if (!m) return res.status(404).json({ error: '기억을 찾을 수 없습니다.' });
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
  if (sets.length === 0) return res.json(m);
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE memories SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return res.json(getMemory(id));
});

api.delete('/memories/:id', (req, res) => {
  const id = String(req.params.id);
  const m = getMemory(id);
  if (!m) return res.status(404).json({ error: '기억을 찾을 수 없습니다.' });
  if (m.locked) return res.status(409).json({ error: '잠긴 기억은 삭제할 수 없습니다. 먼저 잠금을 해제해 주세요.' });
  db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  return res.json({ ok: true, id });
});

/* ────────────────────────────────────────────────────────────
 * 대화 / 메시지
 * ──────────────────────────────────────────────────────────── */
api.get('/conversations', wrap(async (req, res) => {
  const payload: ConversationListResponse = await listConversations(getUserId(req));
  return res.json(payload);
}));

api.post('/conversations', (req, res) => {
  const characterId = String((req.body ?? {}).characterId ?? '');
  if (!characterId) return res.status(400).json({ error: 'characterId가 필요합니다.' });
  try {
    const conv: Conversation = createConversation(getUserId(req), characterId);
    return res.status(201).json(conv);
  } catch (err) {
    const e = err as Error & { status?: number };
    return res.status(e.status ?? 400).json({ error: e.message });
  }
});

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
  const conv = markConversationRead(String(req.params.id));
  if (!conv) return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
  return res.json(conv);
});

/* ────────────────────────────────────────────────────────────
 * 스토리
 * ──────────────────────────────────────────────────────────── */
api.get('/stories', (req, res) => {
  const { worldId, characterId } = req.query as { worldId?: string; characterId?: string };
  let sql = `SELECT s.*, c.name AS character_name FROM stories s JOIN characters c ON c.id = s.character_id WHERE 1=1`;
  const params: string[] = [];
  if (worldId) {
    const w = worldRowByIdOrSlug(worldId);
    if (w) {
      sql += ' AND s.world_id = ?';
      params.push(w.id);
    }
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
  const ch = characterRow(String(b.characterId ?? ''));
  if (!ch) return res.status(404).json({ error: '캐릭터를 찾을 수 없습니다.' });
  const title = String(b.title ?? '').trim();
  if (!title) return res.status(400).json({ error: '스토리 제목을 입력해 주세요.' });
  const id = uid('story');
  const now = nowIso();
  db.prepare(
    `INSERT INTO stories(id, world_id, character_id, title, premise, status, current_chapter, branches, ending_state, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', 1, '[]', NULL, ?, ?)`,
  ).run(id, ch.worldId, ch.id, title.slice(0, 80), String(b.premise ?? '').slice(0, 500), now, now);
  return res.status(201).json({ ...rowToStory(db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Record<string, unknown>), characterName: ch.name });
});

api.patch('/stories/:id', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM stories WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: '스토리를 찾을 수 없습니다.' });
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
  if (sets.length === 0) return res.json(rowToStory(row as Record<string, unknown>));
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE stories SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return res.json(rowToStory(db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Record<string, unknown>));
});

/* ────────────────────────────────────────────────────────────
 * 백업 / 복원 (JSON)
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
] as const;

api.get('/backup', (_req, res) => {
  const data: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) {
    data[t] = (db.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]).map((r) => ({ ...r }));
  }
  const payload: BackupPayload = {
    format: 'ai-roleplay-backup',
    version: 1,
    exportedAt: nowIso(),
    data: data as unknown as BackupPayload['data'],
  };
  res.setHeader('Content-Disposition', `attachment; filename="zeta-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  return res.json(payload);
});

api.post('/backup/restore', (req, res) => {
  const body = (req.body ?? {}) as Partial<BackupPayload> & { data?: Record<string, unknown> };
  if (body.format !== 'ai-roleplay-backup' || !body.data || typeof body.data !== 'object') {
    return res.status(400).json({ error: 'ZETA 백업 JSON 파일이 아닙니다. (format: ai-roleplay-backup 필요)' });
  }
  const data = body.data as Record<string, unknown>;
  for (const required of ['worlds', 'characters']) {
    if (!Array.isArray(data[required])) return res.status(400).json({ error: `백업 파일에 ${required} 데이터가 없습니다.` });
  }
  const restored: Record<string, number> = {};
  try {
    transaction(() => {
      /* 역순 삭제 (FK 안전) */
      for (const t of [...BACKUP_TABLES].reverse()) db.prepare(`DELETE FROM ${t}`).run();
      for (const t of BACKUP_TABLES) {
        const rows = Array.isArray(data[t]) ? (data[t] as Record<string, unknown>[]) : [];
        const cols = (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
        let n = 0;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const useCols = cols.filter((c) => c in row);
          if (useCols.length === 0) continue;
          const sql = `INSERT INTO ${t}(${useCols.join(', ')}) VALUES (${useCols.map(() => '?').join(', ')})`;
          const vals = useCols.map((c) => {
            const v = row[c];
            if (v === undefined || v === null) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            if (typeof v === 'number' || typeof v === 'string') return v;
            return JSON.stringify(v);
          });
          db.prepare(sql).run(...vals);
          n += 1;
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
 * 인증 (회원가입 / 로그인 3단계 대비 — scrypt 해시 + 세션 토큰)
 * ──────────────────────────────────────────────────────────── */
api.post('/auth/register', (req, res) => {
  const b = (req.body ?? {}) as { username?: string; password?: string; displayName?: string };
  const username = String(b.username ?? '').trim().toLowerCase();
  const password = String(b.password ?? '');
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: '아이디는 영문 소문자/숫자 3~20자로 입력해 주세요.' });
  if (password.length < 6) return res.status(400).json({ error: '비밀번호는 6자 이상이어야 합니다.' });
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
  const id = uid('user');
  const salt = crypto.randomBytes(16).toString('hex');
  const now = nowIso();
  db.prepare(`INSERT INTO users(id, username, display_name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    username,
    String(b.displayName ?? username).slice(0, 30),
    scryptHash(password, salt),
    salt,
    now,
  );
  const token = randomToken();
  const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
  db.prepare(`INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).run(token, id, now, expires);
  return res.status(201).json({ token, user: { id, username, displayName: String(b.displayName ?? username), createdAt: now } });
});

api.post('/auth/login', (req, res) => {
  const b = (req.body ?? {}) as { username?: string; password?: string };
  const username = String(b.username ?? '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as Record<string, unknown> | undefined;
  if (!row) return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  const hash = scryptHash(String(b.password ?? ''), String(row.password_salt));
  if (hash !== String(row.password_hash)) return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  const token = randomToken();
  const now = nowIso();
  const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
  db.prepare(`INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).run(token, String(row.id), now, expires);
  return res.json({
    token,
    user: { id: String(row.id), username: String(row.username), displayName: String(row.display_name), createdAt: String(row.created_at) },
  });
});

api.get('/auth/me', (req, res) => {
  const userId = getUserId(req);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!row) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  return res.json({ id: String(row.id), username: String(row.username), displayName: String(row.display_name), createdAt: String(row.created_at) });
});

api.post('/auth/logout', (req, res) => {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(auth.slice(7).trim());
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
