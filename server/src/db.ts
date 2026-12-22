import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.js';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export const SCHEMA_VERSION = 1;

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
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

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
  voice_settings TEXT NOT NULL DEFAULT '{}',
  popularity INTEGER NOT NULL DEFAULT 0,
  recommend_score INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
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
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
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
  updated_at TEXT NOT NULL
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
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','character','system')),
  content TEXT NOT NULL,
  action_text TEXT NOT NULL DEFAULT '',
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

CREATE TABLE IF NOT EXISTS world_events (
  id TEXT PRIMARY KEY,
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
  db.prepare(
    `INSERT INTO schema_meta(key, value) VALUES ('version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(String(SCHEMA_VERSION));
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
