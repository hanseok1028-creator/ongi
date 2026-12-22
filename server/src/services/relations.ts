/**
 * 7단계: 독립 캐릭터 관계 심화 서비스
 * · 시드 기본 관계(user_id NULL)는 보호하고, 사용자별 오버라이드 행(user_id = 현재 사용자)으로
 *   직접 편집·대화 기반 동적 갱신·공동 사건 변화를 저장한다.
 * · 모든 조회/변경은 user_id + world_id 범위로 격리된다.
 */
import {
  RELATION_BADGE_META,
  type Character,
  type CharacterRelation,
  type RelationBadge,
  type RelationBadgeKey,
  type RelationEvent,
  type RelationEventKind,
  type RelationNode,
  type RelationPatchRequest,
  type RelationPatchResponse,
  type RelationUpdateNotice,
  type World,
  type WorldRelationsResponse,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToCharacter, rowToRelation, rowToRelationEvent } from '../mappers.js';
import { clamp, nowIso, uid } from '../util.js';
import { getSecretGateOverview } from './secrets.js';

type Row = Record<string, unknown>;

function characterRow(id: string): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Row | undefined;
  return row ? rowToCharacter(row) : null;
}

export function badgeForRelation(r: Pick<CharacterRelation, 'intimacy' | 'trust' | 'conflict' | 'relationType' | 'summary'>): RelationBadge {
  const { intimacy, trust, conflict } = r;
  const text = `${r.relationType ?? ''} ${r.summary ?? ''}`;
  const romantic = /연인|사랑|호감|설렘|특별한|첫사랑|고백/.test(text);
  let key: RelationBadgeKey = 'acquaintance';
  if (conflict >= 55) key = 'rival';
  else if (conflict >= 38 && intimacy < 45) key = 'awkward';
  else if (intimacy >= 78 && trust >= 72 && conflict < 22 && (romantic || intimacy >= 86)) key = 'lover_candidate';
  else if (intimacy >= 72 && trust >= 70 && conflict < 26) key = 'best_friends';
  else if (conflict >= 34) key = 'tense';
  else if (trust >= 62 && intimacy >= 52) key = 'trusted';
  else if (romantic && intimacy >= 62 && trust >= 55 && conflict < 35) key = 'lover_candidate';
  return RELATION_BADGE_META[key];
}

function decorateRelation(
  rel: CharacterRelation,
  base: CharacterRelation | null,
  recentEvents: RelationEvent[],
): CharacterRelation {
  const from = characterRow(rel.fromCharacterId);
  const to = characterRow(rel.toCharacterId);
  return {
    ...rel,
    fromName: from?.name,
    toName: to?.name,
    badge: badgeForRelation(rel),
    base: base
      ? {
          intimacy: base.intimacy,
          trust: base.trust,
          conflict: base.conflict,
          relationType: base.relationType,
          summary: base.summary,
          recentEvent: base.recentEvent,
        }
      : null,
    recentEvents,
  };
}

export function listRelationEvents(userId: string, worldId?: string, limit = 60): RelationEvent[] {
  const rows = worldId
    ? (db
        .prepare(
          `SELECT e.*, c1.name AS from_name, c2.name AS to_name
           FROM relation_events e
           LEFT JOIN characters c1 ON c1.id = e.from_character_id
           LEFT JOIN characters c2 ON c2.id = e.to_character_id
           WHERE e.user_id = ? AND e.world_id = ?
           ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`,
        )
        .all(userId, worldId, limit) as Row[])
    : (db
        .prepare(
          `SELECT e.*, c1.name AS from_name, c2.name AS to_name
           FROM relation_events e
           LEFT JOIN characters c1 ON c1.id = e.from_character_id
           LEFT JOIN characters c2 ON c2.id = e.to_character_id
           WHERE e.user_id = ?
           ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`,
        )
        .all(userId, limit) as Row[]);
  return rows.map(rowToRelationEvent);
}

/**
 * 사용자 기준 유효 관계 목록: 시드 기본 행(user_id NULL) + 사용자 오버라이드 행(user_id = userId).
 * 같은 방향 쌍(from→to)은 오버라이드가 시드 기본값을 감싼다. 시드 행 자체는 절대 수정하지 않는다.
 */
