/**
 * 8단계: 미접속 자율 사건 엔진 · 사용자별 시간 경과 시뮬레이션 · 부재 중 요약
 * · 마지막 접속 시각과 세계 시계의 차이가 일정 시간(기본 12 세계시간) 이상이거나
 *   "+1시간/+6시간/+하루" 시뮬레이션을 실행하면 같은 세계관 캐릭터들의 일상 사건을 생성한다.
 * · 생성 결과는 world_events(autonomous_event/proactive_message) + memories(사건 기억)
 *   + character_relations(관계 변화 + relation_events) + 선제 연락 메시지로 남는다.
 * · 모든 데이터는 user_id + world_id 로 격리된다.
 */
import {
  type AutonomousSimulateResponse,
  type Character,
  type Memory,
  type OfflineSummaryEvent,
  type OfflineSummaryResponse,
  type RelationEventKind,
  type RelationUpdateNotice,
  type World,
  type WorldEvent,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToCharacter, rowToEvent, rowToWorld } from '../mappers.js';
import { clamp, nowIso, truncate, uid } from '../util.js';
import { extractKeywords, hashString, pickDeterministic } from '../ai/text.js';
import { advanceClock, getClock, tickClock, listWorldsFor } from './store.js';
import { insertMemory } from './memoryStore.js';
import { applyJointEventRelation } from './relations.js';
import { currentScheduleFor } from './stage.js';

type Row = Record<string, unknown>;

export const OFFLINE_THRESHOLD_WORLD_HOURS = 12;

function accessibleCharacters(worldId: string, userId: string): Character[] {
  const rows = db
    .prepare('SELECT * FROM characters WHERE world_id = ? AND (is_public = 1 OR owner_id = ?) ORDER BY recommend_score DESC, rowid ASC')
    .all(worldId, userId) as Row[];
  return rows.map((r) => rowToCharacter(r));
}

export function getPresence(userId: string): { lastSeenAt: string; lastOfflineCheckAt: string | null } {
  let row = db.prepare('SELECT * FROM user_presence WHERE user_id = ?').get(userId) as Row | undefined;
  if (!row) {
    const ts = nowIso();
    db.prepare('INSERT OR IGNORE INTO user_presence(user_id, last_seen_at, last_offline_check_at, updated_at) VALUES (?, ?, NULL, ?)').run(
      userId,
      ts,
      ts,
    );
    row = db.prepare('SELECT * FROM user_presence WHERE user_id = ?').get(userId) as Row;
  }
  return {
    lastSeenAt: String(row.last_seen_at),
    lastOfflineCheckAt: row.last_offline_check_at ? String(row.last_offline_check_at) : null,
  };
}

function touchPresence(userId: string, ts: string, offlineChecked = false): void {
  db.prepare(
    `INSERT INTO user_presence(user_id, last_seen_at, last_offline_check_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       last_seen_at = excluded.last_seen_at,
       last_offline_check_at = CASE WHEN ? = 1 THEN excluded.last_offline_check_at ELSE user_presence.last_offline_check_at END,
       updated_at = excluded.updated_at`,
  ).run(userId, ts, offlineChecked ? ts : null, ts, offlineChecked ? 1 : 0);
}

function getOfflineState(userId: string, worldId: string): { lastGeneratedAt: string | null; lastGeneratedWorldTime: string | null } | null {
  const row = db.prepare('SELECT * FROM offline_state WHERE user_id = ? AND world_id = ?').get(userId, worldId) as Row | undefined;
  if (!row) return null;
  return {
    lastGeneratedAt: row.last_generated_at ? String(row.last_generated_at) : null,
    lastGeneratedWorldTime: row.last_generated_world_time ? String(row.last_generated_world_time) : null,
  };
}

function saveOfflineState(userId: string, worldId: string, worldTime: string, ts: string): void {
  db.prepare(
    `INSERT INTO offline_state(user_id, world_id, last_seen_world_time, last_generated_world_time, last_generated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, world_id) DO UPDATE SET
       last_seen_world_time = excluded.last_seen_world_time,
       last_generated_world_time = excluded.last_generated_world_time,
       last_generated_at = excluded.last_generated_at`,
  ).run(userId, worldId, worldTime, worldTime, ts);
}

