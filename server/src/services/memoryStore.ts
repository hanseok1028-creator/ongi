import {
  EMOTIONS,
  MEMORY_TYPE_META,
  type ConversationSummary,
  type ConversationSummaryHighlights,
  type EmotionKey,
  type EmotionStateRow,
  type Memory,
  type MemoryAccessScope,
  type MemoryConflict,
  type MemoryConflictStatus,
  type MemoryType,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToConflict, rowToEmotionState, rowToMemory, rowToSummary } from '../mappers.js';
import { defaultBaseline, zeroEmotions, type EmotionValues } from '../ai/emotion.js';
import { extractKeywords } from '../ai/text.js';
import { nowIso, safeJsonParse, uid } from '../util.js';

/* ── 감정 상태: 사용자별 (user_id, character_id) 격리 ─────── */
export function getEmotionState(userId: string, characterId: string): EmotionStateRow {
  const row = db.prepare('SELECT * FROM emotion_states WHERE user_id = ? AND character_id = ?').get(userId, characterId);
  if (row) return rowToEmotionState(row as Record<string, unknown>);
  return resetEmotionState(userId, characterId);
}

export function resetEmotionState(
  userId: string,
  characterId: string,
  baselinePatch?: Partial<Record<EmotionKey, number>>,
): EmotionStateRow {
  const existing = db
    .prepare('SELECT * FROM emotion_states WHERE user_id = ? AND character_id = ?')
    .get(userId, characterId) as Record<string, unknown> | undefined;
  const baseline: Partial<Record<EmotionKey, number>> =
    baselinePatch ?? (existing ? safeJsonParse(existing.baseline, {}) : {});
  const merged = { ...defaultBaseline(), ...baseline };
  const values = zeroEmotions();
  for (const k of EMOTIONS) values[k] = Math.round(merged[k] ?? 0);
  db.prepare('DELETE FROM emotion_states WHERE user_id = ? AND character_id = ?').run(userId, characterId);
  db.prepare(
    `INSERT INTO emotion_states(user_id, character_id, ${EMOTIONS.join(', ')}, baseline, last_trigger, updated_at)
     VALUES (?, ?, ${EMOTIONS.map(() => '?').join(', ')}, ?, NULL, ?)`,
  ).run(userId, characterId, ...EMOTIONS.map((k) => values[k]), JSON.stringify(merged), nowIso());
  return getEmotionState(userId, characterId);
}

export function saveEmotionState(
  userId: string,
  characterId: string,
  values: EmotionValues,
  baseline: Partial<Record<EmotionKey, number>>,
  lastTrigger: string | null,
): EmotionStateRow {
  db.prepare(
    `UPDATE emotion_states SET ${EMOTIONS.map((k) => `${k} = ?`).join(', ')}, baseline = ?, last_trigger = ?, updated_at = ?
     WHERE user_id = ? AND character_id = ?`,
  ).run(
    ...EMOTIONS.map((k) => Math.round(values[k] ?? 0)),
    JSON.stringify(baseline),
    lastTrigger,
    nowIso(),
    userId,
    characterId,
  );
  return getEmotionState(userId, characterId);
}

/* ── 기억: 사용자별(user_id) + 캐릭터별 격리 ──────────────── */
export function listMemories(characterId: string, userId: string): Memory[] {
  const rows = db
    .prepare(
      'SELECT * FROM memories WHERE user_id = ? AND character_id = ? ORDER BY pinned DESC, importance DESC, created_at DESC',
    )
    .all(userId, characterId) as Record<string, unknown>[];
  return rows.map(rowToMemory);
}

export function getMemory(id: string): Memory | null {
  const row = db.prepare('SELECT * FROM memories WHERE id = ?').get(id);
  return row ? rowToMemory(row as Record<string, unknown>) : null;
}

export function countsByType(memories: Memory[]): Record<MemoryType, number> & { total: number } {
  const counts = Object.fromEntries(Object.keys(MEMORY_TYPE_META).map((k) => [k, 0])) as Record<MemoryType, number> & {
    total: number;
  };
  counts.total = memories.length;
  for (const m of memories) counts[m.type] = (counts[m.type] ?? 0) + 1;
  return counts;
}

export interface InsertMemoryInput {
  userId: string;
  characterId: string;
  worldId: string;
  conversationId?: string | null;
  type: MemoryType;
  content: string;
  keywords?: string[];
  importance?: number;
  pinned?: boolean;
  locked?: boolean;
  accessScope?: MemoryAccessScope;
  conflictFlag?: boolean;
  sourceMessageId?: string | null;
  createdAt?: string;
}

export function insertMemory(input: InsertMemoryInput): Memory {
  const meta = MEMORY_TYPE_META[input.type];
  const id = uid('mem');
  const ts = input.createdAt ?? nowIso();
  const keywords = [...new Set([...(input.keywords ?? []), ...extractKeywords(input.content, 5)])].slice(0, 10);
  const scope = input.accessScope ?? (input.type === 'secret' ? 'secret' : meta.defaultScope);
  db.prepare(
    `INSERT INTO memories(
      id, user_id, character_id, world_id, conversation_id, type, content, keywords, importance, pinned, locked,
      access_scope, conflict_flag, source_message_id, created_at, updated_at, last_accessed_at, access_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
  ).run(
    id,
    input.userId,
    input.characterId,
    input.worldId,
    input.conversationId ?? null,
    input.type,
    input.content,
    JSON.stringify(keywords),
    Math.max(0, Math.min(100, Math.round(input.importance ?? meta.defaultImportance))),
    input.pinned ? 1 : 0,
    input.locked ? 1 : 0,
    scope,
    input.conflictFlag ? 1 : 0,
    input.sourceMessageId ?? null,
    ts,
    ts,
  );
  return getMemory(id)!;
}

export function touchMemories(ids: string[]): void {
  const ts = nowIso();
  for (const id of ids) {
    db.prepare('UPDATE memories SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?').run(ts, id);
  }
}

export function markConflict(ids: string[]): void {
  for (const id of ids) db.prepare('UPDATE memories SET conflict_flag = 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
}

/* ── 6단계: 기억 충돌 쌍 ─────────────────────────────────── */
export function createConflict(input: {
  userId: string;
  characterId: string;
  oldMemoryId: string;
  newMemoryId: string;
  createdAt?: string;
}): MemoryConflict {
  const id = uid('conf');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO memory_conflicts(id, user_id, character_id, old_memory_id, new_memory_id, status, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?, NULL)`,
  ).run(id, input.userId, input.characterId, input.oldMemoryId, input.newMemoryId, ts);
  const row = db.prepare('SELECT * FROM memory_conflicts WHERE id = ?').get(id) as Record<string, unknown>;
  return decorateConflict(rowToConflict(row));
}

