import { db } from '../db.js';
import { rowToWorld, rowToClock, rowToConversation, rowToMessage, rowToEvent } from '../mappers.js';
import type { World, WorldClock, WorldEvent, Conversation, Message } from '@ai-roleplay/shared';

export function worldRowByIdOrSlug(idOrSlug: string): World | null {
  const row = db.prepare('SELECT * FROM worlds WHERE id = ? OR slug = ?').get(idOrSlug, idOrSlug);
  return row ? rowToWorld(row as Record<string, unknown>) : null;
}

export function listWorlds(): World[] {
  const rows = db.prepare('SELECT * FROM worlds ORDER BY is_builtin DESC, rowid ASC').all() as Record<string, unknown>[];
  return rows.map(rowToWorld);
}

/** 기본 제공 세계관은 모두에게, 커스텀 세계관은 만든 사용자에게만 공개한다. */
export function worldAccessible(world: World, userId: string): boolean {
  return world.isBuiltin || world.createdBy === userId;
}

export function listWorldsFor(userId: string): World[] {
  const rows = db
    .prepare('SELECT * FROM worlds WHERE is_builtin = 1 OR created_by = ? ORDER BY is_builtin DESC, rowid ASC')
    .all(userId) as Record<string, unknown>[];
  return rows.map(rowToWorld);
}

/* ── 즐겨찾기 (사용자별) ────────────────────────────────── */
export function favoriteIdsFor(userId: string): Set<string> {
  const rows = db.prepare('SELECT character_id FROM favorites WHERE user_id = ?').all(userId) as {
    character_id: string;
  }[];
  return new Set(rows.map((r) => r.character_id));
}

export function isFavoriteFor(userId: string, characterId: string): boolean {
  const row = db.prepare('SELECT 1 AS x FROM favorites WHERE user_id = ? AND character_id = ?').get(userId, characterId);
  return !!row;
}

export function toggleFavoriteFor(userId: string, characterId: string): boolean {
  const exists = isFavoriteFor(userId, characterId);
  if (exists) {
    db.prepare('DELETE FROM favorites WHERE user_id = ? AND character_id = ?').run(userId, characterId);
    return false;
  }
  db.prepare('INSERT OR IGNORE INTO favorites(user_id, character_id, created_at) VALUES (?, ?, ?)').run(
    userId,
    characterId,
    new Date().toISOString(),
  );
  return true;
}

/* ── 세계 시계 (8단계: user_id별 격리) ──────────────────── */
const FAST_DEFAULT_WORLDS = new Set(['academy', 'scifi']);