interface AutoKindTemplate {
  kind: RelationEventKind;
  title: (a: Character, b: Character | null, loc: string, world: World) => string;
  description: (a: Character, b: Character | null, loc: string, act: string, world: World) => string;
  proactive: (a: Character, b: Character | null, loc: string, act: string) => string;
}

const AUTO_TEMPLATES: AutoKindTemplate[] = [
  {
    kind: 'encounter',
    title: (a, b, loc) => (b ? `${a.name}와 ${b.name}, ${loc}에서 우연한 만남` : `${a.name}, ${loc}에서 우연한 발견`),
    description: (a, b, loc, act) =>
      b
        ? `${a.name}이(가) ${loc || '학교/마을'}에서 ${act || '일상 업무'} 중 ${b.name}을(를) 마주쳤다. 두 사람은 잠시 어색하게 시선을 주고받으며 짧은 이야기를 나눴다.`
        : `${a.name}이(가) ${loc || '세계관의 거리'}에서 ${act || '산책'}을 하다 우연히 오래된 흔적을 발견했다.`,
    proactive: (a, b, loc) =>
      b ? `${b.name}이랑 ${loc || '거리'}에서 우연히 마주쳤어. 왠지 오늘은 너한테도 말해 주고 싶었어.` : `오늘 ${loc || '거리'}에서 이상한 걸 발견했어. 네가 생각났어.`,
  },
  {
    kind: 'quarrel',
    title: (a, b, loc) => (b ? `${a.name}와 ${b.name}, ${loc || '복도'}에서 티격태격` : `${a.name}, 하루 동안 괜히 신경전`),
    description: (a, b, loc, act) =>
      b
        ? `${a.name}과 ${b.name}이(가) ${act || '일정'}을 두고 의견이 부딪혀 다퉜다. ${loc || '현장'}의 공기가 잠시 팽팽해졌다.`
        : `${a.name}이(가) ${act || '일정'}을 두고 스스로와 씨름하다 하루 종일 예민해졌다.`,
    proactive: (a, b) => (b ? `…${b.name}랑 조금 다퉜어. 지금은 머리가 복잡해.` : `…오늘은 괜히 다들 예민해 보여.`),
  },
  {
    kind: 'promise',
    title: (a, b, loc) => (b ? `${a.name}와 ${b.name}, ${loc || '약속의 장소'}에서 작은 약속` : `${a.name}, 새로운 약속을 정함`),
    description: (a, b, loc, act) =>
      b
        ? `${a.name}과 ${b.name}이(가) ${loc || '장소'}에서 ${act || '함께 할 일'}을(를) 같이 하기로 약속했다. 서로의 표정이 한결 부드러워졌다.`
        : `${a.name}이(가) ${loc || '장소'}에서 스스로 지킬 약속을 하나 정했다.`,
    proactive: (a, b, loc) => (b ? `${b.name}랑 ${loc || '장소'}에서 약속을 잡았어. 너도 같이 갈래?` : `다음에 ${loc || '장소'}에 같이 가자고 약속할래.`),
  },
  {
    kind: 'worry',
    title: (a, _b, _loc, world) => `${a.name}의 작은 고민 (${world.name})`,
    description: (a, _b, loc, act) =>
      `${a.name}이(가) ${loc || '조용한 곳'}에 홀로 앉아 ${act || '앞으로의 일'}에 대해 깊은 고민에 빠졌다. 누군가에게 털어놓고 싶지만 쉽게 말을 꺼내지 못하고 있다.`,
    proactive: (a, _b, loc) => `요즘 ${loc || '일상'} 일 때문에 조금 고민이 있어… 잠깐 들어줄래?`,
  },
  {
    kind: 'rumor',
    title: (a, b, loc) => (b ? `${b.name}에 대한 소문이 ${loc || '세계관'}에 퍼짐 (${a.name}이 들음)` : `${a.name}, 이상한 소문을 들음`),
    description: (a, b, loc, act) =>
      b
        ? `${a.name}이(가) ${loc || '복도'}에서 ${b.name}에 관한 이상한 소문을 들었다. ${act || '요즘'}의 일과 묘하게 얽혀 있어 확인해 볼 필요가 있다.`
        : `${a.name}이(가) ${loc || '거리'}에서 자신에 관한 알 수 없는 소문을 들었다.`,
    proactive: (a, b) => (b ? `${b.name}에 대한 소문이 돌고 있어. 너는 혹시 아는 거 있어?` : `나에 대한 이상한 소문이 돌고 있어… 너는 들어봤어?`),
  },
];

