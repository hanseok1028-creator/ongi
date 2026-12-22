import {
  AUTO_SUMMARY_EVERY_MESSAGES,
  CHAT_MODES,
  EMOTION_VOICE_PROFILES,
  FORMALITY_MODES,
  MEMORY_TYPE_META,
  REPLY_LENGTHS,
  resolveEmotionVoice,
  type BranchResponse,
  type Character,
  type ChatMode,
  type Conversation,
  type ConversationDetailResponse,
  type ConversationListResponse,
  type ConversationSummary,
  type EmotionKey,
  type EmotionStateRow,
  type FormalityMode,
  type Memory,
  type MemoryHitBrief,
  type MemoryType,
  type Message,
  type MessageChoice,
  type RegenerateResponse,
  type ReplyLength,
  type SendMessageResponse,
  type UndoResponse,
  type VoiceMeta,
  type World,
  type WorldEvent,
} from '@ai-roleplay/shared';
import { db, transaction } from '../db.js';
import { IS_STANDALONE, LOCAL_USER_ID } from '../config.js';
import { rowToCharacter, rowToConversation, rowToMessage, rowToWorld, memoryToBrief } from '../mappers.js';
import { advanceClock, getClock, getConversationRow, getMessages, tickClock, worldRowByIdOrSlug } from './store.js';
import {
  countsByType,
  createConflict,
  getEmotionState,
  insertMemory,
  listMemories,
  listSummariesByConversation,
  markConflict,
  saveEmotionState,
  touchMemories,
} from './memoryStore.js';
import { computeStage } from './stage.js';
import { countMessages, summarizeConversation } from './summaryService.js';
import { describeGeminiFallback, getProvider, getLocalProvider } from '../ai/provider.js';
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
import { evaluateSecretReveals, isSecretMemory, secretRevealedToPlayer } from './secrets.js';
import { applyConversationRelationUpdates } from './relations.js';
import { processOfflineForUser } from './autonomous.js';
import { getStoryStateForConversation } from './story.js';
import { buildSafetyBlockNotice, checkSafety, getSafetySettings } from './safety.js';
import { logUsage } from './usage.js';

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
  thought?: string;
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
    `INSERT INTO messages(id, conversation_id, role, content, action_text, thought_text, choices, emotion_delta, memories_used, memories_extracted, voice_meta, proactive, engine, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.actionText ?? '',
    input.thought ?? '',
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
  /* 9단계: voice_settings 의 감정별 음성 프로필(피치/속도 배율)을 실제 Web Speech 파라미터에 반영 */
  const resolved = resolveEmotionVoice(vs, dom.key);
  const profile = EMOTION_VOICE_PROFILES[dom.key] ?? EMOTION_VOICE_PROFILES.joy;
  return {
    tone: `${vs.timbre || '기본 음색'} · ${resolved.applied ? profile.tone : dom.key}`,
    emotion: dom.key,
    speed: resolved.rate,
    pitch: resolved.pitch,
    durationSec: Math.max(1, Math.round(text.replace(/\s/g, '').length / 5.5)),
    speakText: text,
    emotionLabel: profile.label,
    emotionVoiceApplied: resolved.applied,
    profileLabel: resolved.profileLabel,
  };
}

/** 캐릭터와의 대화를 가져오거나 새로 시작한다 (첫 인사 메시지 1개 생성). */
export function createConversation(
  userId: string,
  characterId: string,
  opts: { fresh?: boolean; mode?: ChatMode; title?: string } = {},
): Conversation {
  const character = characterRow(characterId);
  if (!character || !characterAccessible(userId, character)) {
    throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
  }
  if (!opts.fresh) {
    const existing = db
      .prepare('SELECT * FROM conversations WHERE user_id = ? AND character_id = ? AND archived = 0 ORDER BY pinned DESC, last_message_at DESC LIMIT 1')
      .get(userId, characterId);
    if (existing) return rowToConversation(existing as Record<string, unknown>);
  }

  const world = worldOf(character);
  tickClock(world.id, userId);
  const id = uid('conv');
  const ts = nowIso();
  const mode: ChatMode = opts.mode && (CHAT_MODES as readonly string[]).includes(opts.mode) ? opts.mode : 'free';
  const title = (opts.title ?? '').trim().slice(0, 80) || character.name;
  db.prepare(
    `INSERT INTO conversations(id, character_id, world_id, user_id, title, unread_count, last_message_at, last_user_at, last_proactive_at, created_at, mode)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?)`,
  ).run(id, character.id, world.id, userId, title, ts, ts, ts, mode);

  const emotions = getEmotionState(userId, character.id);
  const parsed = parseGreeting(character.greeting || '…안녕.');
  const pseudoCtx: ReplyContext = {
    character,
    world,
    clock: getClock(world.id, userId),
    history: [],
    userText: '안녕',
    actionText: '',
    memories: [],
    emotions: emotions.values,
    emotionRow: emotions,
    intent: 'greeting',
    mood: 'calm',
    seed: hashString(id),
    mode,
    replyLength: 'normal',
    formalityMode: 'auto',
  };
  const gen = getLocalProvider().generateReplySync(pseudoCtx);
  insertMessageRow({
    conversationId: id,
    role: 'character',
    content: parsed.content,
    actionText: parsed.actionText,
    thought: gen.thought ?? '',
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
  /* 8단계: 마지막 접속 이후 세계 시간이 흐른 경우 미접속 자율 사건을 먼저 생성 */
  try {
    processOfflineForUser(userId);
  } catch (err) {
    console.warn('[offline] 자율 사건 처리 실패:', (err as Error).message);
  }
  await processProactive(userId);
  const rows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY pinned DESC, last_message_at DESC')
    .all(userId) as Record<string, unknown>[];
  const conversations: Conversation[] = rows.map((r) => {
    const conv = rowToConversation(r);
    const ch = characterRow(conv.characterId);
    const worldRow = db.prepare('SELECT * FROM worlds WHERE id = ?').get(conv.worldId);
    const lastMsgRow = db
      .prepare('SELECT role, content, proactive FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(conv.id) as { role: 'user' | 'character' | 'system'; content: string; proactive: number } | undefined;
    const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?').get(conv.id) as { c: number };
    const sumCount = db
      .prepare('SELECT COUNT(*) AS c FROM conversation_summaries WHERE conversation_id = ? AND user_id = ?')
      .get(conv.id, userId) as { c: number };
    return {
      ...conv,
      character: ch ? { id: ch.id, name: ch.name, imageUrl: ch.imageUrl, color: ch.color, tagline: ch.tagline } : undefined,
      world: worldRow ? rowToWorld(worldRow as Record<string, unknown>) : undefined,
      lastMessagePreview: lastMsgRow ? truncate(lastMsgRow.content, 60) : '',
      lastMessageRole: lastMsgRow?.role,
      hasProactive: conv.unreadCount > 0,
      messageCount: Number(msgCount.c),
      summaryCount: Number(sumCount.c),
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
  const clock = tickClock(world.id, userId);
  const emotions = getEmotionState(userId, character.id);
  const detailConv = getConversationRow(conv.id)!;
  /* 9단계: 스토리 모드 대화면 현재 챕터·진행률·분기 선택지·엔딩 상태를 함께 내려준다 */
  let story = null;
  if (detailConv.mode === 'story') {
    try {
      story = getStoryStateForConversation(conv.id, userId);
    } catch (err) {
      console.warn('[story] 상태 조회 실패:', (err as Error).message);
    }
  }
  return {
    conversation: detailConv,
    character,
    world,
    messages: getMessages(conv.id),
    emotions,
    clock,
    memories: listMemories(character.id, userId),
    stage: computeStage(character, world, clock, emotions),
    summaries: listSummariesByConversation(conv.id, userId),
    story,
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
    const clock = tickClock(world.id, userId);
    const scale = clock.mode === 'paused' ? 0 : clock.timeScale;
    if (scale <= 0) continue;

    const now = Date.now();
    const hoursSinceUser = ((now - Date.parse(conv.lastUserAt ?? conv.createdAt)) / 3600_000) * scale;
    const hoursSinceProactive = conv.lastProactiveAt
      ? ((now - Date.parse(conv.lastProactiveAt)) / 3600_000) * scale
      : Number.POSITIVE_INFINITY;

    if (hoursSinceUser >= 6 && hoursSinceProactive >= 6) {
      const seed = hashString(`${conv.id}:${conv.lastUserAt}:${Math.floor(now / 600_000)}`);
      const proactiveStartMs = Date.now();
      const result = await provider.generateProactive({
        character,
        world,
        clock,
        hoursElapsed: hoursSinceUser,
        seed,
      });
      try {
        logUsage({
          userId,
          conversationId: conv.id,
          characterId: character.id,
          kind: 'proactive',
          engine: result.engine,
          model: provider.model,
          promptText: `${character.name} 선제 연락 · ${character.personality} ${character.speechStyle}`,
          completionText: `${result.actionText} ${result.content}`,
          latencyMs: Date.now() - proactiveStartMs,
        });
      } catch {
        /* 사용량 로그 실패는 선제 연락을 막지 않는다 */
      }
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

  /* 11단계: 규칙 기반 콘텐츠 안전 필터 — 위험/자해/폭력/불법 입력은 역할극으로 진행하지 않고 안전 안내를 반환 */
  const safetySettings = getSafetySettings(userId);
  const safetyCheck = checkSafety(`${content} ${action}`.trim(), safetySettings);
  if (safetyCheck.blocked) {
    const clockStay = tickClock(world.id, userId);
    const ts = nowIso();
    const blockedUserMsg = insertMessageRow({
      conversationId: conv.id,
      role: 'user',
      content,
      actionText: action,
      engine: 'safety-filter',
      createdAt: ts,
    });
    const notice = buildSafetyBlockNotice({
      userId,
      characterId: character.id,
      conversationId: conv.id,
      check: safetyCheck,
      excerpt: content || action,
    });
    const safetyReply = insertMessageRow({
      conversationId: conv.id,
      role: 'character',
      content: notice.message,
      actionText: '',
      thought: '',
      choices: [],
      emotionDelta: {},
      memoriesUsed: [],
      memoriesExtracted: [],
      voiceMeta: null,
      proactive: false,
      engine: 'safety-filter',
      createdAt: new Date(Date.parse(ts) + 1).toISOString(),
    });
    db.prepare('UPDATE conversations SET last_message_at = ?, unread_count = 0 WHERE id = ?').run(
      safetyReply.createdAt,
      conv.id,
    );
    const emotionsNow = getEmotionState(userId, character.id);
    let storyNow = null;
    if (conv.mode === 'story') {
      try {
        storyNow = getStoryStateForConversation(conv.id, userId);
      } catch {
        storyNow = null;
      }
    }
    return {
      conversation: getConversationRow(conv.id)!,
      userMessage: blockedUserMsg,
      reply: safetyReply,
      emotions: emotionsNow,
      extractedMemories: [],
      usedMemories: [],
      conflicts: [],
      clock: clockStay,
      events: [],
      stage: computeStage(character, world, clockStay, emotionsNow),
      summary: null,
      summaryMemories: [],
      relationUpdates: [],
      secretReveals: [],
      secretGate: { lockedCount: 0, revealedCount: 0, blockedOtherCount: 0 },
      safety: notice,
      storyState: storyNow,
    };
  }

  const turnStartMs = Date.now();
  const clockBefore = tickClock(world.id, userId);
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
    /* 6단계: 충돌 쌍(기존 ↔ 새 기억)을 별도 테이블에 기록해 검토 UI 에서 해결할 수 있게 한다 */
    for (const old of conflicting) {
      createConflict({
        userId,
        characterId: character.id,
        oldMemoryId: old.id,
        newMemoryId: created.id,
        createdAt: nowIsoStr,
      });
    }
    extracted.push(created);
    existingMutable.push(created);
  }

  /* 1-b. 단기 → 장기 승격 규칙 (6단계: 중요도·접근 횟수·잠금 보호) */
  const nowMs = Date.parse(nowIsoStr);
  for (const m of existingMutable) {
    if (shouldPromoteShortTerm(m, nowMs)) {
      db.prepare(
        `UPDATE memories SET type = 'long_term', importance = MIN(100, importance + 5), updated_at = ? WHERE id = ?`,
      ).run(nowIsoStr, m.id);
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

  const query = `${content} ${action}`.trim();

  /* 7단계: 비밀 접근 제어(Secret Gate) — 공개 조건 충족 시에만 비밀을 공개하고 로그 기록 */
  const secretEval = evaluateSecretReveals({
    userId,
    character,
    world,
    conversationId: conv.id,
    text: query,
    trustValue: savedEmotions.values.trust ?? 0,
    messageExcerpt: truncate(content || action, 100),
    excludeMemoryIds: extracted.map((m) => m.id),
  });
  const revealedNowIds = new Set(secretEval.revealedMemories.map((m) => m.id));
  /* 아직 공개 조건을 충족하지 못한 비밀은 검색 후보에서도 제외해 API·프롬프트 유출을 막는다 */
  const searchPool = existingMutable.filter(
    (m) => !isSecretMemory(m) || revealedNowIds.has(m.id) || secretRevealedToPlayer(userId, m.id, character.id),
  );

  /* 4. 장기 기억 검색 — 6단계 하이브리드(키워드+BM25+로컬 임베딩) */
  const hits = searchMemories(searchPool, query, { nowIso: nowIsoStr, limit: 5, mode: 'hybrid' });

  /* 7단계: 대화 속 다른 캐릭터 언급·칭찬·험담·갈등·약속으로 관계 동적 갱신 */
  let relationUpdates: SendMessageResponse['relationUpdates'] = [];
  try {
    relationUpdates = applyConversationRelationUpdates(userId, world, character, query);
  } catch (err) {
    console.warn('[relations] 동적 관계 갱신 실패:', (err as Error).message);
  }

  /* 5. 응답 생성 (외부 LLM 실패 시 로컬 엔진 자동 폴백) — 모드·길이·말투 반영 */
  const provider = getProvider();
  const seed = hashString(`${conv.id}:${userMsgId}`);
  const firstReveal = secretEval.reveals[0] ?? null;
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
    mode: conv.mode,
    replyLength: conv.replyLength,
    formalityMode: conv.formalityMode,
    revealedSecret: firstReveal
      ? { memoryId: firstReveal.memoryId, content: firstReveal.content, conditionDetail: firstReveal.conditionDetail }
      : null,
    blockedSecretCount: secretEval.lockedCount,
  };

  let reply;
  let fallbackUsed = false;
  let aiNotice: string | null = null;
  const usedDeviceGemini = IS_STANDALONE && provider.kind === 'gemini' && provider.external;
  try {
    reply = await provider.generateReply(ctx);
  } catch (err) {
    fallbackUsed = true;
    reply = getLocalProvider().generateReplySync(ctx);
    if (usedDeviceGemini) aiNotice = describeGeminiFallback(err);
    console.warn('[ai] 외부 LLM 실패 → 로컬 엔진 폴백:', (err as Error).message);
  }

  /* 14단계: Gemini JSON 응답의 emotionDelta 를 캐릭터 감정 수치에 실제 반영 */
  let finalEmotions = savedEmotions;
  let finalValues = nextValues;
  if (reply.emotionDelta && Object.keys(reply.emotionDelta).length > 0) {
    finalValues = applyEmotionDelta(savedEmotions.values, reply.emotionDelta, savedEmotions.baseline);
    finalEmotions = saveEmotionState(userId, character.id, finalValues, savedEmotions.baseline, 'gemini-emotion');
  }

  /* 10단계: 턴별 토큰/추정 비용 사용량 로그 (본인 user_id 범위) */
  try {
    const promptEstimate = [
      character.name,
      character.personality,
      character.speechStyle,
      character.worldSetting,
      history.slice(-8).map((m) => `${m.role}: ${m.content} ${m.actionText}`).join(' '),
      hits.map((h) => h.content).join(' '),
      content,
      action,
    ].join(' ');
    logUsage({
      userId,
      conversationId: conv.id,
      characterId: character.id,
      kind: 'reply',
      engine: reply.engine,
      model: provider.model,
      promptText: promptEstimate,
      completionText: `${reply.actionText} ${reply.thought ?? ''} ${reply.content}`,
      usage: reply.usage,
      latencyMs: Date.now() - turnStartMs,
    });
  } catch (err) {
    console.warn('[usage] 사용량 로그 기록 실패:', (err as Error).message);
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
  const hitsById = new Map<string, Memory>([
    ...hits.map((h) => [h.id, h] as const),
    ...secretEval.revealedMemories.map((m) => [m.id, m] as const),
  ]);
  const usedMemories: MemoryHitBrief[] = reply.usedMemoryIds
    .map((id) => hitsById.get(id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => ({ ...memoryToBrief(m), score: m.score ?? 0 }));
  touchMemories(usedMemories.map((m) => m.id));

  /* 3-b. 이번 턴의 실제 감정 변화량 (UI 뱃지: 예 — 호감 +6 · 설렘 +4) */
  const actualDelta: Partial<Record<EmotionKey, number>> = {};
  for (const k of Object.keys(finalValues) as EmotionKey[]) {
    const diff = Math.round((finalValues[k] ?? 0) - (emotionRow.values[k] ?? 0));
    if (diff === 0) continue;
    if (Math.abs(diff) >= 2 || (analysis.delta[k] ?? 0) !== 0) actualDelta[k] = diff;
  }

  /* 8. 응답 메시지 저장 */
  const clockAfter = advanceClock(world.id, Math.min(0.05, 0.005 + reply.content.length / 8000), userId); // 대화 한 턴에 세계 시간 몇 분 경과
  const replyCreatedAt = new Date().toISOString();
  const replyMessage = insertMessageRow({
    conversationId: conv.id,
    role: 'character',
    content: reply.content,
    actionText: reply.actionText,
    thought: reply.thought ?? '',
    choices: reply.choices,
    emotionDelta: actualDelta as Record<string, number>,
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

  /* 11. 6단계: 일정 메시지 수(기본 12)마다 자동 대화 요약 → 장기/사건 기억 압축 저장 */
  let autoSummary: ConversationSummary | null = null;
  let summaryMemories: Memory[] = [];
  const initialConv = getConversationRow(conv.id)!;
  const totalMessages = countMessages(conv.id);
  if (totalMessages - initialConv.summaryCoveredCount >= AUTO_SUMMARY_EVERY_MESSAGES) {
    try {
      const summarized = await summarizeConversation(conv.id, userId, { auto: true });
      autoSummary = summarized.summary;
      summaryMemories = summarized.createdMemories;
    } catch (err) {
      console.warn('[summary] 자동 요약 실패:', (err as Error).message);
    }
  }

  let storyState = null;
  if (conv.mode === 'story') {
    try {
      storyState = getStoryStateForConversation(conv.id, userId);
    } catch {
      storyState = null;
    }
  }

  return {
    conversation: getConversationRow(conv.id)!,
    userMessage,
    reply: replyMessage,
    emotions: finalEmotions,
    extractedMemories: extracted,
    usedMemories,
    conflicts,
    clock: clockAfter,
    events,
    stage: computeStage(character, world, clockAfter, finalEmotions),
    summary: autoSummary,
    summaryMemories,
    relationUpdates,
    secretReveals: secretEval.reveals,
    secretGate: {
      lockedCount: secretEval.lockedCount,
      revealedCount: secretEval.reveals.length,
      blockedOtherCount: 0,
    },
    safety: null,
    storyState,
    aiNotice,
  };
}

/* ────────────────────────────────────────────────────────────
 * 5단계: 대화 세션 관리 · 재응답 · 되돌리기/편집/분기
 * 모든 함수는 대화 소유자(user_id)를 검증한다.
 * ──────────────────────────────────────────────────────────── */

function ownedConversation(conversationId: string, userId: string): Conversation {
  const conv = getConversationRow(conversationId);
  if (!conv) throw Object.assign(new Error('conversation not found'), { status: 404 });
  if (conv.userId !== userId) throw Object.assign(new Error('이 대화에 접근할 수 없습니다.'), { status: 403 });
  return conv;
}

function orderedMessageIds(conversationId: string): string[] {
  const rows = db
    .prepare('SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(conversationId) as { id: string }[];
  return rows.map((r) => r.id);
}

function refreshConversationAfterTrim(conversationId: string): { remaining: number; lastAt: string | null } {
  const remaining = countMessages(conversationId);
  const lastRow = db
    .prepare('SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .get(conversationId) as { created_at?: string } | undefined;
  const lastAt = lastRow?.created_at ?? null;
  if (lastAt) {
    db.prepare(
      'UPDATE conversations SET last_message_at = ?, summary_covered_count = MIN(summary_covered_count, ?) WHERE id = ?',
    ).run(lastAt, remaining, conversationId);
  } else {
    db.prepare('UPDATE conversations SET summary_covered_count = 0 WHERE id = ?').run(conversationId);
  }
  return { remaining, lastAt };
}

export function updateConversation(
  conversationId: string,
  userId: string,
  patch: {
    title?: string;
    mode?: ChatMode;
    replyLength?: ReplyLength;
    formalityMode?: FormalityMode;
    pinned?: boolean;
    archived?: boolean;
  },
): Conversation {
  ownedConversation(conversationId, userId);
  const sets: string[] = [];
  const params: (string | number)[] = [];
  if (patch.title !== undefined) {
    const title = String(patch.title).trim().slice(0, 80);
    if (!title) throw Object.assign(new Error('대화 제목을 입력해 주세요.'), { status: 400 });
    sets.push('title = ?');
    params.push(title);
  }
  if (patch.mode !== undefined) {
    if (!(CHAT_MODES as readonly string[]).includes(patch.mode)) {
      throw Object.assign(new Error('올바른 대화 모드가 아닙니다.'), { status: 400 });
    }
    sets.push('mode = ?');
    params.push(patch.mode);
  }
  if (patch.replyLength !== undefined) {
    if (!(REPLY_LENGTHS as readonly string[]).includes(patch.replyLength)) {
      throw Object.assign(new Error('올바른 응답 길이가 아닙니다.'), { status: 400 });
    }
    sets.push('reply_length = ?');
    params.push(patch.replyLength);
  }
  if (patch.formalityMode !== undefined) {
    if (!(FORMALITY_MODES as readonly string[]).includes(patch.formalityMode)) {
      throw Object.assign(new Error('올바른 말투 설정이 아닙니다.'), { status: 400 });
    }
    sets.push('formality_mode = ?');
    params.push(patch.formalityMode);
  }
  for (const flag of ['pinned', 'archived'] as const) {
    if (patch[flag] !== undefined) {
      sets.push(`${flag} = ?`);
      params.push(patch[flag] ? 1 : 0);
    }
  }
  if (sets.length === 0) return ownedConversation(conversationId, userId);
  params.push(conversationId);
  db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getConversationRow(conversationId)!;
}

export function deleteConversation(conversationId: string, userId: string): { ok: boolean; id: string } {
  ownedConversation(conversationId, userId);
  db.prepare('DELETE FROM conversations WHERE id = ?').run(conversationId);
  return { ok: true, id: conversationId };
}

/** 마지막 캐릭터 응답을 지우고 같은 사용자 메시지로 다시 생성한다. */
export async function regenerateReply(
  conversationId: string,
  userId: string,
  messageId?: string,
): Promise<RegenerateResponse> {
  const conv = ownedConversation(conversationId, userId);
  const character = characterRow(conv.characterId);
  if (!character) throw Object.assign(new Error('character not found'), { status: 404 });
  const world = worldOf(character);
  const messages = getMessages(conv.id);
  const last = messages[messages.length - 1];
  const target = messageId ? messages.find((m) => m.id === messageId) : last;
  if (!target || target.role !== 'character') {
    throw Object.assign(new Error('다시 생성할 캐릭터 응답을 찾을 수 없습니다.'), { status: 400 });
  }
  if (!last || target.id !== last.id) {
    throw Object.assign(new Error('마지막 응답만 다시 생성할 수 있습니다.'), { status: 409 });
  }
  const idx = messages.findIndex((m) => m.id === target.id);
  const prevMessages = messages.slice(0, idx);
  let userMsg: Message | null = null;
  for (let i = prevMessages.length - 1; i >= 0; i -= 1) {
    if (prevMessages[i].role === 'user') {
      userMsg = prevMessages[i];
      break;
    }
  }
  if (!userMsg) throw Object.assign(new Error('다시 생성할 사용자 메시지가 없습니다.'), { status: 400 });

  db.prepare('DELETE FROM messages WHERE id = ?').run(target.id);
  const regenStartMs = Date.now();

  const clockBefore = tickClock(world.id, userId);
  const emotions = getEmotionState(userId, character.id);
  const allMemories = listMemories(character.id, userId);
  const query = `${userMsg.content} ${userMsg.actionText}`.trim();
  const searchPool = allMemories.filter(
    (m) => !isSecretMemory(m) || secretRevealedToPlayer(userId, m.id, character.id),
  );
  const hits = searchMemories(searchPool, query, { limit: 5, mode: 'hybrid' });
  const intent = detectIntent(userMsg.content || userMsg.actionText);
  const mood = moodFromEmotions(emotions.values);
  const seed = hashString(`${conv.id}:${target.id}:regen:${Date.now()}`);
  const ctx: ReplyContext = {
    character,
    world,
    clock: clockBefore,
    history: prevMessages.slice(-30),
    userText: userMsg.content || userMsg.actionText,
    actionText: userMsg.actionText,
    memories: hits,
    emotions: emotions.values,
    emotionRow: emotions,
    intent,
    mood,
    seed,
    newMemoryIds: userMsg.memoriesExtracted.map((m) => m.id),
    mode: conv.mode,
    replyLength: conv.replyLength,
    formalityMode: conv.formalityMode,
    blockedSecretCount: allMemories.filter((m) => isSecretMemory(m) && !secretRevealedToPlayer(userId, m.id, character.id)).length,
  };
  const provider = getProvider();
  const usedDeviceGemini = IS_STANDALONE && provider.kind === 'gemini' && provider.external;
  let reply: Awaited<ReturnType<typeof provider.generateReply>>;
  let regenNotice: string | null = null;
  try {
    reply = await provider.generateReply(ctx);
  } catch (err) {
    reply = getLocalProvider().generateReplySync(ctx);
    if (usedDeviceGemini) regenNotice = describeGeminiFallback(err);
    console.warn('[ai] 외부 LLM 실패 → 로컬 엔진 폴백:', (err as Error).message);
  }
  /* 14단계: Gemini emotionDelta 반영 (재응답) */
  let regenEmotions = emotions;
  if (reply.emotionDelta && Object.keys(reply.emotionDelta).length > 0) {
    const nv = applyEmotionDelta(emotions.values, reply.emotionDelta, emotions.baseline);
    regenEmotions = saveEmotionState(userId, character.id, nv, emotions.baseline, 'gemini-emotion');
  }
  try {
    logUsage({
      userId,
      conversationId: conv.id,
      characterId: character.id,
      kind: 'regenerate',
      engine: reply.engine,
      model: provider.model,
      promptText: `${character.name} ${query} ${prevMessages.slice(-8).map((m) => m.content).join(' ')} ${hits.map((h) => h.content).join(' ')}`,
      completionText: `${reply.actionText} ${reply.thought ?? ''} ${reply.content}`,
      usage: reply.usage,
      latencyMs: Date.now() - regenStartMs,
    });
  } catch (err) {
    console.warn('[usage] 사용량 로그 기록 실패:', (err as Error).message);
  }
  const hitsById = new Map(hits.map((h) => [h.id, h]));
  const usedMemories: MemoryHitBrief[] = reply.usedMemoryIds
    .map((id) => hitsById.get(id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => ({ ...memoryToBrief(m), score: m.score ?? 0 }));
  touchMemories(usedMemories.map((m) => m.id));
  const clockAfter = advanceClock(world.id, Math.min(0.05, 0.005 + reply.content.length / 8000), userId);
  const replyCreatedAt = new Date().toISOString();
  const replyMessage = insertMessageRow({
    conversationId: conv.id,
    role: 'character',
    content: reply.content,
    actionText: reply.actionText,
    thought: reply.thought ?? '',
    choices: reply.choices,
    emotionDelta: {},
    memoriesUsed: usedMemories,
    voiceMeta: reply.voiceMeta,
    engine: reply.engine,
    createdAt: replyCreatedAt,
  });
  db.prepare('UPDATE conversations SET last_message_at = ?, unread_count = 0 WHERE id = ?').run(replyCreatedAt, conv.id);
  return {
    conversation: getConversationRow(conv.id)!,
    userMessage: userMsg,
    reply: replyMessage,
    emotions: regenEmotions,
    usedMemories,
    clock: clockAfter,
    stage: computeStage(character, world, clockAfter, regenEmotions),
    aiNotice: regenNotice,
  };
}

/** messageId 와 그 이후의 모든 메시지를 삭제한다 (이전 턴 되돌리기). */
export function undoFromMessage(conversationId: string, userId: string, messageId: string): UndoResponse {
  ownedConversation(conversationId, userId);
  const ids = orderedMessageIds(conversationId);
  const idx = ids.indexOf(messageId);
  if (idx < 0) throw Object.assign(new Error('메시지를 찾을 수 없습니다.'), { status: 404 });
  const toDelete = ids.slice(idx);
  for (const id of toDelete) db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  refreshConversationAfterTrim(conversationId);
  return {
    ok: true,
    deletedCount: toDelete.length,
    conversation: getConversationRow(conversationId)!,
    messages: getMessages(conversationId),
  };
}

/** 사용자 메시지를 편집한 것으로 되돌리고 그 자리에서 다시 전송한다. */
export async function editFromMessage(
  conversationId: string,
  userId: string,
  messageId: string,
  input: SendMessageInput,
): Promise<SendMessageResponse> {
  ownedConversation(conversationId, userId);
  const ids = orderedMessageIds(conversationId);
  const idx = ids.indexOf(messageId);
  if (idx < 0) throw Object.assign(new Error('메시지를 찾을 수 없습니다.'), { status: 404 });
  const target = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as Record<string, unknown> | undefined;
  if (!target || String(target.role) !== 'user') {
    throw Object.assign(new Error('사용자 메시지만 편집할 수 있습니다.'), { status: 400 });
  }
  const toDelete = ids.slice(idx);
  for (const id of toDelete) db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  refreshConversationAfterTrim(conversationId);
  return sendMessage(conversationId, userId, input);
}

/** messageId 시점까지의 메시지를 복사해 새 대화 세션으로 분기한다. */
export function branchFromMessage(conversationId: string, userId: string, messageId: string): BranchResponse {
  const conv = ownedConversation(conversationId, userId);
  const all = getMessages(conv.id);
  const idx = all.findIndex((m) => m.id === messageId);
  if (idx < 0) throw Object.assign(new Error('메시지를 찾을 수 없습니다.'), { status: 404 });
  const slice = all.slice(0, idx + 1);
  const character = characterRow(conv.characterId);
  const newId = uid('conv');
  const now = nowIso();
  const title = `${(conv.title || character?.name || '대화').slice(0, 70)} (분기)`;
  const lastUser = [...slice].reverse().find((m) => m.role === 'user');
  db.prepare(
    `INSERT INTO conversations(id, character_id, world_id, user_id, title, unread_count, last_message_at, last_user_at, last_proactive_at, created_at, mode, reply_length, formality_mode)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?)`,
  ).run(
    newId,
    conv.characterId,
    conv.worldId,
    userId,
    title,
    now,
    lastUser?.createdAt ?? now,
    now,
    conv.mode,
    conv.replyLength,
    conv.formalityMode,
  );
  for (const m of slice) {
    insertMessageRow({
      conversationId: newId,
      role: m.role,
      content: m.content,
      actionText: m.actionText,
      thought: m.thought,
      choices: m.choices,
      emotionDelta: m.emotionDelta as Record<string, number>,
      memoriesUsed: m.memoriesUsed,
      memoriesExtracted: m.memoriesExtracted,
      voiceMeta: m.voiceMeta,
      proactive: m.proactive,
      engine: m.engine,
      createdAt: m.createdAt,
    });
  }
  return {
    conversation: getConversationRow(newId)!,
    sourceConversationId: conv.id,
    messageCount: slice.length,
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
