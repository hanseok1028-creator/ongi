import {
  MEMORY_TYPE_META,
  type Character,
  type Conversation,
  type ConversationDetailResponse,
  type ConversationListResponse,
  type EmotionStateRow,
  type Memory,
  type MemoryHitBrief,
  type MemoryType,
  type Message,
  type MessageChoice,
  type SendMessageResponse,
  type VoiceMeta,
  type World,
  type WorldEvent,
} from '@ai-roleplay/shared';
import { db, transaction } from '../db.js';
import { LOCAL_USER_ID } from '../config.js';
import { rowToCharacter, rowToConversation, rowToMessage, rowToWorld, memoryToBrief } from '../mappers.js';
import { advanceClock, getClock, getConversationRow, getMessages, tickClock, worldRowByIdOrSlug } from './store.js';
import {
  countsByType,
  getEmotionState,
  insertMemory,
  listMemories,
  markConflict,
  saveEmotionState,
  touchMemories,
} from './memoryStore.js';
import { getProvider, getLocalProvider } from '../ai/provider.js';
import {
  applyEmotionDelta,
  analyzeEmotion,
  dominantEmotion,
  moodFromEmotions,
  type EmotionValues,
} from '../ai/emotion.js';
import { detectIntent, detectArchetype, detectFormality, personalizeMemory } from '../ai/local-engine.js';
import { extractKeywords, hashString, pickDeterministic } from '../ai/text.js';
import {
  extractMemoriesFromText,
  findConflicts,
  isDuplicateCandidate,
  searchMemories,
  shouldPromoteShortTerm,
  type MemoryCandidate,
} from '../ai/memory.js';
import type { ReplyContext } from '../ai/types.js';
import { nowIso, timeOfDaySeoul, truncate, uid } from '../util.js';
import { PROACTIVE_OFFLINE_EVENTS } from './offlineEvents.js';

export function characterRow(id: string): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id);
  return row ? rowToCharacter(row as Record<string, unknown>) : null;
}

/** 공개 캐릭터는 누구나, 비공개 캐릭터는 소유자만 접근할 수 있다. */
export function characterAccessible(userId: string, character: Character): boolean {
  return character.isPublic || character.ownerId === userId;
}

export function worldOf(character: Character): World {
  const row = db.prepare('SELECT * FROM worlds WHERE id = ?').get(character.worldId);
  if (!row) throw new Error('world not found');
  return rowToWorld(row as Record<string, unknown>);
}