function insertWorldEventRow(input: {
  userId: string;
  worldId: string;
  characterId: string | null;
  conversationId: string | null;
  type: WorldEvent['type'];
  title: string;
  description: string;
  occurredAt: string;
  acknowledged: boolean;
}): WorldEvent {
  const id = uid('evt');
  db.prepare(
    `INSERT INTO world_events(id, user_id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.worldId,
    input.characterId,
    input.conversationId,
    input.type,
    input.title,
    input.description,
    input.occurredAt,
    input.acknowledged ? 1 : 0,
  );
  return rowToEvent(db.prepare('SELECT * FROM world_events WHERE id = ?').get(id) as Row);
}

function insertProactiveMessage(
  userId: string,
  world: World,
  character: Character,
  message: { content: string; actionText: string },
  ts: string,
): { event: WorldEvent; insertedMessage: boolean } {
  const conv = db
    .prepare(
      'SELECT * FROM conversations WHERE user_id = ? AND character_id = ? AND archived = 0 ORDER BY last_message_at DESC LIMIT 1',
    )
    .get(userId, character.id) as Row | undefined;
  let inserted = false;
  if (conv) {
    const msgId = uid('msg');
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, action_text, thought_text, choices, emotion_delta, memories_used, memories_extracted, voice_meta, proactive, engine, created_at)
       VALUES (?, ?, 'character', ?, ?, '', '[]', '{}', '[]', '[]', '{}', 1, 'local', ?)`,
    ).run(msgId, String(conv.id), message.content, message.actionText, ts);
    db.prepare(
      'UPDATE conversations SET unread_count = unread_count + 1, last_message_at = ?, last_proactive_at = ? WHERE id = ?',
    ).run(ts, ts, String(conv.id));
    inserted = true;
  }
  const event = insertWorldEventRow({
    userId,
    worldId: world.id,
    characterId: character.id,
    conversationId: conv ? String(conv.id) : null,
    type: 'proactive_message',
    title: `${character.name}의 선제 연락`,
    description: truncate(`${message.actionText ? message.actionText + ' ' : ''}${message.content}`, 140),
    occurredAt: ts,
    acknowledged: false,
  });
  return { event, insertedMessage: inserted };
}

function speechFor(character: Character, lines: { casual: string; polite: string }): string {
  const hay = `${character.speechStyle} ${character.voice} ${character.greeting}`;
  const polite = /존댓말|해요|습니다|보고합니다|정중/.test(hay) && !/반말/.test(hay);
  return polite ? lines.polite : lines.casual;
}

export interface GenerateAutonomousResult {
  eventsCreated: WorldEvent[];
  memoriesCreated: Memory[];
  relationUpdates: RelationUpdateNotice[];
  proactiveCreated: number;
}

/**
 * 같은 세계관 캐릭터들의 자율 일상 사건 생성 (결정적 + 호출마다 변주).
 */
