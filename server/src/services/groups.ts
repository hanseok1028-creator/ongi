/**
 * 8단계: 단체 대화(Group Chat) 서비스
 * · 같은 세계관의 2~3명 캐릭터를 한 방에서 대화시키고,
 *   각 캐릭터가 자신의 기억·감정·다른 멤버와의 관계만 참조해 순서대로 반응한다.
 * · 비밀 접근 제어(Secret Gate)는 단체 대화에서도 동일하게 강제된다:
 *   다른 멤버의 비밀(shared_with/명시 공개 허용 전)은 프롬프트·응답 어디에도 전달되지 않는다.
 * · 모든 그룹·메시지는 user_id + world_id 로 격리된다.
 */
import {
  CHAT_MODES,
  MEMORY_TYPE_META,
  type Character,
  type ChatMode,
  type Conversation,
  type EmotionKey,
  type GroupConversation,
  type GroupCreateRequest,
  type GroupDetailResponse,
  type GroupMember,
  type GroupMessage,
  type GroupSecretGateMember,
  type GroupSendResponse,
  type Memory,
  type MemoryHitBrief,
  type Message,
  type RelationBadge,
  type World,
  type WorldClock,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { IS_STANDALONE } from '../config.js';
import {
  memoryToBrief,
  rowToCharacter,
  rowToGroup,
  rowToGroupMember,
  rowToGroupMessage,
  rowToWorld,
} from '../mappers.js';
import { nowIso, truncate, uid } from '../util.js';
import { getClock, tickClock, advanceClock } from './store.js';
import {
  getEmotionState,
  listMemories,
  saveEmotionState,
} from './memoryStore.js';
import { canCharacterKnowSecret, isSecretMemory, secretMemoriesOf } from './secrets.js';
import { listEffectiveRelations } from './relations.js';
import { describeGeminiFallback, getProvider, getLocalProvider } from '../ai/provider.js';
import { analyzeEmotion, applyEmotionDelta, moodFromEmotions } from '../ai/emotion.js';
import { detectIntent } from '../ai/local-engine.js';
import { searchMemories } from '../ai/memory.js';
import { extractKeywords, hashString, tokenizeWords } from '../ai/text.js';
import type { ReplyContext } from '../ai/types.js';
import { buildSafetyBlockNotice, checkSafety, getSafetySettings } from './safety.js';
import { logUsage } from './usage.js';

type Row = Record<string, unknown>;

function characterRow(id: string): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Row | undefined;
  return row ? rowToCharacter(row) : null;
}

function worldOfId(worldId: string): World | null {
  const row = db.prepare('SELECT * FROM worlds WHERE id = ?').get(worldId) as Row | undefined;
  return row ? rowToWorld(row) : null;
}

function accessible(userId: string, ch: Character | null): boolean {
  if (!ch) return false;
  return ch.isPublic || ch.ownerId === userId;
}

function worldAccessible(userId: string, w: World | null): boolean {
  if (!w) return false;
  return w.isBuiltin || w.createdBy === userId;
}

function memberRows(groupId: string) {
  return db
    .prepare(
      `SELECT gm.group_id, gm.character_id, gm.sort_order, gm.joined_at,
              c.name, c.image_url, c.color, c.tagline, c.world_id, c.is_public, c.owner_id
       FROM group_members gm JOIN characters c ON c.id = gm.character_id
       WHERE gm.group_id = ? ORDER BY gm.sort_order ASC, gm.rowid ASC`,
    )
    .all(groupId) as Row[];
}

function groupMembers(groupId: string, userId: string): GroupMember[] {
  return memberRows(groupId).map((r) => {
    const m = rowToGroupMember(r);
    const memCount = db
      .prepare('SELECT COUNT(*) AS c FROM memories WHERE user_id = ? AND character_id = ?')
      .get(userId, m.characterId) as { c: number };
    return { ...m, memoryCount: Number(memCount.c) };
  });
}

