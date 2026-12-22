import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.js';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export const SCHEMA_VERSION = 5;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  is_guest INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '✨',
  accent TEXT NOT NULL DEFAULT '#7C5CFF',
  tagline TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  owner_id TEXT,
  share_code TEXT,
  name TEXT NOT NULL,
  age TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '',
  personality TEXT NOT NULL DEFAULT '',
  speech_style TEXT NOT NULL DEFAULT '',
  voice TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  family TEXT NOT NULL DEFAULT '',
  background TEXT NOT NULL DEFAULT '',
  hobbies TEXT NOT NULL DEFAULT '',
  likes_dislikes TEXT NOT NULL DEFAULT '',
  world_setting TEXT NOT NULL DEFAULT '',
  player_relation TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  greeting TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#7C5CFF',
  image_url TEXT,
  expressions TEXT NOT NULL DEFAULT '[]',
  outfits TEXT NOT NULL DEFAULT '[]',
  appearance_meta TEXT NOT NULL DEFAULT '{}',
  voice_settings TEXT NOT NULL DEFAULT '{}',
  popularity INTEGER NOT NULL DEFAULT 0,
  recommend_score INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, character_id)
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'local-user',
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  conversation_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('short_term','long_term','person','event','relation','world','secret')),
  content TEXT NOT NULL,
  keywords TEXT NOT NULL DEFAULT '[]',
  importance INTEGER NOT NULL DEFAULT 50,
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  access_scope TEXT NOT NULL DEFAULT 'character' CHECK (access_scope IN ('character','shared','secret')),
  shared_with TEXT NOT NULL DEFAULT '[]',
  conflict_flag INTEGER NOT NULL DEFAULT 0,
  source_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_accessed_at TEXT,
  access_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_memories_char_world ON memories(character_id, world_id);
CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);

CREATE TABLE IF NOT EXISTS emotion_states (
  user_id TEXT NOT NULL DEFAULT 'local-user',
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  joy INTEGER NOT NULL DEFAULT 0,
  sadness INTEGER NOT NULL DEFAULT 0,
  anger INTEGER NOT NULL DEFAULT 0,
  surprise INTEGER NOT NULL DEFAULT 0,
  affection INTEGER NOT NULL DEFAULT 0,
  jealousy INTEGER NOT NULL DEFAULT 0,
  hurt INTEGER NOT NULL DEFAULT 0,
  loneliness INTEGER NOT NULL DEFAULT 0,
  anxiety INTEGER NOT NULL DEFAULT 0,
  fear INTEGER NOT NULL DEFAULT 0,
  excitement INTEGER NOT NULL DEFAULT 0,
  pride INTEGER NOT NULL DEFAULT 0,
  regret INTEGER NOT NULL DEFAULT 0,
  guilt INTEGER NOT NULL DEFAULT 0,
  trust INTEGER NOT NULL DEFAULT 0,
  disappointment INTEGER NOT NULL DEFAULT 0,
  longing INTEGER NOT NULL DEFAULT 0,
  relief INTEGER NOT NULL DEFAULT 0,
  baseline TEXT NOT NULL DEFAULT '{}',
  last_trigger TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, character_id)
);