export function generateAutonomousEvents(
  userId: string,
  world: World,
  opts: { hoursAdvanced?: number; count?: number } = {},
): GenerateAutonomousResult {
  const chars = accessibleCharacters(world.id, userId);
  const result: GenerateAutonomousResult = { eventsCreated: [], memoriesCreated: [], relationUpdates: [], proactiveCreated: 0 };
  if (chars.length === 0) return result;

  const hours = opts.hoursAdvanced ?? 1;
  const count = opts.count ?? Math.max(1, Math.min(3, hours >= 24 ? 3 : hours >= 6 ? 2 : 1));
  const clock = getClock(world.id, userId);
  const ts = nowIso();
  const seedBase = hashString(`${userId}:${world.id}:${clock.currentTime}:${ts}:${hours}`);

  for (let i = 0; i < count; i += 1) {
    const seed = seedBase + i * 7919;
    const a = chars[seed % chars.length];
    let b: Character | null = null;
    if (chars.length >= 2) {
      const candidates = chars.filter((c) => c.id !== a.id);
      b = pickDeterministic(candidates, seed + 13);
    }
    const tpl = pickDeterministic(AUTO_TEMPLATES, seed + 5);
    const slot = currentScheduleFor(a.id, clock.currentTime);
    const loc = slot?.location || a.worldSetting.split('—')[0].trim() || world.name;
    const act = slot?.activity || (b ? '일상 업무' : '혼자만의 시간');
    const title = tpl.title(a, b, loc, world);
    const description = tpl.description(a, b, loc, act, world);
    const eventTimeLabel = clock.currentTime.slice(0, 16).replace('T', ' ');

    /* 1. 사건 로그 (world_events, 미확인 배지용 acknowledged=0) */
    const event = insertWorldEventRow({
      userId,
      worldId: world.id,
      characterId: a.id,
      conversationId: null,
      type: 'autonomous_event',
      title,
      description: `${description} (세계 시각 ${eventTimeLabel})`,
      occurredAt: ts,
      acknowledged: false,
    });
    result.eventsCreated.push(event);

    /* 2. 사건 기억 (memories) — 참여 캐릭터 각자의 기억으로 저장 */
    const participants = b ? [a, b] : [a];
    for (const p of participants) {
      const memContent = `${title}: ${description}`;
      const memory = insertMemory({
        userId,
        characterId: p.id,
        worldId: world.id,
        type: 'event',
        content: truncate(memContent, 300),
        keywords: [...new Set([...extractKeywords(memContent, 6), '자율사건', tpl.kind])].slice(0, 10),
        importance: tpl.kind === 'quarrel' || tpl.kind === 'promise' ? 64 : 58,
        accessScope: tpl.kind === 'rumor' ? 'shared' : 'character',
        createdAt: ts,
      });
      result.memoriesCreated.push(memory);
    }

    /* 3. 관계 변화 (관계 수치 + relation_events) */
    if (b) {
      const updates = applyJointEventRelation(userId, world.id, a.id, b.id, tpl.kind, `${title} — ${truncate(description, 90)}`);
      result.relationUpdates.push(...updates);
    }

    /* 4. 선제 연락 메시지 */
    const content = speechFor(a, {
      casual: tpl.proactive(a, b, loc, act),
      polite: tpl.proactive(a, b, loc, act).replace(/(\w+)$/, '$1'),
    });
    const proactive = insertProactiveMessage(
      userId,
      world,
      a,
      { actionText: '*휴대폰을 꺼내며*', content },
      ts,
    );
    result.eventsCreated.push(proactive.event);
    result.proactiveCreated += 1;
  }

  saveOfflineState(userId, world.id, clock.currentTime, ts);
  return result;
}

/** 마지막 접속 이후 세계 시간이 임계(12 세계시간) 이상 흐른 세계관에서 자율 사건을 생성한다. */
export function processOfflineForUser(userId: string): { generated: number; events: number } {
  const now = Date.now();
  const presence = getPresence(userId);
  const lastSeen = Date.parse(presence.lastSeenAt);
  if (!Number.isFinite(lastSeen) || now - lastSeen < 1000) {
    touchPresence(userId, new Date(now).toISOString());
    return { generated: 0, events: 0 };
  }
  const realElapsedHours = (now - lastSeen) / 3_600_000;
  let generated = 0;
  let events = 0;
  if (realElapsedHours >= OFFLINE_THRESHOLD_WORLD_HOURS / 1440) {
    /* paused 가 아닌 세계관만: 후보 세계관을 순회 */
    const worlds = listWorldsFor(userId);
    for (const w of worlds) {
      const clock = tickClock(w.id, userId);
      if (clock.mode === 'paused') continue;
      const worldElapsed = realElapsedHours * clock.timeScale;
      if (worldElapsed < OFFLINE_THRESHOLD_WORLD_HOURS) continue;
      const state = getOfflineState(userId, w.id);
      if (state?.lastGeneratedAt && now - Date.parse(state.lastGeneratedAt) < 60_000) continue;
      const count = worldElapsed >= 24 * 3 ? 3 : worldElapsed >= 24 ? 2 : 1;
      const res = generateAutonomousEvents(userId, w, { hoursAdvanced: worldElapsed, count });
      generated += 1;
      events += res.eventsCreated.length;
    }
  }
  touchPresence(userId, new Date(now).toISOString(), generated > 0);
  return { generated, events };
}