function insertMessageRow(input: {
  id?: string;
  conversationId: string;
  role: 'user' | 'character' | 'system';
  content: string;
  actionText?: string;
  choices?: MessageChoice[];
  emotionDelta?: Record<string, number>;
  memoriesUsed?: MemoryHitBrief[];
  memoriesExtracted?: MemoryHitBrief[];
  voiceMeta?: VoiceMeta | null;
  proactive?: boolean;
  engine?: string;
  createdAt?: string;
}): Message {
  const id = input.id ?? uid('msg');
  db.prepare(
    `INSERT INTO messages(id, conversation_id, role, content, action_text, choices, emotion_delta, memories_used, memories_extracted, voice_meta, proactive, engine, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.actionText ?? '',
    JSON.stringify(input.choices ?? []),
    JSON.stringify(input.emotionDelta ?? {}),
    JSON.stringify(input.memoriesUsed ?? []),
    JSON.stringify(input.memoriesExtracted ?? []),
    JSON.stringify(input.voiceMeta ?? {}),
    input.proactive ? 1 : 0,
    input.engine ?? 'local',
    input.createdAt ?? nowIso(),
  );
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  return rowToMessage(row as Record<string, unknown>);
}

function localVoice(character: Character, values: EmotionValues, text: string): VoiceMeta {
  const dom = dominantEmotion(values);
  const vs = character.voiceSettings || { pitch: '보통', speed: '보통', timbre: '' };
  const baseRate =
    typeof vs.rate === 'number' ? vs.rate : /빠름|경쾌/.test(vs.speed) ? 1.15 : /느림|차분/.test(vs.speed) ? 0.85 : 1;
  const basePitch = /높음|밝음/.test(vs.pitch) ? 1.1 : /낮음|중저/.test(vs.pitch) ? 0.9 : 1;
  let rate = baseRate;
  let pitch = basePitch;
  /* 감정별 음성 변화 on: 기쁨/설렘은 조금 빠르고 높게, 슬픔/외로움은 조금 느리고 낮게 */
  if (vs.emotionVoice !== false) {
    if (['joy', 'excitement', 'surprise', 'affection'].includes(dom.key)) {
      rate = Math.min(1.4, rate * 1.06);
      pitch = Math.min(1.35, pitch * 1.04);
    } else if (['sadness', 'loneliness', 'hurt', 'longing', 'fear', 'anxiety'].includes(dom.key)) {
      rate = Math.max(0.7, rate * 0.94);
      pitch = Math.max(0.7, pitch * 0.96);
    }
  }
  return {
    tone: `${vs.timbre || '기본 음색'} · ${dom.key}`,
    emotion: dom.key,
    speed: Math.round(rate * 100) / 100,
    pitch: Math.round(pitch * 100) / 100,
    durationSec: Math.max(1, Math.round(text.replace(/\s/g, '').length / 5.5)),
    speakText: text,
  };
}

/** 캐릭터와의 대화를 가져오거나 새로 시작한다 (첫 인사 메시지 1개 생성). */
export function createConversation(userId: string, characterId: string): Conversation {
  const character = characterRow(characterId);
  if (!character || !characterAccessible(userId, character)) {
    throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
  }
  const existing = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? AND character_id = ? ORDER BY last_message_at DESC LIMIT 1')
    .get(userId, characterId);
  if (existing) return rowToConversation(existing as Record<string, unknown>);

  const world = worldOf(character);
  tickClock(world.id);
  const id = uid('conv');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO conversations(id, character_id, world_id, user_id, title, unread_count, last_message_at, last_user_at, last_proactive_at, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
  ).run(id, character.id, world.id, userId, character.name, ts, ts, ts);

  const emotions = getEmotionState(userId, character.id);
  const parsed = parseGreeting(character.greeting || '…안녕.');
  const pseudoCtx: ReplyContext = {
    character,
    world,
    clock: getClock(world.id),
    history: [],
    userText: '안녕',
    actionText: '',
    memories: [],
    emotions: emotions.values,
    emotionRow: emotions,
    intent: 'greeting',
    mood: 'calm',
    seed: hashString(id),
  };
  const gen = getLocalProvider().generateReplySync(pseudoCtx);
  insertMessageRow({
    conversationId: id,
    role: 'character',
    content: parsed.content,
    actionText: parsed.actionText,
    choices: gen.choices,
    voiceMeta: localVoice(character, emotions.values, parsed.content),
    engine: 'local',
    createdAt: ts,
  });
  return getConversationRow(id)!;
}

function parseGreeting(greeting: string): { actionText: string; content: string } {
  const m = greeting.match(/^(\*[^*]+\*)\s*(.*)$/s);
  if (m) return { actionText: m[1], content: m[2].trim() };
  return { actionText: '', content: greeting.trim() };
}

export async function listConversations(userId: string): Promise<ConversationListResponse> {
  await processProactive(userId);
  const rows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY last_message_at DESC')
    .all(userId) as Record<string, unknown>[];
  const conversations: Conversation[] = rows.map((r) => {
    const conv = rowToConversation(r);
    const ch = characterRow(conv.characterId);
    const worldRow = db.prepare('SELECT * FROM worlds WHERE id = ?').get(conv.worldId);
    const lastMsgRow = db
      .prepare('SELECT role, content, proactive FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(conv.id) as { role: 'user' | 'character' | 'system'; content: string; proactive: number } | undefined;
    return {
      ...conv,
      character: ch ? { id: ch.id, name: ch.name, imageUrl: ch.imageUrl, color: ch.color, tagline: ch.tagline } : undefined,
      world: worldRow ? rowToWorld(worldRow as Record<string, unknown>) : undefined,
      lastMessagePreview: lastMsgRow ? truncate(lastMsgRow.content, 60) : '',
      lastMessageRole: lastMsgRow?.role,
      hasProactive: conv.unreadCount > 0,
    };
  });
  return { conversations, unreadTotal: conversations.reduce((s, c) => s + c.unreadCount, 0) };
}

export async function getConversationDetail(conversationId: string, userId: string): Promise<ConversationDetailResponse> {
  await processProactive(userId);
  const conv = getConversationRow(conversationId);
  if (!conv) throw Object.assign(new Error('conversation not found'), { status: 404 });
  if (conv.userId !== userId) throw Object.assign(new Error('이 대화에 접근할 수 없습니다.'), { status: 403 });
  const character = characterRow(conv.characterId);
  if (!character) throw Object.assign(new Error('character not found'), { status: 404 });
  const world = worldOf(character);
  const clock = tickClock(world.id);
  return {
    conversation: conv,
    character,
    world,
    messages: getMessages(conv.id),
    emotions: getEmotionState(userId, character.id),
    clock,
    memories: listMemories(character.id, userId),
  };
}

export function markConversationRead(conversationId: string, userId: string): Conversation | null {
  const conv = getConversationRow(conversationId);
  if (!conv) return null;
  if (conv.userId !== userId) return null;
  db.prepare('UPDATE conversations SET unread_count = 0 WHERE id = ?').run(conversationId);
  db.prepare(
    `UPDATE world_events SET acknowledged = 1 WHERE conversation_id = ? AND type = 'proactive_message'`,
  ).run(conversationId);
  return getConversationRow(conversationId);
}

/** 미접속 중 발생한 선제 연락 + 오프라인 사건 생성 (결정적 · 세계 시계 기반) */
export async function processProactive(userId: string): Promise<{ generated: number; events: number }> {
  const rows = db.prepare('SELECT * FROM conversations WHERE user_id = ?').all(userId) as Record<string, unknown>[];
  let generated = 0;
  let events = 0;
  const provider = getProvider();

  for (const r of rows) {
    const conv = rowToConversation(r);
    const character = characterRow(conv.characterId);
    if (!character) continue;
    const world = worldOf(character);
    const clock = tickClock(world.id);
    const scale = clock.mode === 'paused' ? 0 : clock.timeScale;
    if (scale <= 0) continue;

    const now = Date.now();
    const hoursSinceUser = ((now - Date.parse(conv.lastUserAt ?? conv.createdAt)) / 3600_000) * scale;
    const hoursSinceProactive = conv.lastProactiveAt
      ? ((now - Date.parse(conv.lastProactiveAt)) / 3600_000) * scale
      : Number.POSITIVE_INFINITY;

    if (hoursSinceUser >= 6 && hoursSinceProactive >= 6) {
      const seed = hashString(`${conv.id}:${conv.lastUserAt}:${Math.floor(now / 600_000)}`);
      const result = await provider.generateProactive({
        character,
        world,
        clock,
        hoursElapsed: hoursSinceUser,
        seed,
      });
      const emotions = getEmotionState(userId, character.id);
      const ts = nowIso();
      insertMessageRow({
        conversationId: conv.id,
        role: 'character',
        content: result.content,
        actionText: result.actionText,
        choices: [],
        voiceMeta: localVoice(character, emotions.values, result.content),
        proactive: true,
        engine: result.engine,
        createdAt: ts,
      });
      db.prepare(
        `UPDATE conversations SET unread_count = unread_count + 1, last_message_at = ?, last_proactive_at = ? WHERE id = ?`,
      ).run(ts, ts, conv.id);
      db.prepare(
        `INSERT INTO world_events(id, user_id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
         VALUES (?, ?, ?, ?, ?, 'proactive_message', ?, ?, ?, 0)`,
      ).run(
        uid('evt'),
        userId,
        world.id,
        character.id,
        conv.id,
        `${character.name}의 선제 연락`,
        truncate(`${result.actionText ? result.actionText + ' ' : ''}${result.content}`, 120),
        ts,
      );
      generated += 1;

      /* 24세계시간 이상 비어 있었으면 오프라인 사건도 하나 기록 */
      if (hoursSinceUser >= 24) {
        const recentOffline = db
          .prepare(
            `SELECT COUNT(*) AS c FROM world_events WHERE world_id = ? AND user_id = ? AND type = 'offline_event' AND occurred_at > ?`,
          )
          .get(world.id, userId, new Date(now - 24 * 3600_000).toISOString()) as { c: number };
        if (Number(recentOffline.c) === 0) {
          const tpl = pickDeterministic(PROACTIVE_OFFLINE_EVENTS[world.slug] ?? PROACTIVE_OFFLINE_EVENTS.default, seed + 3);
          db.prepare(
            `INSERT INTO world_events(id, user_id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
             VALUES (?, ?, ?, ?, NULL, 'offline_event', ?, ?, ?, 1)`,
          ).run(uid('evt'), userId, world.id, character.id, tpl.title, tpl.description, ts);
          events += 1;
        }
      }
    }
  }
  return { generated, events };
}

export interface SendMessageInput {
  content: string;
  actionText?: string;
}

export async function sendMessage(conversationId: string, userId: string, input: SendMessageInput): Promise<SendMessageResponse> {
  const conv = getConversationRow(conversationId);
  if (!conv) throw Object.assign(new Error('conversation not found'), { status: 404 });
  if (conv.userId !== userId) throw Object.assign(new Error('forbidden'), { status: 403 });
  const character = characterRow(conv.characterId);
  if (!character) throw Object.assign(new Error('character not found'), { status: 404 });
  const world = worldOf(character);

  const rawContent = String(input.content ?? '').trim();
  const actionText = String(input.actionText ?? '').trim();
  if (!rawContent && !actionText) throw Object.assign(new Error('메시지 내용이 비어 있습니다.'), { status: 400 });
  const content = rawContent.slice(0, 2000);
  const action = actionText.slice(0, 500);

  const clockBefore = tickClock(world.id);
  const nowIsoStr = nowIso();
  const userMsgId = uid('msg');
  const history = getMessages(conv.id, 30);

  /* 1. 기억 자동 추출 (사용자 메시지 + 행동 묘사) */
  const existingMemories = listMemories(character.id, userId);
  const candidates = extractMemoriesFromText(`${content} ${action}`.trim(), character.name);
  const extracted: Memory[] = [];
  const conflicts: Memory[] = [];
  const existingMutable = [...existingMemories];

  for (const cand of candidates) {
    const dup = isDuplicateCandidate(cand, existingMutable);
    if (dup) continue;
    const conflicting = findConflicts(cand, existingMutable);
    if (conflicting.length > 0) {
      markConflict(conflicting.map((m) => m.id));
      conflicts.push(...conflicting);
    }
    const created = insertMemory({
      userId,
      characterId: character.id,
      worldId: world.id,
      conversationId: conv.id,
      type: cand.type,
      content: cand.content,
      keywords: cand.keywords,
      importance: cand.importance,
      accessScope: cand.accessScope,
      conflictFlag: conflicting.length > 0,
      sourceMessageId: userMsgId,
      createdAt: nowIsoStr,
    });
    extracted.push(created);
    existingMutable.push(created);
  }

  /* 1-b. 단기 → 장기 승격 규칙 (2일 이상 + 중요도 45 이상, 잠금 제외) */
  const nowMs = Date.parse(nowIsoStr);
  for (const m of existingMutable) {
    if (shouldPromoteShortTerm(m, nowMs) && !m.locked) {
      db.prepare(`UPDATE memories SET type = 'long_term', updated_at = ? WHERE id = ?`).run(nowIsoStr, m.id);
      m.type = 'long_term';
    }
  }

  /* 2. 감정 분석 + 누적 */
  const emotionRow = getEmotionState(userId, character.id);
  const analysis = analyzeEmotion(`${content} ${action}`.trim());
  const intent = detectIntent(content || action);
  const nextValues = applyEmotionDelta(emotionRow.values, analysis.delta, emotionRow.baseline);
  const mood = moodFromEmotions(nextValues);
  const savedEmotions = saveEmotionState(
    userId,
    character.id,
    nextValues,
    emotionRow.baseline,
    analysis.triggers.length > 0 ? analysis.triggers.join(', ') : null,
  );

  /* 3. 사용자 메시지 저장 */
  const userMessage = insertMessageRow({
    id: userMsgId,
    conversationId: conv.id,
    role: 'user',
    content,
    actionText: action,
    emotionDelta: analysis.delta as Record<string, number>,
    memoriesExtracted: extracted.map(memoryToBrief),
    engine: 'local',
    createdAt: nowIsoStr,
  });

  /* 4. 장기 기억 검색 (추출된 새 기억 포함) */
  const query = `${content} ${action}`.trim();
  const hits = searchMemories(existingMutable, query, { nowIso: nowIsoStr, limit: 5 });

  /* 5. 응답 생성 (외부 LLM 실패 시 로컬 엔진 자동 폴백) */
  const provider = getProvider();
  const seed = hashString(`${conv.id}:${userMsgId}`);
  const ctx: ReplyContext = {
    character,
    world,
    clock: clockBefore,
    history: [...history, userMessage],
    userText: content || action,
    actionText: action,
    memories: hits,
    emotions: nextValues,
    emotionRow: savedEmotions,
    intent,
    mood,
    seed,
    newMemoryIds: extracted.map((m) => m.id),
  };

  let reply;
  let fallbackUsed = false;
  try {
    reply = await provider.generateReply(ctx);
  } catch (err) {
    fallbackUsed = true;
    reply = getLocalProvider().generateReplySync(ctx);
    console.warn('[ai] 외부 LLM 실패 → 로컬 엔진 폴백:', (err as Error).message);
  }

  /* 6. 외부 LLM이 제안한 추가 기억 저장 */
  if (reply.extraMemories?.length) {
    for (const raw of reply.extraMemories.slice(0, 3)) {
      const type = (raw.type as MemoryType) in MEMORY_TYPE_META ? (raw.type as MemoryType) : 'short_term';
      const text = String(raw.content ?? '').trim();
      if (!text) continue;
      const cand: MemoryCandidate = {
        type,
        content: text,
        keywords: raw.keywords ?? extractKeywords(text, 5),
        importance: raw.importance ?? MEMORY_TYPE_META[type].defaultImportance,
        accessScope: type === 'secret' ? 'secret' : MEMORY_TYPE_META[type].defaultScope,
      };
      if (isDuplicateCandidate(cand, existingMutable)) continue;
      const created = insertMemory({
        userId,
        characterId: character.id,
        worldId: world.id,
        conversationId: conv.id,
        type: cand.type,
        content: cand.content,
        keywords: cand.keywords,
        importance: cand.importance,
        accessScope: cand.accessScope,
        sourceMessageId: userMsgId,
        createdAt: nowIsoStr,
      });
      extracted.push(created);
      existingMutable.push(created);
    }
  }

  /* 7. 사용한 기억 접근 기록 */
  const hitsById = new Map(hits.map((h) => [h.id, h]));
  const usedMemories: MemoryHitBrief[] = reply.usedMemoryIds
    .map((id) => hitsById.get(id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => ({ ...memoryToBrief(m), score: m.score ?? 0 }));
  touchMemories(usedMemories.map((m) => m.id));

  /* 8. 응답 메시지 저장 */
  const clockAfter = advanceClock(world.id, Math.min(0.05, 0.005 + reply.content.length / 8000)); // 대화 한 턴에 세계 시간 몇 분 경과
  const replyCreatedAt = new Date().toISOString();
  const replyMessage = insertMessageRow({
    conversationId: conv.id,
    role: 'character',
    content: reply.content,
    actionText: reply.actionText,
    choices: reply.choices,
    emotionDelta: {},
    memoriesUsed: usedMemories,
    memoriesExtracted: [],
    voiceMeta: reply.voiceMeta,
    proactive: false,
    engine: fallbackUsed ? `${reply.engine}` : reply.engine,
    createdAt: replyCreatedAt,
  });

  /* 9. 대화 상태 갱신 */
  db.prepare(
    `UPDATE conversations SET last_message_at = ?, last_user_at = ?, last_proactive_at = NULL, unread_count = 0,
      title = CASE WHEN title = '' THEN ? ELSE title END WHERE id = ?`,
  ).run(replyCreatedAt, replyCreatedAt, character.name, conv.id);

  /* 10. 기억/사건 로그 */
  const events: WorldEvent[] = [];
  for (const m of extracted.filter((m) => m.type === 'event' || m.type === 'secret' || m.type === 'long_term')) {
    const evtId = uid('evt');
    const title = `새 기억 저장 · ${MEMORY_TYPE_META[m.type].label}`;
    const description = `${character.name}: ${truncate(m.content, 100)}`;
    db.prepare(
      `INSERT INTO world_events(id, user_id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
       VALUES (?, ?, ?, ?, ?, 'world_event', ?, ?, ?, 1)`,
    ).run(evtId, userId, world.id, character.id, conv.id, title, description, replyCreatedAt);
    events.push({
      id: evtId,
      worldId: world.id,
      characterId: character.id,
      conversationId: conv.id,
      type: 'world_event',
      title,
      description,
      occurredAt: replyCreatedAt,
      acknowledged: true,
    });
  }

  return {
    conversation: getConversationRow(conv.id)!,
    userMessage,
    reply: replyMessage,
    emotions: savedEmotions,
    extractedMemories: extracted,
    usedMemories,
    conflicts,
    clock: clockAfter,
    events,
  };
}

/** 대화 시작 전 추천 첫 행동 등에 쓰는 헬퍼 */
export function conversationWithCharacter(userId: string, characterId: string): Conversation {
  return createConversation(userId, characterId);
}

export function defaultUser(): string {
  return LOCAL_USER_ID;
}

export function worldBySlug(slug: string): World | null {
  return worldRowByIdOrSlug(slug);
}

export function recentMemoriesFor(character: Character, userId: string): Memory[] {
  return listMemories(character.id, userId).slice(0, 5);
}

export function memoryCountsFor(character: Character, userId: string) {
  return countsByType(listMemories(character.id, userId));
}

export function todaySeoul(): string {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'full' }).format(new Date());
}

export function timeOfDayNow(iso: string): string {
  return timeOfDaySeoul(iso);
}

export { transaction, personalizeMemory, detectArchetype, detectFormality };