export function decorateConflict(c: MemoryConflict): MemoryConflict {
  const oldMemory = getMemory(c.oldMemoryId);
  const newMemory = getMemory(c.newMemoryId);
  const ch = db.prepare('SELECT name FROM characters WHERE id = ?').get(c.characterId) as { name?: string } | undefined;
  return {
    ...c,
    oldMemory: oldMemory && oldMemory.userId === c.userId ? oldMemory : null,
    newMemory: newMemory && newMemory.userId === c.userId ? newMemory : null,
    characterName: ch?.name,
  };
}

export function getConflict(id: string): MemoryConflict | null {
  const row = db.prepare('SELECT * FROM memory_conflicts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? decorateConflict(rowToConflict(row)) : null;
}

export function listConflicts(userId: string, characterId?: string, status?: MemoryConflictStatus | 'all'): MemoryConflict[] {
  let sql = 'SELECT * FROM memory_conflicts WHERE user_id = ?';
  const params: string[] = [userId];
  if (characterId) {
    sql += ' AND character_id = ?';
    params.push(characterId);
  }
  if (status && status !== 'all') {
    sql += ' AND status = ?';
    params.push(status);
  } else {
    /* 기본은 열린 충돌 → 최근 해결 순 */
    sql += " ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC";
  }
  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  return rows.map((r) => decorateConflict(rowToConflict(r)));
}

export function setConflictStatus(id: string, status: MemoryConflictStatus): MemoryConflict | null {
  db.prepare('UPDATE memory_conflicts SET status = ?, resolved_at = ? WHERE id = ?').run(status, nowIso(), id);
  return getConflict(id);
}

export function setMemoryConflictFlag(id: string, flag: boolean): void {
  db.prepare('UPDATE memories SET conflict_flag = ?, updated_at = ? WHERE id = ?').run(flag ? 1 : 0, nowIso(), id);
}

export function mergeMemoriesIntoOld(oldM: Memory, newM: Memory): Memory {
  const combinedContent = `${oldM.content} / ${newM.content}`.slice(0, 500);
  const keywords = [...new Set([...oldM.keywords, ...newM.keywords])].slice(0, 10);
  const importance = Math.max(oldM.importance, newM.importance);
  const pinned = oldM.pinned || newM.pinned ? 1 : 0;
  db.prepare(
    `UPDATE memories SET content = ?, keywords = ?, importance = ?, pinned = ?, conflict_flag = 0, updated_at = ? WHERE id = ?`,
  ).run(combinedContent, JSON.stringify(keywords), importance, pinned, nowIso(), oldM.id);
  db.prepare('DELETE FROM memories WHERE id = ?').run(newM.id);
  return getMemory(oldM.id)!;
}

/* ── 6단계: 대화 요약 저장 ─────────────────────────────── */
export function insertSummary(input: {
  userId: string;
  conversationId: string;
  characterId: string;
  worldId: string;
  content: string;
  highlights: ConversationSummaryHighlights;
  messageCount: number;
  fromMessageCount: number;
  createdMemoryIds: string[];
  createdAt?: string;
}): ConversationSummary {
  const id = uid('sum');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO conversation_summaries(
      id, user_id, conversation_id, character_id, world_id, content, highlights, message_count, from_message_count, created_memory_ids, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.conversationId,
    input.characterId,
    input.worldId,
    input.content,
    JSON.stringify(input.highlights),
    input.messageCount,
    input.fromMessageCount,
    JSON.stringify(input.createdMemoryIds),
    ts,
  );
  return getSummary(id)!;
}

export function getSummary(id: string): ConversationSummary | null {
  const row = db
    .prepare('SELECT s.*, c.name AS character_name FROM conversation_summaries s LEFT JOIN characters c ON c.id = s.character_id WHERE s.id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? rowToSummary(row) : null;
}

export function listSummariesByConversation(conversationId: string, userId: string): ConversationSummary[] {
  const rows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM conversation_summaries s LEFT JOIN characters c ON c.id = s.character_id
       WHERE s.conversation_id = ? AND s.user_id = ? ORDER BY s.created_at DESC`,
    )
    .all(conversationId, userId) as Record<string, unknown>[];
  return rows.map(rowToSummary);
}

export function listSummariesByCharacter(characterId: string, userId: string): ConversationSummary[] {
  const rows = db
    .prepare(
      `SELECT s.*, c.name AS character_name FROM conversation_summaries s LEFT JOIN characters c ON c.id = s.character_id
       WHERE s.character_id = ? AND s.user_id = ? ORDER BY s.created_at DESC`,
    )
    .all(characterId, userId) as Record<string, unknown>[];
  return rows.map(rowToSummary);
}