function decodeGroup(row: Row, userId: string): GroupConversation {
  const g = rowToGroup(row);
  const w = worldOfId(g.worldId);
  const last = db
    .prepare('SELECT role, character_name, content FROM group_messages WHERE group_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .get(g.id) as { role: string; character_name: string; content: string } | undefined;
  const count = db.prepare('SELECT COUNT(*) AS c FROM group_messages WHERE group_id = ?').get(g.id) as { c: number };
  return {
    ...g,
    members: groupMembers(g.id, userId),
    world: w ?? undefined,
    lastMessagePreview: last ? truncate(last.content, 60) : '',
    lastMessageRole: last?.role as GroupConversation['lastMessageRole'],
    lastSpeakerName: last?.character_name ?? undefined,
    messageCount: Number(count.c),
  };
}

export function listGroups(userId: string): GroupConversation[] {
  const rows = db
    .prepare('SELECT * FROM group_conversations WHERE user_id = ? ORDER BY last_message_at DESC')
    .all(userId) as Row[];
  return rows.map((r) => decodeGroup(r, userId));
}

function ownedGroupRow(groupId: string, userId: string): Row {
  const row = db.prepare('SELECT * FROM group_conversations WHERE id = ?').get(groupId) as Row | undefined;
  if (!row) throw Object.assign(new Error('단체 대화방을 찾을 수 없습니다.'), { status: 404 });
  if (String(row.user_id) !== userId) throw Object.assign(new Error('이 단체 대화방에 접근할 수 없습니다.'), { status: 403 });
  return row;
}

export function createGroup(userId: string, input: GroupCreateRequest): GroupConversation {
  const rawIds = Array.isArray(input.characterIds) ? input.characterIds.map(String) : [];
  const ids = [...new Set(rawIds)].filter(Boolean);
  if (ids.length < 2) throw Object.assign(new Error('단체 대화는 같은 세계관의 캐릭터 2~3명을 선택해야 합니다.'), { status: 400 });
  if (ids.length > 3) throw Object.assign(new Error('단체 대화는 한 방에 최대 3명까지 참여할 수 있습니다.'), { status: 400 });
  const chars: Character[] = [];
  for (const id of ids) {
    const ch = characterRow(id);
    if (!ch || !accessible(userId, ch)) throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
    chars.push(ch);
  }
  const worldId = chars[0].worldId;
  if (chars.some((c) => c.worldId !== worldId)) {
    throw Object.assign(new Error('같은 세계관의 캐릭터끼리만 단체 대화를 만들 수 있습니다.'), { status: 400 });
  }
  const world = worldOfId(worldId);
  if (!worldAccessible(userId, world)) throw Object.assign(new Error('세계관을 찾을 수 없습니다.'), { status: 404 });

  const mode: ChatMode = input.mode && (CHAT_MODES as readonly string[]).includes(input.mode) ? input.mode : 'free';
  const title = (input.title ?? '').trim().slice(0, 80) || `${chars.map((c) => c.name).join(' · ')} 단체방`;
  const id = uid('grp');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO group_conversations(id, user_id, world_id, title, mode, created_at, updated_at, last_message_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, worldId, title, mode, ts, ts, ts);
  chars.forEach((c, i) => {
    db.prepare('INSERT INTO group_members(group_id, character_id, sort_order, joined_at) VALUES (?, ?, ?, ?)').run(
      id,
      c.id,
      i,
      ts,
    );
  });
  /* 첫 시스템 인사 메시지 */
  db.prepare(
    `INSERT INTO group_messages(id, group_id, role, character_id, character_name, content, action_text, thought_text, emotion_delta, memories_used, secret_reveal, created_at)
     VALUES (?, ?, 'system', NULL, '시스템', ?, '', '', '{}', '[]', 0, ?)`,
  ).run(
    uid('gmsg'),
    id,
    `${chars.map((c) => c.name).join(', ')}이(가) 한 방에 모였습니다. 비밀은 각자의 기억 속에 안전하게 보관됩니다.`,
    ts,
  );
  return decodeGroup(ownedGroupRow(id, userId), userId);
}

export function updateGroup(userId: string, groupId: string, patch: { title?: string }): GroupConversation {
  ownedGroupRow(groupId, userId);
  if (patch.title !== undefined) {
    const title = String(patch.title).trim().slice(0, 80);
    if (!title) throw Object.assign(new Error('단체방 제목을 입력해 주세요.'), { status: 400 });
    db.prepare('UPDATE group_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      title,
      nowIso(),
      groupId,
      userId,
    );
  }
  return decodeGroup(ownedGroupRow(groupId, userId), userId);
}

export function deleteGroup(userId: string, groupId: string): { ok: boolean; id: string } {
  ownedGroupRow(groupId, userId);
  db.prepare('DELETE FROM group_conversations WHERE id = ? AND user_id = ?').run(groupId, userId);
  return { ok: true, id: groupId };
}

function groupMessages(groupId: string): GroupMessage[] {
  const rows = db
    .prepare('SELECT * FROM group_messages WHERE group_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(groupId) as Row[];
  return rows.map(rowToGroupMessage);
}

function memberCharacters(groupId: string, userId: string): Character[] {
  const out: Character[] = [];
  for (const r of memberRows(groupId)) {
    const ch = characterRow(String(r.character_id));
    if (ch && accessible(userId, ch)) out.push(ch);
  }
  return out;
}

/** 멤버별 비밀 게이트 상태 (내용 없이 개수만) */
export function computeGroupSecretGate(userId: string, members: Character[]): GroupSecretGateMember[] {
  const ids = members.map((m) => m.id);
  return members.map((member) => {
    const ownSecrets = secretMemoriesOf(userId, member.id);
    const sharedOwn = ownSecrets.filter((s) => ids.some((id) => id !== member.id && canCharacterKnowSecret(userId, s, id)));
    const ownHiddenSecrets = ownSecrets.length - sharedOwn.length;
    let otherBlocked = 0;
    let otherAllowed = 0;
    for (const other of members) {
      if (other.id === member.id) continue;
      for (const s of secretMemoriesOf(userId, other.id)) {
        if (isSecretMemory(s) && canCharacterKnowSecret(userId, s, member.id)) otherAllowed += 1;
        else otherBlocked += 1;
      }
    }
    return {
      memberId: member.id,
      memberName: member.name,
      blockedSecrets: otherBlocked + ownHiddenSecrets,
      ownHiddenSecrets,
      allowedSecrets: otherAllowed + sharedOwn.length,
    };
  });
}

export function getGroupDetail(userId: string, groupId: string): GroupDetailResponse {
  const row = ownedGroupRow(groupId, userId);
  const group = decodeGroup(row, userId);
  const world = worldOfId(group.worldId);
  if (!world) throw Object.assign(new Error('세계관을 찾을 수 없습니다.'), { status: 404 });
  const chars = memberCharacters(groupId, userId);
  const clock: WorldClock = tickClock(world.id, userId);
  const memberIds = new Set(chars.map((c) => c.id));
  const relations = listEffectiveRelations(userId, world.id).filter(
    (r) => memberIds.has(r.fromCharacterId) && memberIds.has(r.toCharacterId),
  );
  const secretGate = computeGroupSecretGate(userId, chars);
  const members = groupMembers(groupId, userId).map((m) => ({
    ...m,
    secretBlockedCount: secretGate.find((g) => g.memberId === m.characterId)?.blockedSecrets ?? 0,
  }));
  return {
    group: { ...group, members },
    world,
    members,
    messages: groupMessages(groupId),
    relations,
    secretGate,
    clock,
  };
}

function aliasesFor(name: string): string[] {
  const clean = name.trim();
  const out = new Set<string>([clean]);
  if (clean.length >= 3) {
    out.add(clean.slice(1));
    out.add(clean.slice(-2));
  }
  return [...out].filter((a) => a.length >= 2);
}

function insertGroupMessage(input: {
  groupId: string;
  role: GroupMessage['role'];
  characterId: string | null;
  characterName: string;
  content: string;
  actionText?: string;
  thought?: string;
  emotionDelta?: Partial<Record<EmotionKey, number>>;
  memoriesUsed?: MemoryHitBrief[];
  secretReveal?: boolean;
  createdAt?: string;
}): GroupMessage {
  const id = uid('gmsg');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO group_messages(id, group_id, role, character_id, character_name, content, action_text, thought_text, emotion_delta, memories_used, secret_reveal, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.groupId,
    input.role,
    input.characterId,
    input.characterName,
    input.content,
    input.actionText ?? '',
    input.thought ?? '',
    JSON.stringify(input.emotionDelta ?? {}),
    JSON.stringify(input.memoriesUsed ?? []),
    input.secretReveal ? 1 : 0,
    ts,
  );
  return rowToGroupMessage(db.prepare('SELECT * FROM group_messages WHERE id = ?').get(id) as Row);
}

/** 비밀 유출 안전망: 금지된 비밀 내용이 응답 텍스트에 포함되면 안전한 문장으로 대체한다. */
function containsForbiddenSecret(text: string, forbidden: Memory[]): Memory | null {
  const norm = text.replace(/\s+/g, ' ').trim();
  if (!norm) return null;
  for (const s of forbidden) {
    const content = s.content.replace(/\s+/g, ' ').trim();
    const probe = content.length >= 12 ? content.slice(0, 12) : content;
    if (probe.length >= 4 && norm.includes(probe)) return s;
    const kwMatches = s.keywords.filter((k) => k.length >= 2 && norm.includes(k));
    if (kwMatches.length >= 2 && norm.length < 400) return s;
  }
  return null;
}

export async function sendGroupMessage(
  userId: string,
  groupId: string,
  input: { content: string; actionText?: string },
): Promise<GroupSendResponse> {
  const row = ownedGroupRow(groupId, userId);
  const group = rowToGroup(row);
  const world = worldOfId(group.worldId);
  if (!world) throw Object.assign(new Error('세계관을 찾을 수 없습니다.'), { status: 404 });
  const content = String(input.content ?? '').trim().slice(0, 2000);
  const action = String(input.actionText ?? '').trim().slice(0, 500);
  if (!content && !action) throw Object.assign(new Error('메시지 내용이 비어 있습니다.'), { status: 400 });

  /* 11단계: 단체 대화에서도 동일한 규칙 기반 안전 필터 적용 */
  const safetyCheck = checkSafety(`${content} ${action}`.trim(), getSafetySettings(userId));
  if (safetyCheck.blocked) {
    const tsBlock = nowIso();
    const blockedUser = insertGroupMessage({
      groupId,
      role: 'user',
      characterId: null,
      characterName: '플레이어',
      content,
      actionText: action,
      createdAt: tsBlock,
    });
    const notice = buildSafetyBlockNotice({
      userId,
      characterId: null,
      conversationId: null,
      check: safetyCheck,
      excerpt: content || action,
    });
    const safetyMsg = insertGroupMessage({
      groupId,
      role: 'system',
      characterId: null,
      characterName: '안전 안내',
      content: notice.message,
      createdAt: new Date(Date.parse(tsBlock) + 1).toISOString(),
    });
    return {
      group: decodeGroup(ownedGroupRow(groupId, userId), userId),
      userMessage: blockedUser,
      replies: [safetyMsg],
      secretGate: { blockedSecrets: 0, perMember: [] },
      clock: getClock(world.id, userId),
      safety: notice,
    };
  }

  const chars = memberCharacters(groupId, userId);
  if (chars.length < 2) throw Object.assign(new Error('단체 대화 멤버가 부족합니다.'), { status: 400 });
  const clockBefore = tickClock(world.id, userId);
  const ts = nowIso();
  const query = `${content} ${action}`.trim();

  const userMessage = insertGroupMessage({
    groupId,
    role: 'user',
    characterId: null,
    characterName: '플레이어',
    content,
    actionText: action,
    createdAt: ts,
  });

  const historyMsgs = groupMessages(groupId);
  const history: Message[] = historyMsgs.slice(-16).map((m) => ({
    id: m.id,
    conversationId: groupId,
    role: m.role === 'character' ? 'character' : m.role === 'user' ? 'user' : 'system',
    content: m.characterId ? `${m.characterName}: ${m.content}` : m.content,
    actionText: m.actionText,
    thought: m.thought,
    choices: [],
    emotionDelta: m.emotionDelta,
    memoriesUsed: m.memoriesUsed,
    memoriesExtracted: [],
    voiceMeta: null,
    proactive: false,
    engine: 'local',
    createdAt: m.createdAt,
  }));

  /* 사용자가 특정 멤버를 이름으로 부르면 그 멤버가 먼저 반응하도록 순서 조정 */
  const mentionedFirst = chars.find((c) => aliasesFor(c.name).some((a) => content.includes(a)));
  const order = mentionedFirst ? [mentionedFirst, ...chars.filter((c) => c.id !== mentionedFirst.id)] : chars;
  const allMemberIds = chars.map((c) => c.id);
  const relations = listEffectiveRelations(userId, world.id);

  const provider = getProvider();
  const usedDeviceGemini = IS_STANDALONE && provider.kind === 'gemini' && provider.external;
  let aiNotice: string | null = null;
  const replies: GroupMessage[] = [];
  const perMember: GroupSendResponse['secretGate']['perMember'] = [];
  let totalBlocked = 0;

  for (const member of order) {
    const memberMemories = listMemories(member.id, userId);
    const ownSecrets = memberMemories.filter(isSecretMemory);
    const allowedOwnSecrets = ownSecrets.filter((s) =>
      allMemberIds.some((id) => id !== member.id && canCharacterKnowSecret(userId, s, id)),
    );
    const hiddenOwnSecrets = ownSecrets.filter((s) => !allowedOwnSecrets.some((a) => a.id === s.id));
    const otherKnownSecrets: Memory[] = [];
    const otherBlockedSecrets: Memory[] = [];
    for (const other of chars) {
      if (other.id === member.id) continue;
      for (const s of secretMemoriesOf(userId, other.id)) {
        if (canCharacterKnowSecret(userId, s, member.id)) otherKnownSecrets.push(s);
        else otherBlockedSecrets.push(s);
      }
    }
    const blockedSecrets = hiddenOwnSecrets.length + otherBlockedSecrets.length;
    totalBlocked += blockedSecrets;

    /* 이 캐릭터가 참조할 수 있는 기억: 자신의 비밀이 아닌 기억 + 명시 공유된 비밀만. 다른 멤버의 비밀·사적 기억은 절대 제외 */
    const allowedMemories = [
      ...memberMemories.filter((m) => !isSecretMemory(m)),
      ...allowedOwnSecrets,
      ...otherKnownSecrets,
    ];
    const hits = searchMemories(allowedMemories, query, { limit: 3, mode: 'hybrid' });
    /* 추가 안전장치: 검색 결과에 금지 비밀이 섞이지 않았는지 다시 확인 */
    const allowedIds = new Set(allowedMemories.map((m) => m.id));
    const safeHits = hits.filter((h) => allowedIds.has(h.id));

    const emotionRow = getEmotionState(userId, member.id);
    const analysis = analyzeEmotion(query);
    const nextValues = applyEmotionDelta(emotionRow.values, analysis.delta, emotionRow.baseline);
    const savedEmotions = saveEmotionState(
      userId,
      member.id,
      nextValues,
      emotionRow.baseline,
      analysis.triggers.length > 0 ? analysis.triggers.join(', ') : null,
    );

    const relationHints = chars
      .filter((o) => o.id !== member.id)
      .map((o) => {
        const rel = relations.find((r) => r.fromCharacterId === member.id && r.toCharacterId === o.id);
        const badge: RelationBadge = rel?.badge ?? {
          key: 'acquaintance',
          label: '지인',
          emoji: '🙂',
          color: '#A78BFA',
          description: '기본 관계',
        };
        return {
          otherId: o.id,
          otherName: o.name,
          badge,
          intimacy: rel?.intimacy ?? 50,
          trust: rel?.trust ?? 50,
          conflict: rel?.conflict ?? 0,
        };
      });

    const seed = hashString(`${groupId}:${userMessage.id}:${member.id}`);
    const ctx: ReplyContext = {
      character: member,
      world,
      clock: clockBefore,
      history,
      userText: content || action,
      actionText: action,
      memories: safeHits,
      emotions: nextValues,
      emotionRow: savedEmotions,
      intent: detectIntent(content || action),
      mood: moodFromEmotions(nextValues),
      seed,
      newMemoryIds: [],
      mode: group.mode,
      replyLength: 'normal',
      formalityMode: 'auto',
      group: {
        groupId,
        memberNames: chars.map((c) => c.name),
        otherMembers: chars.filter((c) => c.id !== member.id).map((c) => c.name),
        relationHints: relationHints.map((h) => ({
          otherId: h.otherId,
          otherName: h.otherName,
          badgeLabel: h.badge.label,
          intimacy: h.intimacy,
          trust: h.trust,
          conflict: h.conflict,
        })),
        blockedSecrets,
        allowedSecretCount: allowedOwnSecrets.length + otherKnownSecrets.length,
      },
    };

    let gen: Awaited<ReturnType<typeof provider.generateReply>>;
    const memberStartMs = Date.now();
    try {
      gen = await provider.generateReply(ctx);
    } catch (err) {
      gen = getLocalProvider().generateReplySync(ctx);
      if (usedDeviceGemini && !aiNotice) aiNotice = describeGeminiFallback(err);
    }
    /* 14단계: Gemini emotionDelta 반영 (단체 대화) */
    let memberEmotions = savedEmotions;
    let memberValues = nextValues;
    if (gen.emotionDelta && Object.keys(gen.emotionDelta).length > 0) {
      memberValues = applyEmotionDelta(savedEmotions.values, gen.emotionDelta, savedEmotions.baseline);
      memberEmotions = saveEmotionState(userId, member.id, memberValues, savedEmotions.baseline, 'gemini-emotion');
    }
    try {
      logUsage({
        userId,
        groupId,
        characterId: member.id,
        kind: 'group_reply',
        engine: gen.engine,
        model: provider.model,
        promptText: `${member.name} ${query} ${safeHits.map((h) => h.content).join(' ')}`,
        completionText: `${gen.actionText} ${gen.thought ?? ''} ${gen.content}`,
        usage: gen.usage,
        latencyMs: Date.now() - memberStartMs,
      });
    } catch (err) {
      console.warn('[usage] 단체 대화 사용량 로그 실패:', (err as Error).message);
    }

    /* API 응답 안전망: 금지 비밀이 응답에 새어 나오면 차단 */
    const forbidden = [...hiddenOwnSecrets, ...otherBlockedSecrets];
    const leak = containsForbiddenSecret(`${gen.actionText} ${gen.thought ?? ''} ${gen.content}`, forbidden);
    if (leak) {
      gen = getLocalProvider().generateReplySync({ ...ctx, memories: [], userText: '조심스럽게 화제를 돌려', intent: 'default' });
    }

    const actualDelta: Partial<Record<EmotionKey, number>> = {};
    for (const k of Object.keys(memberValues) as EmotionKey[]) {
      const diff = Math.round((memberValues[k] ?? 0) - (emotionRow.values[k] ?? 0));
      if (diff !== 0) actualDelta[k] = diff;
    }

    const usedMemories: MemoryHitBrief[] = safeHits
      .filter((h) => gen.usedMemoryIds.includes(h.id))
      .map((h) => ({ ...memoryToBrief(h), score: h.score ?? 0 }));

    const reply = insertGroupMessage({
      groupId,
      role: 'character',
      characterId: member.id,
      characterName: member.name,
      content: gen.content,
      actionText: gen.actionText,
      thought: gen.thought ?? '',
      emotionDelta: actualDelta,
      memoriesUsed: usedMemories,
      secretReveal: false,
      createdAt: new Date().toISOString(),
    });
    replies.push(reply);
    perMember.push({
      characterId: member.id,
      characterName: member.name,
      blockedSecrets,
      allowedSecrets: allowedOwnSecrets.length + otherKnownSecrets.length,
      usedMemoryIds: safeHits.map((h) => h.id),
      relationHints,
    });
  }

  const clockAfter = advanceClock(world.id, 0.01, userId);
  const doneAt = new Date().toISOString();
  db.prepare('UPDATE group_conversations SET last_message_at = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    doneAt,
    doneAt,
    groupId,
    userId,
  );

  return {
    group: decodeGroup(ownedGroupRow(groupId, userId), userId),
    userMessage,
    replies,
    secretGate: { blockedSecrets: totalBlocked, perMember },
    clock: clockAfter,
    aiNotice,
  };
}

/** 관계 힌트 문장을 로컬 엔진이 쓸 수 있도록 공개 */
export function relationHintSentence(hint: { otherName: string; badgeLabel: string; intimacy: number; trust: number; conflict: number }): string {
  return `${hint.otherName}와는 ${hint.badgeLabel} 같은 사이야. (친밀도 ${hint.intimacy} · 신뢰 ${hint.trust} · 갈등 ${hint.conflict})`;
}

export function keywordsOf(text: string): string[] {
  return extractKeywords(text, 5);
}

export function tokensOf(text: string): string[] {
  return tokenizeWords(text);
}

export function memoryTypeLabel(m: Memory): string {
  return MEMORY_TYPE_META[m.type].label;
}