/** 사용자별 세계 시계가 없으면 만든다 — 기본 모드는 시드와 동일(학원물·SF 가속 ×60, 나머지 실시간 ×1) */
export function ensureClock(userId: string, worldId: string): void {
  const exists = db.prepare('SELECT 1 AS x FROM world_clock WHERE user_id = ? AND world_id = ?').get(userId, worldId);
  if (exists) return;
  const w = db.prepare('SELECT slug FROM worlds WHERE id = ?').get(worldId) as { slug?: string } | undefined;
  const fast = !!w?.slug && FAST_DEFAULT_WORLDS.has(w.slug);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO world_clock(user_id, world_id, mode, time_scale, current_time, last_tick_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(userId, worldId, fast ? 'fast' : 'realtime', fast ? 60 : 1, now, now);
}

export function getClock(worldId: string, userId: string): WorldClock {
  ensureClock(userId, worldId);
  const row = db.prepare('SELECT * FROM world_clock WHERE user_id = ? AND world_id = ?').get(userId, worldId);
  if (!row) throw new Error(`clock not found for world ${worldId}`);
  return rowToClock(row as Record<string, unknown>);
}

/** 실제 경과 시간 × time_scale 만큼 세계 시간을 진행시킨다 (혼합형 시간: realtime=1 · fast=60 · paused=정지) */
export function tickClock(worldId: string, userId: string): WorldClock {
  const clock = getClock(worldId, userId);
  const now = Date.now();
  const curMs = Date.parse(clock.currentTime);
  const last = Date.parse(clock.lastTickAt);
  /* 기존 DB에 시간만 저장된 비정상 값이 있어도 자가 복구한다 */
  if (!Number.isFinite(curMs) || !Number.isFinite(last)) {
    const nowIso = new Date(now).toISOString();
    db.prepare('UPDATE world_clock SET current_time = ?, last_tick_at = ? WHERE user_id = ? AND world_id = ?').run(
      Number.isFinite(curMs) ? clock.currentTime : nowIso,
      nowIso,
      userId,
      worldId,
    );
    return getClock(worldId, userId);
  }
  const elapsedRealMs = Math.min(Math.max(0, now - last), 6 * 3600_000);
  if (clock.mode === 'paused') {
    db.prepare('UPDATE world_clock SET last_tick_at = ? WHERE user_id = ? AND world_id = ?').run(new Date(now).toISOString(), userId, worldId);
    return getClock(worldId, userId);
  }
  const advancedMs = elapsedRealMs * clock.timeScale;
  const newTime = new Date(Date.parse(clock.currentTime) + advancedMs).toISOString();
  db.prepare('UPDATE world_clock SET current_time = ?, last_tick_at = ? WHERE user_id = ? AND world_id = ?').run(
    newTime,
    new Date(now).toISOString(),
    userId,
    worldId,
  );
  return getClock(worldId, userId);
}

export function setClock(worldId: string, patch: { mode?: WorldClock['mode']; timeScale?: number }, userId: string): WorldClock {
  tickClock(worldId, userId);
  const current = getClock(worldId, userId);
  let mode = patch.mode ?? current.mode;
  let scale = current.timeScale;
  if (patch.mode === 'realtime') scale = 1;
  if (patch.mode === 'fast' && current.mode !== 'fast') scale = 60;
  if (typeof patch.timeScale === 'number' && Number.isFinite(patch.timeScale)) {
    scale = Math.max(0, Math.min(1440, patch.timeScale));
    if (scale === 0) mode = 'paused';
    else if (mode === 'paused') mode = scale === 1 ? 'realtime' : 'fast';
  }
  db.prepare('UPDATE world_clock SET mode = ?, time_scale = ? WHERE user_id = ? AND world_id = ?').run(mode, scale, userId, worldId);
  return getClock(worldId, userId);
}

export function advanceClock(worldId: string, hours: number, userId: string): WorldClock {
  const clock = tickClock(worldId, userId);
  const newTime = new Date(Date.parse(clock.currentTime) + hours * 3600_000).toISOString();
  db.prepare('UPDATE world_clock SET current_time = ?, last_tick_at = ? WHERE user_id = ? AND world_id = ?').run(
    newTime,
    new Date().toISOString(),
    userId,
    worldId,
  );
  return getClock(worldId, userId);
}

/* ── 대화 ──────────────────────────────────────────────── */
export function getConversationRow(id: string): Conversation | null {
  const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  return row ? rowToConversation(row as Record<string, unknown>) : null;
}

export function getMessages(conversationId: string, limit = 200): Message[] {
  const rows = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?')
    .all(conversationId, limit) as Record<string, unknown>[];
  return rows.map(rowToMessage);
}

export function getWorldEvents(worldId: string, userId?: string, limit = 40): WorldEvent[] {
  if (userId) {
    const rows = db
      .prepare(
        'SELECT * FROM world_events WHERE world_id = ? AND (user_id IS NULL OR user_id = ?) ORDER BY occurred_at DESC LIMIT ?',
      )
      .all(worldId, userId, limit) as Record<string, unknown>[];
    return rows.map(rowToEvent);
  }
  const rows = db
    .prepare('SELECT * FROM world_events WHERE world_id = ? ORDER BY occurred_at DESC LIMIT ?')
    .all(worldId, limit) as Record<string, unknown>[];
  return rows.map(rowToEvent);
}