export function listEffectiveRelations(userId: string, worldId: string): CharacterRelation[] {
  const baseRows = db
    .prepare('SELECT * FROM character_relations WHERE world_id = ? AND user_id IS NULL ORDER BY rowid ASC')
    .all(worldId) as Row[];
  const overrideRows = db
    .prepare('SELECT * FROM character_relations WHERE world_id = ? AND user_id = ? ORDER BY rowid ASC')
    .all(worldId, userId) as Row[];

  const baseByPair = new Map<string, CharacterRelation>();
  const baseById = new Map<string, CharacterRelation>();
  for (const r of baseRows) {
    const rel = rowToRelation(r);
    baseByPair.set(`${rel.fromCharacterId}>${rel.toCharacterId}`, rel);
    baseById.set(rel.id, rel);
  }
  const merged = new Map<string, { rel: CharacterRelation; base: CharacterRelation | null }>();
  for (const [pair, base] of baseByPair) merged.set(pair, { rel: base, base: null });
  for (const r of overrideRows) {
    const rel = rowToRelation(r);
    const pair = `${rel.fromCharacterId}>${rel.toCharacterId}`;
    const base = (rel.baseRelationId && baseById.get(rel.baseRelationId)) || baseByPair.get(pair) || null;
    merged.set(pair, { rel, base });
  }

  const events = listRelationEvents(userId, worldId, 200);
  const eventsByPair = new Map<string, RelationEvent[]>();
  for (const ev of events) {
    const pair = `${ev.fromCharacterId}>${ev.toCharacterId}`;
    const list = eventsByPair.get(pair) ?? [];
    if (list.length < 4) list.push(ev);
    eventsByPair.set(pair, list);
  }

  return [...merged.values()].map(({ rel, base }) =>
    decorateRelation(rel, base, eventsByPair.get(`${rel.fromCharacterId}>${rel.toCharacterId}`) ?? []),
  );
}

/** 캐릭터 상세에서 쓰는 관계 목록 (해당 캐릭터가 from 또는 to 인 유효 관계) */
export function listEffectiveRelationsForCharacter(userId: string, characterId: string): CharacterRelation[] {
  const ch = characterRow(characterId);
  if (!ch) return [];
  return listEffectiveRelations(userId, ch.worldId).filter(
    (r) => r.fromCharacterId === characterId || r.toCharacterId === characterId,
  );
}

export function getEffectiveRelation(userId: string, worldId: string, fromId: string, toId: string): CharacterRelation | null {
  return listEffectiveRelations(userId, worldId).find((r) => r.fromCharacterId === fromId && r.toCharacterId === toId) ?? null;
}

function findRelationRow(id: string): CharacterRelation | null {
  const row = db.prepare('SELECT * FROM character_relations WHERE id = ?').get(id) as Row | undefined;
  return row ? rowToRelation(row) : null;
}

function worldAccessibleById(worldId: string, userId: string): boolean {
  const w = db.prepare('SELECT is_builtin, created_by FROM worlds WHERE id = ?').get(worldId) as
    | { is_builtin?: number; created_by?: string | null }
    | undefined;
  if (!w) return false;
  return !!w.is_builtin || w.created_by === userId;
}

function charsAccessible(userId: string, ch: Character | null): boolean {
  if (!ch) return false;
  return ch.isPublic || ch.ownerId === userId;
}

/**
 * 관계 직접 편집 — 시드 기본 행(user_id NULL)은 침범하지 않고 사용자 오버라이드 행을 만들어 저장한다.
 */