CREATE TABLE IF NOT EXISTS character_relations (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  from_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  to_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  intimacy INTEGER NOT NULL DEFAULT 50,
  trust INTEGER NOT NULL DEFAULT 50,
  conflict INTEGER NOT NULL DEFAULT 0,
  recent_event TEXT,
  base_relation_id TEXT,
  is_override INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT NOT NULL,
  last_user_at TEXT NOT NULL,
  last_proactive_at TEXT,
  created_at TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'free',
  reply_length TEXT NOT NULL DEFAULT 'normal',
  formality_mode TEXT NOT NULL DEFAULT 'auto',
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  summary_covered_count INTEGER NOT NULL DEFAULT 0,
  last_summary_at TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','character','system')),
  content TEXT NOT NULL,
  action_text TEXT NOT NULL DEFAULT '',
  thought_text TEXT NOT NULL DEFAULT '',
  choices TEXT NOT NULL DEFAULT '[]',
  emotion_delta TEXT NOT NULL DEFAULT '{}',
  memories_used TEXT NOT NULL DEFAULT '[]',
  memories_extracted TEXT NOT NULL DEFAULT '[]',
  voice_meta TEXT NOT NULL DEFAULT '{}',
  proactive INTEGER NOT NULL DEFAULT 0,
  engine TEXT NOT NULL DEFAULT 'local',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

/* 6단계: 기억 충돌 쌍 (기존 기억 ↔ 새 기억) 과 해결 상태 */
CREATE TABLE IF NOT EXISTS memory_conflicts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  old_memory_id TEXT NOT NULL,
  new_memory_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_conflicts_user_char ON memory_conflicts(user_id, character_id, status);

/* 6단계: 자동/수동 대화 요약 저장 */
CREATE TABLE IF NOT EXISTS conversation_summaries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  highlights TEXT NOT NULL DEFAULT '{}',
  message_count INTEGER NOT NULL DEFAULT 0,
  from_message_count INTEGER NOT NULL DEFAULT 0,
  created_memory_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_summaries_conv ON conversation_summaries(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_summaries_user_char ON conversation_summaries(user_id, character_id);

CREATE TABLE IF NOT EXISTS world_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  character_id TEXT,
  conversation_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_events_world ON world_events(world_id, occurred_at);

/* 8단계: 세계 시계는 사용자별(user_id, world_id)로 격리된다 (기존 DB는 migrate 에서 비파괴 이관) */
CREATE TABLE IF NOT EXISTS world_clock (
  user_id TEXT NOT NULL DEFAULT 'local-user',
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'realtime',
  time_scale REAL NOT NULL DEFAULT 1,
  current_time TEXT NOT NULL,
  last_tick_at TEXT NOT NULL,
  PRIMARY KEY (user_id, world_id)
);

/* 7단계: 관계 변화·공동 사건 로그 (사용자별) */
CREATE TABLE IF NOT EXISTS relation_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  relation_id TEXT,
  from_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  to_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'mention',
  summary TEXT NOT NULL DEFAULT '',
  delta_intimacy INTEGER NOT NULL DEFAULT 0,
  delta_trust INTEGER NOT NULL DEFAULT 0,
  delta_conflict INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'conversation',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_relation_events_user_world ON relation_events(user_id, world_id, created_at);

/* 7단계: 비밀 공개 로그 (조건 충족 시 기록) */
CREATE TABLE IF NOT EXISTS secret_reveals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  owner_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  revealed_to_character_id TEXT,
  conversation_id TEXT,
  condition_type TEXT NOT NULL DEFAULT 'direct_question',
  condition_detail TEXT NOT NULL DEFAULT '',
  message_excerpt TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_secret_reveals_user_world ON secret_reveals(user_id, world_id, created_at);
CREATE INDEX IF NOT EXISTS idx_secret_reveals_memory ON secret_reveals(memory_id);

/* 8단계: 단체 대화(Group Chat) */
CREATE TABLE IF NOT EXISTS group_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'free',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_group_conversations_user ON group_conversations(user_id, last_message_at);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (group_id, character_id)
);

CREATE TABLE IF NOT EXISTS group_messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','character','system')),
  character_id TEXT,
  character_name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  action_text TEXT NOT NULL DEFAULT '',
  thought_text TEXT NOT NULL DEFAULT '',
  emotion_delta TEXT NOT NULL DEFAULT '{}',
  memories_used TEXT NOT NULL DEFAULT '[]',
  secret_reveal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_group_messages_group ON group_messages(group_id, created_at);

/* 8단계: 마지막 접속 시각 · 미접속 자율 사건 상태 (사용자별) */
CREATE TABLE IF NOT EXISTS user_presence (
  user_id TEXT PRIMARY KEY,
  last_seen_at TEXT NOT NULL,
  last_offline_check_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_state (
  user_id TEXT NOT NULL,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  last_seen_world_time TEXT,
  last_generated_world_time TEXT,
  last_generated_at TEXT,
  PRIMARY KEY (user_id, world_id)
);

CREATE TABLE IF NOT EXISTS character_schedules (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  time_start TEXT NOT NULL,
  time_end TEXT NOT NULL,
  activity TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  days TEXT NOT NULL DEFAULT '매일'
);

CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  premise TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  current_chapter INTEGER NOT NULL DEFAULT 1,
  branches TEXT NOT NULL DEFAULT '[]',
  ending_state TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* ── 9단계: 스토리 진행도(user_id 별 분리) · 엔딩 기록 ── */
CREATE TABLE IF NOT EXISTS story_progress (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  conversation_id TEXT,
  current_chapter INTEGER NOT NULL DEFAULT 1,
  total_chapters INTEGER NOT NULL DEFAULT 3,
  progress INTEGER NOT NULL DEFAULT 0,
  chosen_branches TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  ending_key TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (user_id, story_id)
);

CREATE INDEX IF NOT EXISTS idx_story_progress_user ON story_progress(user_id, character_id);
CREATE INDEX IF NOT EXISTS idx_story_progress_conv ON story_progress(conversation_id);

CREATE TABLE IF NOT EXISTS story_endings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  ending_key TEXT NOT NULL,
  ending_label TEXT NOT NULL,
  ending_type TEXT NOT NULL,
  ending_summary TEXT NOT NULL DEFAULT '',
  chapter_path TEXT NOT NULL DEFAULT '[]',
  achieved_at TEXT NOT NULL,
  UNIQUE (user_id, story_id, ending_key)
);

CREATE INDEX IF NOT EXISTS idx_story_endings_user ON story_endings(user_id, story_id);

/* ── 10단계: 턴별 토큰/비용 사용량 로그 · 엔진 선택 시뮬레이션 기록 ── */
CREATE TABLE IF NOT EXISTS usage_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT,
  character_id TEXT,
  group_id TEXT,
  kind TEXT NOT NULL DEFAULT 'reply',
  engine TEXT NOT NULL DEFAULT 'local',
  model TEXT,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_logs_user ON usage_logs(user_id, created_at);

CREATE TABLE IF NOT EXISTS engine_preferences (
  user_id TEXT PRIMARY KEY,
  preferred_engine TEXT NOT NULL DEFAULT 'local',
  updated_at TEXT NOT NULL
);

/* ── 11단계: 안전 필터 설정/로그 · 신고 · 차단 ── */
CREATE TABLE IF NOT EXISTS safety_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  character_id TEXT,
  conversation_id TEXT,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'high',
  matched_keyword TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT 'blocked',
  excerpt TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_safety_logs_user ON safety_logs(user_id, created_at);

CREATE TABLE IF NOT EXISTS safety_settings (
  user_id TEXT PRIMARY KEY,
  filter_enabled INTEGER NOT NULL DEFAULT 1,
  sensitivity TEXT NOT NULL DEFAULT 'medium',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS safety_setting_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  filter_enabled INTEGER NOT NULL,
  sensitivity TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_safety_history_user ON safety_setting_history(user_id, changed_at);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'other',
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id, created_at);

CREATE TABLE IF NOT EXISTS blocked_characters (
  user_id TEXT NOT NULL,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, character_id)
);

