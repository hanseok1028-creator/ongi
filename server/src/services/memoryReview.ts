/**
 * 6단계: 기억 타임라인 · 충돌 해결 · 내보내기 서비스
 * · 모든 함수는 userId 범위로만 조회/수정한다.
 */
import {
  type Memory,
  type MemoryConflict,
  type MemoryConflictAction,
  type MemoryConflictResolveResponse,
  type MemoryExportPayload,
  type MemoryTimelineGroup,
  type MemoryTimelineItem,
  type MemoryTimelineResponse,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToMemory } from '../mappers.js';
import {
  countsByType,
  getConflict,
  getMemory,
  listConflicts,
  listSummariesByCharacter,
  mergeMemoriesIntoOld,
  setConflictStatus,
  setMemoryConflictFlag,
} from './memoryStore.js';

function seoulDateKey(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function seoulDateLabel(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function buildTimeline(characterId: string, userId: string): MemoryTimelineResponse {
  const memRows = db
    .prepare('SELECT * FROM memories WHERE user_id = ? AND character_id = ? ORDER BY created_at DESC')
    .all(userId, characterId) as Record<string, unknown>[];
  const memories = memRows.map(rowToMemory);
  const summaries = listSummariesByCharacter(characterId, userId);

  const items: MemoryTimelineItem[] = [];
  for (const m of memories) {
    items.push({
      id: m.id,
      kind: 'memory',
      type: m.type,
      content: m.content,
      importance: m.importance,
      pinned: m.pinned,
      locked: m.locked,
      conflictFlag: m.conflictFlag,
      createdAt: m.createdAt,
      conversationId: m.conversationId,
      sourceMessageId: m.sourceMessageId,
      characterId: m.characterId,
    });
  }
  for (const s of summaries) {
    items.push({
      id: s.id,
      kind: 'summary',
      type: 'long_term',
      content: s.content,
      importance: 80,
      pinned: false,
      locked: false,
      conflictFlag: false,
      createdAt: s.createdAt,
      conversationId: s.conversationId,
      sourceMessageId: null,
      characterId: s.characterId,
      isSummary: true,
    });
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const groupMap = new Map<string, MemoryTimelineGroup>();
  for (const it of items) {
    const key = seoulDateKey(it.createdAt);
    if (!groupMap.has(key)) {
      groupMap.set(key, { date: key, label: seoulDateLabel(it.createdAt), items: [] });
    }
    groupMap.get(key)!.items.push(it);
  }
  const groups = [...groupMap.values()].sort((a, b) => b.date.localeCompare(a.date));
  const ch = db.prepare('SELECT name FROM characters WHERE id = ?').get(characterId) as { name?: string } | undefined;
  return { characterId, characterName: ch?.name, total: items.length, groups };
}

export function resolveConflict(
  conflictId: string,
  userId: string,
  action: MemoryConflictAction,
): MemoryConflictResolveResponse {
  const conflict = getConflict(conflictId);
  if (!conflict || conflict.userId !== userId) {
    throw Object.assign(new Error('충돌 항목을 찾을 수 없습니다.'), { status: 404 });
  }
  if (conflict.status !== 'open') {
    throw Object.assign(new Error('이미 해결된 충돌입니다.'), { status: 409 });
  }
  const oldM: Memory | null = getMemory(conflict.oldMemoryId);
  const newM: Memory | null = getMemory(conflict.newMemoryId);
  let resultMemory: Memory | null = null;
  let nextStatus: MemoryConflict['status'];

  if (action === 'keep_old') {
    if (newM) {
      if (newM.locked) {
        throw Object.assign(new Error('새 기억이 잠겨 있어 삭제할 수 없습니다. 잠금을 먼저 해제해 주세요.'), { status: 409 });
      }
      db.prepare('DELETE FROM memories WHERE id = ?').run(newM.id);
    }
    if (oldM) {
      setMemoryConflictFlag(oldM.id, false);
      resultMemory = getMemory(oldM.id);
    }
    nextStatus = 'kept_old';
  } else if (action === 'replace') {
    if (!newM) {
      throw Object.assign(new Error('교체할 새 기억이 이미 삭제되었습니다.'), { status: 409 });
    }
    if (oldM) {
      if (oldM.locked) {
        throw Object.assign(new Error('기존 기억이 잠겨 있어 교체할 수 없습니다. 잠금을 먼저 해제해 주세요.'), { status: 409 });
      }
      db.prepare('DELETE FROM memories WHERE id = ?').run(oldM.id);
    }
    setMemoryConflictFlag(newM.id, false);
    resultMemory = getMemory(newM.id);
    nextStatus = 'replaced';
  } else {
    /* merge: 기존 기억에 새 기억을 합쳐 하나로 유지 */
    if (oldM && newM) {
      resultMemory = mergeMemoriesIntoOld(oldM, newM);
    } else if (oldM) {
      setMemoryConflictFlag(oldM.id, false);
      resultMemory = getMemory(oldM.id);
    } else if (newM) {
      setMemoryConflictFlag(newM.id, false);
      resultMemory = getMemory(newM.id);
    }
    nextStatus = 'merged';
  }

  const updated = setConflictStatus(conflictId, nextStatus)!;
  return { ok: true, conflict: updated, memory: resultMemory };
}

export function buildMemoryExport(userId: string): MemoryExportPayload {
  const rows = db
    .prepare(
      `SELECT m.*, c.name AS character_name FROM memories m LEFT JOIN characters c ON c.id = m.character_id
       WHERE m.user_id = ? ORDER BY m.created_at DESC`,
    )
    .all(userId) as Record<string, unknown>[];
  const memories = rows.map((r) => ({
    ...rowToMemory(r),
    characterName: r.character_name ? String(r.character_name) : undefined,
  }));
  return {
    format: 'zeta-memory-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    userId,
    counts: countsByType(memories),
    memories,
  };
}

export function listConflictsForUser(
  userId: string,
  characterId: string | undefined,
  status: 'open' | 'all' | 'resolved' | undefined,
) {
  const all = listConflicts(userId, characterId, status === 'resolved' ? 'all' : status);
  if (status === 'resolved') {
    const resolved = all.filter((c) => c.status !== 'open');
    return { conflicts: resolved, openCount: all.filter((c) => c.status === 'open').length, resolvedCount: resolved.length };
  }
  return {
    conflicts: all,
    openCount: all.filter((c) => c.status === 'open').length,
    resolvedCount: all.filter((c) => c.status !== 'open').length,
  };
}
