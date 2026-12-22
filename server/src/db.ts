import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.js';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export const SCHEMA_VERSION = 3;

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
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  from_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  to_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  intimacy INTEGER NOT NULL DEFAULT 50,
  trust INTEGER NOT NULL DEFAULT 50,
  conflict INTEGER NOT NULL DEFAULT 0,
  recent_event TEXT,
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

CREATE TABLE IF NOT EXISTS world_clock (
  world_id TEXT PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'realtime',
  time_scale REAL NOT NULL DEFAULT 1,
  current_time TEXT NOT NULL,
  last_tick_at TEXT NOT NULL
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

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id, character_id);
    CREATE INDEX IF NOT EXISTS idx_emotions_user ON emotion_states(user_id, character_id);
    CREATE INDEX IF NOT EXISTS idx_events_user ON world_events(user_id, world_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_share ON characters(share_code);
    CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, pinned, last_message_at);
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