CREATE INDEX IF NOT EXISTS idx_blocked_user ON blocked_characters(user_id);
`;

export function migrate(): void {
  db.exec(SCHEMA_SQL);

  /* ── 기존(1단계) DB 를 2단계 스키마로 비파괴 마이그레이션 ── */
  addColumnIfMissing('users', 'is_guest', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('characters', 'appearance_meta', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing('characters', 'share_code', 'TEXT');
  addColumnIfMissing('memories', 'user_id', "TEXT NOT NULL DEFAULT 'local-user'");
  addColumnIfMissing('world_events', 'user_id', 'TEXT');
  rebuildEmotionStatesIfNeeded();

  /* ── 5~6단계 스키마 마이그레이션 (비파괴) ── */
  addColumnIfMissing('conversations', 'mode', "TEXT NOT NULL DEFAULT 'free'");
  addColumnIfMissing('conversations', 'reply_length', "TEXT NOT NULL DEFAULT 'normal'");
  addColumnIfMissing('conversations', 'formality_mode', "TEXT NOT NULL DEFAULT 'auto'");
  addColumnIfMissing('conversations', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('conversations', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('conversations', 'summary_covered_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('conversations', 'last_summary_at', 'TEXT');
  addColumnIfMissing('messages', 'thought_text', "TEXT NOT NULL DEFAULT ''");

  /* ── 7~8단계 스키마 마이그레이션 (비파괴 · v4) ── */
  addColumnIfMissing('memories', 'shared_with', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('character_relations', 'user_id', 'TEXT');
  addColumnIfMissing('character_relations', 'base_relation_id', 'TEXT');
  addColumnIfMissing('character_relations', 'is_override', 'INTEGER NOT NULL DEFAULT 0');
  rebuildWorldClockIfNeeded();

  /* ── 9~12단계 스키마 (비파괴 · v5) — 새 테이블은 SCHEMA_SQL 의 CREATE IF NOT EXISTS 로 추가된다 ── */
  addColumnIfMissing('stories', 'ending_state', 'TEXT');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_story_progress_user ON story_progress(user_id, character_id);
    CREATE INDEX IF NOT EXISTS idx_story_progress_conv ON story_progress(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_story_endings_user ON story_endings(user_id, story_id);
    CREATE INDEX IF NOT EXISTS idx_usage_logs_user ON usage_logs(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_safety_logs_user ON safety_logs(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_safety_history_user ON safety_setting_history(user_id, changed_at);
    CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_blocked_user ON blocked_characters(user_id);
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id, character_id);
    CREATE INDEX IF NOT EXISTS idx_emotions_user ON emotion_states(user_id, character_id);
    CREATE INDEX IF NOT EXISTS idx_events_user ON world_events(user_id, world_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_share ON characters(share_code);
    CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, pinned, last_message_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_relations_user_pair ON character_relations(user_id, world_id, from_character_id, to_character_id);
    CREATE INDEX IF NOT EXISTS idx_relations_world ON character_relations(world_id, from_character_id, to_character_id);
    CREATE INDEX IF NOT EXISTS idx_group_members_char ON group_members(character_id);
    CREATE INDEX IF NOT EXISTS idx_secret_reveals_owner ON secret_reveals(user_id, owner_character_id);
  `);

  /* 공유 코드가 없는 캐릭터에 8자 코드 발급 */
  const noCode = db.prepare("SELECT id FROM characters WHERE share_code IS NULL OR share_code = ''").all() as { id: string }[];
  for (const row of noCode) {
    db.prepare('UPDATE characters SET share_code = ? WHERE id = ?').run(makeShareCode(), row.id);
  }

  /* 기존 전역 is_favorite(1) → 사용자별 favorites 테이블로 이관 (local-user 소유) */
  const legacyFavs = db.prepare('SELECT id, updated_at FROM characters WHERE is_favorite = 1').all() as { id: string; updated_at: string }[];
  for (const row of legacyFavs) {
    db.prepare('INSERT OR IGNORE INTO favorites(user_id, character_id, created_at) VALUES (?, ?, ?)').run(
      'local-user',
      row.id,
      row.updated_at ?? new Date().toISOString(),
    );
    db.prepare('UPDATE characters SET is_favorite = 0 WHERE id = ?').run(row.id);
  }

  db.prepare(
    `INSERT INTO schema_meta(key, value) VALUES ('version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(String(SCHEMA_VERSION));
}

function columnNames(table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

/** 기존 전역 world_clock(world_id PK) → 사용자별 (user_id, world_id) 복합키 테이블로 비파괴 이관 */
function rebuildWorldClockIfNeeded(): void {
  if (columnNames('world_clock').has('user_id')) return;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    db.exec('BEGIN');
    db.exec('ALTER TABLE world_clock RENAME TO world_clock_legacy;');
    db.exec(`
      CREATE TABLE world_clock (
        user_id TEXT NOT NULL DEFAULT 'local-user',
        world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
        mode TEXT NOT NULL DEFAULT 'realtime',
        time_scale REAL NOT NULL DEFAULT 1,
        current_time TEXT NOT NULL,
        last_tick_at TEXT NOT NULL,
        PRIMARY KEY (user_id, world_id)
      );
    `);
    db.exec(`
      INSERT INTO world_clock(user_id, world_id, mode, time_scale, current_time, last_tick_at)
      SELECT 'local-user', world_id, mode, time_scale, current_time, last_tick_at
      FROM world_clock_legacy;
    `);
    db.exec('DROP TABLE world_clock_legacy;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function addColumnIfMissing(table: string, column: string, ddl: string): void {
  if (!columnNames(table).has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

function rebuildEmotionStatesIfNeeded(): void {
  if (columnNames('emotion_states').has('user_id')) return;
  const cols = Object.keys(EMOTION_COLUMNS);
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    db.exec('BEGIN');
    db.exec('ALTER TABLE emotion_states RENAME TO emotion_states_legacy;');
    db.exec(`
      CREATE TABLE emotion_states (
        user_id TEXT NOT NULL DEFAULT 'local-user',
        character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        ${cols.map((c) => `${c} INTEGER NOT NULL DEFAULT 0`).join(',\n        ')},
        baseline TEXT NOT NULL DEFAULT '{}',
        last_trigger TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, character_id)
      );
    `);
    db.exec(`
      INSERT INTO emotion_states(user_id, character_id, ${cols.join(', ')}, baseline, last_trigger, updated_at)
      SELECT 'local-user', character_id, ${cols.join(', ')}, baseline, last_trigger, updated_at
      FROM emotion_states_legacy;
    `);
    db.exec('DROP TABLE emotion_states_legacy;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

const EMOTION_COLUMNS: Record<string, true> = {
  joy: true,
  sadness: true,
  anger: true,
  surprise: true,
  affection: true,
  jealousy: true,
  hurt: true,
  loneliness: true,
  anxiety: true,
  fear: true,
  excitement: true,
  pride: true,
  regret: true,
  guilt: true,
  trust: true,
  disappointment: true,
  longing: true,
  relief: true,
};

const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeShareCode(): string {
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += SHARE_ALPHABET[crypto.randomInt(0, SHARE_ALPHABET.length)];
  }
  return out;
}

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* node:sqlite 행을 일반 객체로 변환 */
export function plain<T = Record<string, unknown>>(row: unknown): T {
  return { ...(row as Record<string, unknown>) } as T;
}

export function countRows(table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
  return Number(row.c);
}