export function getOfflineSummary(
  userId: string,
  opts: { touch?: boolean; generated?: number } = {},
): OfflineSummaryResponse {
  if (opts.touch !== false) processOfflineForUser(userId);
  const presence = getPresence(userId);
  const rows = db
    .prepare(
      `SELECT e.*, w.name AS world_name, w.emoji AS world_emoji, c.name AS character_name
       FROM world_events e
       JOIN worlds w ON w.id = e.world_id
       LEFT JOIN characters c ON c.id = e.character_id
       WHERE e.user_id = ?
         AND e.type IN ('autonomous_event','offline_event','proactive_message','secret_reveal')
       ORDER BY e.occurred_at DESC, e.rowid DESC
       LIMIT 30`,
    )
    .all(userId) as Row[];
  const events: OfflineSummaryEvent[] = rows.map((r) => ({
    ...rowToEvent(r),
    worldName: r.world_name ? String(r.world_name) : undefined,
    worldEmoji: r.world_emoji ? String(r.world_emoji) : undefined,
    characterName: r.character_name ? String(r.character_name) : undefined,
  }));
  const unack = events.filter((e) => !e.acknowledged);
  const byWorldMap = new Map<string, { worldId: string; worldName: string; emoji: string; count: number }>();
  for (const e of unack) {
    const cur = byWorldMap.get(e.worldId) ?? {
      worldId: e.worldId,
      worldName: e.worldName ?? '',
      emoji: e.worldEmoji ?? '🌍',
      count: 0,
    };
    cur.count += 1;
    byWorldMap.set(e.worldId, cur);
  }
  const count = unack.length;
  return {
    total: count,
    unacknowledged: count,
    title: `부재 중 일어난 일 ${count}건`,
    events,
    byWorld: [...byWorldMap.values()].sort((a, b) => b.count - a.count),
    generated: opts.generated,
    lastSeenAt: presence.lastSeenAt,
    checkedAt: nowIso(),
  };
}

export function ackAllOffline(userId: string): OfflineSummaryResponse {
  db.prepare(
    `UPDATE world_events SET acknowledged = 1
     WHERE user_id = ? AND type IN ('autonomous_event','offline_event','proactive_message','secret_reveal')`,
  ).run(userId);
  return getOfflineSummary(userId, { touch: false });
}

/** "+1시간/+6시간/+하루" 시뮬레이션: 사용자별 시계를 진행하고 자율 사건·관계·선제 연락을 생성한다. */
export function simulateOffline(userId: string, world: World, hoursRaw: number): AutonomousSimulateResponse {
  const hours = clamp(Number.isFinite(hoursRaw) ? hoursRaw : 1, 1, 240);
  const clock = advanceClock(world.id, hours, userId);

  /* 사용자별 시계 진행 로그 */
  insertWorldEventRow({
    userId,
    worldId: world.id,
    characterId: null,
    conversationId: null,
    type: 'world_event',
    title: `세계 시간 진행 (+${hours}시간)`,
    description: `${world.name}의 세계 시계가 +${hours}시간 진행되었다. (사용자별 시계)`,
    occurredAt: nowIso(),
    acknowledged: true,
  });

  const gen = generateAutonomousEvents(userId, world, { hoursAdvanced: hours });
  touchPresence(userId, nowIso());
  const summary = getOfflineSummary(userId, { touch: false, generated: gen.eventsCreated.length });
  return {
    clock,
    generatedEvents: gen.eventsCreated.length,
    generatedMemories: gen.memoriesCreated.length,
    generatedProactive: gen.proactiveCreated,
    relationUpdates: gen.relationUpdates,
    offlineSummary: summary,
  };
}

/** 세계관 시계 진행 라우트(기존 호환)에서도 자율 사건을 생성하도록 감싼다 */
export function advanceAndGenerate(userId: string, world: World, hours: number): AutonomousSimulateResponse {
  return simulateOffline(userId, world, hours);
}

export function worldById(worldId: string): World | null {
  const row = db.prepare('SELECT * FROM worlds WHERE id = ?').get(worldId) as Row | undefined;
  return row ? rowToWorld(row) : null;
}