export function patchRelation(userId: string, relationId: string, patch: RelationPatchRequest): RelationPatchResponse {
  const row = findRelationRow(relationId);
  if (!row) throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  if (row.userId && row.userId !== userId) {
    throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  }
  if (!worldAccessibleById(row.worldId, userId)) {
    throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  }
  const from = characterRow(row.fromCharacterId);
  const to = characterRow(row.toCharacterId);
  if (!charsAccessible(userId, from) || !charsAccessible(userId, to)) {
    throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  }

  const current = getEffectiveRelation(userId, row.worldId, row.fromCharacterId, row.toCharacterId) ?? row;
  const base = row.userId ? findRelationRow(row.baseRelationId ?? '') ?? null : row;
  const next = {
    intimacy: clamp(
      typeof patch.intimacy === 'number' && Number.isFinite(patch.intimacy) ? Math.round(patch.intimacy) : current.intimacy,
      0,
      100,
    ),
    trust: clamp(
      typeof patch.trust === 'number' && Number.isFinite(patch.trust) ? Math.round(patch.trust) : current.trust,
      0,
      100,
    ),
    conflict: clamp(
      typeof patch.conflict === 'number' && Number.isFinite(patch.conflict) ? Math.round(patch.conflict) : current.conflict,
      0,
      100,
    ),
    relationType:
      typeof patch.relationType === 'string' && patch.relationType.trim()
        ? patch.relationType.trim().slice(0, 60)
        : current.relationType,
    summary:
      typeof patch.summary === 'string' && patch.summary.trim() ? patch.summary.trim().slice(0, 300) : current.summary,
    recentEvent:
      patch.recentEvent === undefined
        ? current.recentEvent
        : patch.recentEvent == null
          ? null
          : String(patch.recentEvent).slice(0, 200),
  };
  const ts = nowIso();
  const di = next.intimacy - current.intimacy;
  const dt = next.trust - current.trust;
  const dc = next.conflict - current.conflict;

  /* 사용자 오버라이드 upsert (시드 기본 행은 건드리지 않는다) */
  const existingOverride = db
    .prepare(
      'SELECT id FROM character_relations WHERE user_id = ? AND world_id = ? AND from_character_id = ? AND to_character_id = ?',
    )
    .get(userId, row.worldId, row.fromCharacterId, row.toCharacterId) as { id?: string } | undefined;
  let overrideId = existingOverride?.id;
  if (overrideId) {
    db.prepare(
      `UPDATE character_relations
       SET relation_type = ?, summary = ?, intimacy = ?, trust = ?, conflict = ?, recent_event = ?,
           base_relation_id = COALESCE(base_relation_id, ?), is_override = 1, updated_at = ?
       WHERE id = ?`,
    ).run(
      next.relationType,
      next.summary,
      next.intimacy,
      next.trust,
      next.conflict,
      next.recentEvent,
      base?.id ?? null,
      ts,
      overrideId,
    );
  } else {
    overrideId = uid('rel');
    db.prepare(
      `INSERT INTO character_relations(
        id, user_id, world_id, from_character_id, to_character_id, relation_type, summary,
        intimacy, trust, conflict, recent_event, base_relation_id, is_override, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      overrideId,
      userId,
      row.worldId,
      row.fromCharacterId,
      row.toCharacterId,
      next.relationType,
      next.summary,
      next.intimacy,
      next.trust,
      next.conflict,
      next.recentEvent,
      base?.id ?? null,
      ts,
    );
  }

  const editSummary =
    typeof patch.summary === 'string' && patch.summary.trim()
      ? `관계 직접 편집: ${patch.summary.trim().slice(0, 80)}`
      : `관계 직접 편집 (친밀도 ${current.intimacy}→${next.intimacy}, 신뢰 ${current.trust}→${next.trust}, 갈등 ${current.conflict}→${next.conflict})`;
  if (di !== 0 || dt !== 0 || dc !== 0 || patch.relationType || patch.summary || patch.recentEvent !== undefined) {
    insertRelationEvent({
      userId,
      worldId: row.worldId,
      relationId: overrideId,
      fromCharacterId: row.fromCharacterId,
      toCharacterId: row.toCharacterId,
      kind: 'manual_edit',
      summary: editSummary,
      deltaIntimacy: di,
      deltaTrust: dt,
      deltaConflict: dc,
      source: 'manual',
      createdAt: ts,
    });
  }

  const effective = getEffectiveRelation(userId, row.worldId, row.fromCharacterId, row.toCharacterId)!;
  return { ok: true, relation: effective, overridden: true, base: base ? decorateRelation(base, null, []) : null };
}

/** 사용자 오버라이드 삭제 → 시드 기본값으로 복원 */
export function resetRelation(userId: string, relationId: string): RelationPatchResponse {
  const row = findRelationRow(relationId);
  if (!row) throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  if (!row.userId) {
    throw Object.assign(new Error('시드 기본 관계는 초기화할 오버라이드가 없습니다.'), { status: 400 });
  }
  if (row.userId !== userId) throw Object.assign(new Error('관계를 찾을 수 없습니다.'), { status: 404 });
  db.prepare('DELETE FROM character_relations WHERE id = ? AND user_id = ?').run(row.id, userId);
  const baseId = row.baseRelationId;
  const base = baseId ? findRelationRow(baseId) : null;
  const effective = base
    ? decorateRelation(base, null, listRelationEvents(userId, row.worldId, 200).filter((e) => e.fromCharacterId === row.fromCharacterId && e.toCharacterId === row.toCharacterId).slice(0, 4))
    : null;
  if (!effective) {
    /* 원본 시드가 없는 새 쌍이었다면 기본값으로 새 오버라이드를 만든다 */
    const ts = nowIso();
    const id = uid('rel');
    db.prepare(
      `INSERT INTO character_relations(
        id, user_id, world_id, from_character_id, to_character_id, relation_type, summary,
        intimacy, trust, conflict, recent_event, base_relation_id, is_override, updated_at
      ) VALUES (?, ?, ?, ?, ?, '알게 된 사이', '', 50, 50, 0, NULL, NULL, 1, ?)`,
    ).run(id, userId, row.worldId, row.fromCharacterId, row.toCharacterId, ts);
    const fresh = getEffectiveRelation(userId, row.worldId, row.fromCharacterId, row.toCharacterId)!;
    return { ok: true, relation: fresh, overridden: true, base: null };
  }
  return { ok: true, relation: effective, overridden: false, base: null };
}

export interface InsertRelationEventInput {
  userId: string;
  worldId: string;
  relationId?: string | null;
  fromCharacterId: string;
  toCharacterId: string;
  kind: RelationEventKind;
  summary: string;
  deltaIntimacy: number;
  deltaTrust: number;
  deltaConflict: number;
  source: RelationEvent['source'];
  createdAt?: string;
}

export function insertRelationEvent(input: InsertRelationEventInput): RelationEvent {
  const id = uid('relev');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO relation_events(
      id, user_id, world_id, relation_id, from_character_id, to_character_id, kind, summary,
      delta_intimacy, delta_trust, delta_conflict, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.worldId,
    input.relationId ?? null,
    input.fromCharacterId,
    input.toCharacterId,
    input.kind,
    input.summary.slice(0, 300),
    Math.round(input.deltaIntimacy),
    Math.round(input.deltaTrust),
    Math.round(input.deltaConflict),
    input.source,
    ts,
  );
  const row = db.prepare('SELECT * FROM relation_events WHERE id = ?').get(id) as Row;
  return rowToRelationEvent(row);
}

/** 관계 수치에 델타를 적용하고 사용자 오버라이드 행을 생성/갱신한다. */
export function applyRelationDelta(
  userId: string,
  worldId: string,
  fromCharacterId: string,
  toCharacterId: string,
  delta: { intimacy?: number; trust?: number; conflict?: number },
  kind: RelationEventKind,
  summary: string,
  source: RelationEvent['source'],
): RelationUpdateNotice | null {
  if (fromCharacterId === toCharacterId) return null;
  const from = characterRow(fromCharacterId);
  const to = characterRow(toCharacterId);
  if (!from || !to || from.worldId !== worldId || to.worldId !== worldId) return null;
  if (!worldAccessibleById(worldId, userId)) return null;
  if (!charsAccessible(userId, from) || !charsAccessible(userId, to)) return null;

  const baseRow = db
    .prepare(
      'SELECT * FROM character_relations WHERE world_id = ? AND user_id IS NULL AND from_character_id = ? AND to_character_id = ?',
    )
    .get(worldId, fromCharacterId, toCharacterId) as Row | undefined;
  const base = baseRow ? rowToRelation(baseRow) : null;
  const overrideRow = db
    .prepare(
      'SELECT * FROM character_relations WHERE user_id = ? AND world_id = ? AND from_character_id = ? AND to_character_id = ?',
    )
    .get(userId, worldId, fromCharacterId, toCharacterId) as Row | undefined;
  const current = overrideRow ? rowToRelation(overrideRow) : base;

  const before = {
    intimacy: current?.intimacy ?? 50,
    trust: current?.trust ?? 50,
    conflict: current?.conflict ?? 0,
  };
  const next = {
    intimacy: clamp(before.intimacy + (delta.intimacy ?? 0), 0, 100),
    trust: clamp(before.trust + (delta.trust ?? 0), 0, 100),
    conflict: clamp(before.conflict + (delta.conflict ?? 0), 0, 100),
  };
  const applied = {
    intimacy: next.intimacy - before.intimacy,
    trust: next.trust - before.trust,
    conflict: next.conflict - before.conflict,
  };
  if (applied.intimacy === 0 && applied.trust === 0 && applied.conflict === 0 && current) {
    /* 수치 변화가 0 이어도 사건 로그는 남긴다 */
  }
  const ts = nowIso();
  let relationId = overrideRow ? String(overrideRow.id) : null;
  if (overrideRow) {
    db.prepare(
      `UPDATE character_relations
       SET intimacy = ?, trust = ?, conflict = ?, recent_event = ?, updated_at = ?
       WHERE id = ?`,
    ).run(next.intimacy, next.trust, next.conflict, summary.slice(0, 200), ts, relationId);
  } else {
    relationId = uid('rel');
    db.prepare(
      `INSERT INTO character_relations(
        id, user_id, world_id, from_character_id, to_character_id, relation_type, summary,
        intimacy, trust, conflict, recent_event, base_relation_id, is_override, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      relationId,
      userId,
      worldId,
      fromCharacterId,
      toCharacterId,
      base?.relationType ?? '알게 된 사이',
      base?.summary ?? `${from.name}와 ${to.name}의 관계`,
      next.intimacy,
      next.trust,
      next.conflict,
      summary.slice(0, 200),
      base?.id ?? null,
      ts,
    );
  }
  insertRelationEvent({
    userId,
    worldId,
    relationId,
    fromCharacterId,
    toCharacterId,
    kind,
    summary,
    deltaIntimacy: applied.intimacy,
    deltaTrust: applied.trust,
    deltaConflict: applied.conflict,
    source,
    createdAt: ts,
  });
  const updated: CharacterRelation = {
    id: relationId!,
    worldId,
    fromCharacterId,
    toCharacterId,
    relationType: base?.relationType ?? '알게 된 사이',
    summary: base?.summary ?? `${from.name}와 ${to.name}의 관계`,
    intimacy: next.intimacy,
    trust: next.trust,
    conflict: next.conflict,
    recentEvent: summary.slice(0, 200),
    updatedAt: ts,
    userId,
    isOverride: true,
    baseRelationId: base?.id ?? null,
    fromName: from.name,
    toName: to.name,
  };
  return {
    relationId: relationId!,
    worldId,
    fromCharacterId,
    toCharacterId,
    fromName: from.name,
    toName: to.name,
    kind,
    summary,
    deltaIntimacy: applied.intimacy,
    deltaTrust: applied.trust,
    deltaConflict: applied.conflict,
    intimacy: next.intimacy,
    trust: next.trust,
    conflict: next.conflict,
    badge: badgeForRelation(updated),
  };
}

function aliasesFor(name: string): string[] {
  const clean = name.trim();
  const out = new Set<string>([clean]);
  if (clean.length >= 3) {
    out.add(clean.slice(1)); // 한서윤 → 서윤
    out.add(clean.slice(-2)); // 윤유진 → 유진
  }
  return [...out].filter((a) => a.length >= 2);
}

export interface RelationDetection {
  kind: RelationEventKind;
  delta: { intimacy: number; trust: number; conflict: number };
  label: string;
}

/** 대화 문장에서 다른 캐릭터에 대한 칭찬·험담·갈등·약속·언급을 감지한다. */
export function detectRelationSignals(text: string): RelationDetection | null {
  if (!text.trim()) return null;
  const conflictHit = /싫어|싫은|나빠|미워|짜증|화나|화났|바보|멍청|거짓말|험담|헐뜯|최악|싸워|싸웠|다퉈|다툼|갈등|미움|꺼져|닥쳐/.test(text);
  const praiseHit = /좋아|좋은|칭찬|멋있|잘했|최고|고마|다정|착하|귀여|예쁘|대단|친절|믿어|의지|멋져/.test(text);
  const promiseHit = /약속|만나자|만나기로|보자|같이\s*가|함께\s*하|해주기로|지키기로/.test(text);
  if (conflictHit) {
    const strong = /싸워|싸웠|다퉈|다툼|갈등|험담|헐뜯|거짓말/.test(text);
    return strong
      ? { kind: 'conflict', delta: { intimacy: -5, trust: -6, conflict: 9 }, label: '갈등' }
      : { kind: 'gossip', delta: { intimacy: -4, trust: -4, conflict: 6 }, label: '험담' };
  }
  if (praiseHit && !promiseHit) {
    return { kind: 'praise', delta: { intimacy: 4, trust: 5, conflict: -2 }, label: '칭찬' };
  }
  if (promiseHit) {
    return { kind: 'promise', delta: { intimacy: 3, trust: 4, conflict: -1 }, label: '약속' };
  }
  return { kind: 'mention', delta: { intimacy: 1, trust: 1, conflict: 0 }, label: '언급' };
}

/**
 * 대화에서 현재 캐릭터가 같은 세계관의 다른 캐릭터를 언급하면 관계를 동적으로 갱신한다.
 * 예: 서윤과의 대화에서 "도현이가 멋있어" → 서윤 → 도현 관계의 친밀도·신뢰 상승.
 */
export function applyConversationRelationUpdates(
  userId: string,
  world: World,
  speaker: Character,
  text: string,
): RelationUpdateNotice[] {
  const signal = detectRelationSignals(text);
  if (!signal) return [];
  const others = db
    .prepare('SELECT * FROM characters WHERE world_id = ? AND id != ? AND (is_public = 1 OR owner_id = ?)')
    .all(world.id, speaker.id, userId) as Row[];
  const notices: RelationUpdateNotice[] = [];
  for (const raw of others) {
    const other = rowToCharacter(raw);
    const aliases = aliasesFor(other.name);
    /* 이름 별칭이 문장에 등장하는지 (단순 substring) */
    const mentioned = aliases.some((a) => text.includes(a));
    if (!mentioned) continue;
    /* 스스로의 별칭과 겹치는 경우는 제외 */
    if (aliasesFor(speaker.name).some((a) => a.length >= 3 && text.includes(a) && a === other.name)) continue;
    const summary = `${speaker.name}의 대화에서 ${other.name} ${signal.label}: "${text.replace(/\s+/g, ' ').slice(0, 70)}"`;
    const notice = applyRelationDelta(
      userId,
      world.id,
      speaker.id,
      other.id,
      signal.delta,
      signal.kind,
      summary,
      'conversation',
    );
    if (notice) notices.push(notice);
  }
  return notices;
}

/** 공동 사건(미접속 자율 사건 등)으로 양방향 관계 갱신 */
export function applyJointEventRelation(
  userId: string,
  worldId: string,
  aId: string,
  bId: string,
  kind: RelationEventKind,
  summary: string,
): RelationUpdateNotice[] {
  const deltas: Record<string, { intimacy: number; trust: number; conflict: number }> = {
    encounter: { intimacy: 3, trust: 2, conflict: -1 },
    quarrel: { intimacy: -4, trust: -5, conflict: 9 },
    promise: { intimacy: 4, trust: 5, conflict: -2 },
    worry: { intimacy: 2, trust: 4, conflict: -1 },
    rumor: { intimacy: -1, trust: -3, conflict: 4 },
    joint_event: { intimacy: 2, trust: 2, conflict: 0 },
  };
  const delta = deltas[kind] ?? deltas.joint_event;
  const out: RelationUpdateNotice[] = [];
  for (const [from, to] of [
    [aId, bId],
    [bId, aId],
  ] as const) {
    const notice = applyRelationDelta(userId, worldId, from, to, delta, kind, summary, 'autonomous');
    if (notice) out.push(notice);
  }
  return out;
}

export function getWorldRelations(userId: string, world: World): WorldRelationsResponse {
  const charRows = db
    .prepare('SELECT * FROM characters WHERE world_id = ? AND (is_public = 1 OR owner_id = ?) ORDER BY recommend_score DESC')
    .all(world.id, userId) as Row[];
  const nodes: RelationNode[] = charRows.map((raw) => {
    const c = rowToCharacter(raw);
    const secretRows = db
      .prepare("SELECT shared_with FROM memories WHERE user_id = ? AND character_id = ? AND access_scope = 'secret'")
      .all(userId, c.id) as { shared_with?: string }[];
    let locked = 0;
    for (const s of secretRows) {
      const parsed = safeShared(s.shared_with);
      if (parsed.length === 0) locked += 1;
    }
    return {
      id: c.id,
      name: c.name,
      imageUrl: c.imageUrl,
      color: c.color,
      tagline: c.tagline,
      secretCount: secretRows.length,
      lockedSecretCount: locked,
    };
  });
  const nodeIds = new Set(nodes.map((n) => n.id));
  const relations = listEffectiveRelations(userId, world.id).filter(
    (r) => nodeIds.has(r.fromCharacterId) && nodeIds.has(r.toCharacterId),
  );
  const events = listRelationEvents(userId, world.id, 40);
  const secretGate = getSecretGateOverview(userId, world);
  return { world, nodes, relations, events, secretGate, updatedAt: nowIso() };
}

function safeShared(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
