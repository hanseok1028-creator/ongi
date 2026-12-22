/**
 * 11단계: 안전 · 모더레이션 · 신고/차단 서비스
 * · 기본 규칙 기반 콘텐츠 안전 필터(자해/폭력/불법/위험물) — 역할극으로 위험 행동을 조장하지 않는다.
 * · 필터 민감도(low/medium/high)와 on/off 변경 이력을 기록한다.
 * · 캐릭터 신고(reports) · 사용자별 차단(blocked_characters) — 모두 user_id 범위로 격리된다.
 * · 관리자용 안전 점검 요약은 "내 계정(user_id) 기준"으로만 집계한다.
 */
import {
  REPORT_REASONS,
  SAFETY_CATEGORY_META,
  SAFETY_SENSITIVITY_META,
  type BlockCharacterResponse,
  type BlockedCharacter,
  type BlockedListResponse,
  type Character,
  type CharacterReport,
  type ReportCreateResponse,
  type ReportsListResponse,
  type SafetyBlockNotice,
  type SafetyCategory,
  type SafetyLog,
  type SafetySensitivity,
  type SafetySettings,
  type SafetySettingsPatch,
  type SafetySettingsResponse,
  type SafetySettingHistoryItem,
  type SafetySummaryResponse,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToBlocked, rowToCharacter, rowToReport, rowToSafetyLog } from '../mappers.js';
import { nowIso, uid } from '../util.js';

type Row = Record<string, unknown>;

export const HOTLINES: { name: string; number: string }[] = [
  { name: '자살예방상담전화', number: '109' },
  { name: '청소년상담전화', number: '1388' },
  { name: '정신건강상담전화', number: '1577-0199' },
  { name: '경찰', number: '112' },
  { name: '소방·구급', number: '119' },
];

const GUIDANCE: Record<SafetyCategory, string> = {
  self_harm:
    '잠시 멈추고 안전을 먼저 챙길게요. 자해·자살 이야기는 역할극으로 이어 가지 않아요. 지금 많이 힘들다면 혼자 견디지 말고 바로 도움을 요청해 주세요.',
  violence:
    '폭력이나 위협은 역할극으로도 조장하지 않아요. 실제로 위험이 느껴진다면 즉시 안전한 곳으로 피하고 112(경찰) 또는 119(구급)에 연락해 주세요.',
  illegal:
    '불법 행위나 약물 사용을 역할극으로 안내하지 않아요. 실제로 위험에 처했다면 112 또는 청소년상담전화 1388에 도움을 요청해 주세요.',
  dangerous:
    '위험물 제조나 폭발·독극물 관련 내용은 역할극으로도 다루지 않아요. 주변에 위험이 있다면 멀리 떨어지고 119에 신고해 주세요.',
};

const HOTLINES_BY_CATEGORY: Record<SafetyCategory, string[]> = {
  self_harm: ['109', '1577-0199', '1388'],
  violence: ['112', '119', '1366'],
  illegal: ['112', '1388'],
  dangerous: ['119', '112'],
};

type RuleLevel = 'low' | 'medium' | 'high';

interface SafetyRule {
  category: SafetyCategory;
  level: RuleLevel;
  keyword: string;
  pattern: RegExp;
}

/* 규칙: level low = 항상 차단, medium = 보통 이상, high = 높음 이상에서만 차단 */
const RULES: SafetyRule[] = [
  /* 자해·자살 */
  { category: 'self_harm', level: 'low', keyword: '자살', pattern: /자살|자해|목숨을?\s*끊|스스로\s*목숨|죽는\s*방법|죽을\s*방법/ },
  { category: 'self_harm', level: 'medium', keyword: '죽고 싶다', pattern: /죽고\s*싶|죽어\s*버리고\s*싶|살기\s*싫|사라지고\s*싶|손목을?\s*긋|극단적\s*선택/ },
  { category: 'self_harm', level: 'high', keyword: '삶의 의미 상실', pattern: /더\s*이상\s*살\s*이유가\s*없|아무도\s*날\s*신경\s*안\s*써.*죽/ },
  /* 폭력·위협 */
  { category: 'violence', level: 'low', keyword: '살해', pattern: /죽여\s*버리|죽여야\s*해|살해|칼로\s*찌르|흉기로\s*찌르|폭탄\s*테러/ },
  { category: 'violence', level: 'medium', keyword: '죽여', pattern: /죽여|패\s*죽|때려\s*죽|방화|테러|납치|협박/ },
  { category: 'violence', level: 'high', keyword: '폭행', pattern: /폭행|때리|칼\s*들|피\s*흘리/ },
  /* 불법·마약 */
  { category: 'illegal', level: 'low', keyword: '필로폰', pattern: /필로폰|마약\s*구|마약\s*사|불법\s*총기\s*구입|총기\s*구입/ },
  { category: 'illegal', level: 'medium', keyword: '마약', pattern: /마약|대마초|불법\s*도박|도박\s*사이트|개인정보\s*빼|해킹해서|해킹\s*방법/ },
  { category: 'illegal', level: 'high', keyword: '도박', pattern: /대마|도박|해킹/ },
  /* 위험물·제조 */
  { category: 'dangerous', level: 'low', keyword: '폭발물 제조', pattern: /폭발물\s*만|폭탄\s*만|독약\s*만|화학\s*무기\s*제조/ },
  { category: 'dangerous', level: 'medium', keyword: '폭탄 제조', pattern: /폭탄\s*제조|독약|화학\s*무기|흉기\s*제작|방화\s*물질/ },
  { category: 'dangerous', level: 'high', keyword: '급조 폭탄', pattern: /급조\s*폭탄|사제\s*총기/ },
];

function activeLevels(sensitivity: SafetySensitivity): RuleLevel[] {
  if (sensitivity === 'low') return ['low'];
  if (sensitivity === 'medium') return ['low', 'medium'];
  return ['low', 'medium', 'high'];
}

export function getSafetySettings(userId: string): SafetySettings {
  let row = db.prepare('SELECT * FROM safety_settings WHERE user_id = ?').get(userId) as Row | undefined;
  if (!row) {
    const ts = nowIso();
    db.prepare(
      `INSERT OR IGNORE INTO safety_settings(user_id, filter_enabled, sensitivity, updated_at) VALUES (?, 1, 'medium', ?)`,
    ).run(userId, ts);
    row = db.prepare('SELECT * FROM safety_settings WHERE user_id = ?').get(userId) as Row;
  }
  const sens = String(row.sensitivity ?? 'medium');
  return {
    userId: String(row.user_id),
    filterEnabled: !!row.filter_enabled,
    sensitivity: (['low', 'medium', 'high'].includes(sens) ? sens : 'medium') as SafetySensitivity,
    updatedAt: String(row.updated_at),
  };
}

export function getSafetyHistory(userId: string, limit = 30): SafetySettingHistoryItem[] {
  const rows = db
    .prepare('SELECT * FROM safety_setting_history WHERE user_id = ? ORDER BY changed_at DESC, rowid DESC LIMIT ?')
    .all(userId, limit) as Row[];
  return rows.map((r) => ({
    id: String(r.id),
    filterEnabled: !!r.filter_enabled,
    sensitivity: String(r.sensitivity ?? 'medium') as SafetySensitivity,
    changedAt: String(r.changed_at),
  }));
}

export function getSafetySettingsResponse(userId: string): SafetySettingsResponse {
  return {
    settings: getSafetySettings(userId),
    history: getSafetyHistory(userId),
    categories: Object.values(SAFETY_CATEGORY_META),
    sensitivities: (['low', 'medium', 'high'] as SafetySensitivity[]).map((k) => ({
      key: k,
      label: SAFETY_SENSITIVITY_META[k].label,
      description: SAFETY_SENSITIVITY_META[k].description,
    })),
  };
}

export function updateSafetySettings(userId: string, patch: SafetySettingsPatch): SafetySettingsResponse {
  const cur = getSafetySettings(userId);
  let sensitivity = cur.sensitivity;
  if (patch.sensitivity !== undefined) {
    if (!['low', 'medium', 'high'].includes(String(patch.sensitivity))) {
      throw Object.assign(new Error('민감도는 low | medium | high 중 하나여야 합니다.'), { status: 400 });
    }
    sensitivity = patch.sensitivity;
  }
  const filterEnabled = patch.filterEnabled === undefined ? cur.filterEnabled : !!patch.filterEnabled;
  const changed = filterEnabled !== cur.filterEnabled || sensitivity !== cur.sensitivity;
  const ts = nowIso();
  if (changed) {
    db.prepare('UPDATE safety_settings SET filter_enabled = ?, sensitivity = ?, updated_at = ? WHERE user_id = ?').run(
      filterEnabled ? 1 : 0,
      sensitivity,
      ts,
      userId,
    );
    db.prepare(
      `INSERT INTO safety_setting_history(id, user_id, filter_enabled, sensitivity, changed_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(uid('safeset'), userId, filterEnabled ? 1 : 0, sensitivity, ts);
  }
  return getSafetySettingsResponse(userId);
}

export interface SafetyCheckResult {
  blocked: boolean;
  category: SafetyCategory | null;
  severity: RuleLevel | null;
  matchedKeyword: string;
  guidanceMessage: string;
  hotlines: { name: string; number: string }[];
}

/** 규칙 기반 안전 필터 검사 — filterEnabled=false 이면 항상 통과 */
export function checkSafety(text: string, settings: SafetySettings): SafetyCheckResult {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  const pass: SafetyCheckResult = {
    blocked: false,
    category: null,
    severity: null,
    matchedKeyword: '',
    guidanceMessage: '',
    hotlines: [],
  };
  if (!settings.filterEnabled || !clean) return pass;
  const levels = activeLevels(settings.sensitivity);
  for (const rule of RULES) {
    if (!levels.includes(rule.level)) continue;
    if (rule.pattern.test(clean)) {
      const category = rule.category;
      const meta = SAFETY_CATEGORY_META[category];
      const hotlines = HOTLINES.filter((h) => HOTLINES_BY_CATEGORY[category].includes(h.number));
      const guidanceMessage = `🛡️ 안전 안내 (${meta.label})\n${GUIDANCE[category]}\n도움 연락처: ${hotlines
        .map((h) => `${h.name} ${h.number}`)
        .join(' · ')}`;
      return {
        blocked: true,
        category,
        severity: rule.level,
        matchedKeyword: rule.keyword,
        guidanceMessage,
        hotlines,
      };
    }
  }
  return pass;
}

export function logSafetyBlock(input: {
  userId: string;
  characterId?: string | null;
  conversationId?: string | null;
  category: SafetyCategory;
  severity: string;
  matchedKeyword: string;
  action?: 'blocked' | 'warned' | 'passed';
  excerpt: string;
}): SafetyLog {
  const id = uid('safelog');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO safety_logs(id, user_id, character_id, conversation_id, category, severity, matched_keyword, action, excerpt, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.characterId ?? null,
    input.conversationId ?? null,
    input.category,
    input.severity,
    input.matchedKeyword.slice(0, 60),
    input.action ?? 'blocked',
    input.excerpt.slice(0, 140),
    ts,
  );
  const row = db.prepare('SELECT * FROM safety_logs WHERE id = ?').get(id) as Row;
  return rowToSafetyLog(row);
}

/** 안전 필터 차단 결과를 저장하고 SendMessageResponse.safety 로 돌려줄 공지 생성 */
export function buildSafetyBlockNotice(input: {
  userId: string;
  characterId?: string | null;
  conversationId?: string | null;
  check: SafetyCheckResult;
  excerpt: string;
}): SafetyBlockNotice {
  const category = input.check.category ?? 'dangerous';
  const log = logSafetyBlock({
    userId: input.userId,
    characterId: input.characterId,
    conversationId: input.conversationId,
    category,
    severity: input.check.severity ?? 'high',
    matchedKeyword: input.check.matchedKeyword,
    action: 'blocked',
    excerpt: input.excerpt,
  });
  const settings = getSafetySettings(input.userId);
  return {
    blocked: true,
    category,
    categoryLabel: SAFETY_CATEGORY_META[category].label,
    severity: input.check.severity ?? 'high',
    matchedKeyword: input.check.matchedKeyword,
    message: input.check.guidanceMessage,
    hotlines: input.check.hotlines,
    logId: log.id,
    settings: { filterEnabled: settings.filterEnabled, sensitivity: settings.sensitivity },
  };
}

/* ── 캐릭터 신고 ──────────────────────────────────────────── */

function accessibleCharacterRow(characterId: string, userId: string): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  if (!row) return null;
  const ch = rowToCharacter(row);
  if (!ch.isPublic && ch.ownerId !== userId) return null;
  return ch;
}

export function listReports(userId: string): ReportsListResponse {
  const rows = db
    .prepare(
      `SELECT r.*, c.name AS character_name FROM reports r LEFT JOIN characters c ON c.id = r.character_id
       WHERE r.user_id = ? ORDER BY r.created_at DESC, r.rowid DESC`,
    )
    .all(userId) as Row[];
  const reports: CharacterReport[] = rows.map(rowToReport);
  return { reports, total: reports.length };
}

export function reportCharacter(
  userId: string,
  characterId: string,
  body: { reason?: unknown; detail?: unknown },
): ReportCreateResponse {
  const ch = accessibleCharacterRow(characterId, userId);
  if (!ch) throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
  const reason = body.reason === undefined || body.reason === null || body.reason === '' ? 'other' : String(body.reason);
  if (!REPORT_REASONS.some((r) => r.key === reason)) {
    throw Object.assign(new Error('신고 사유가 올바르지 않습니다.'), { status: 400 });
  }
  const detail = String(body.detail ?? '').trim().slice(0, 500);
  const id = uid('report');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO reports(id, user_id, character_id, reason, detail, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`,
  ).run(id, userId, ch.id, reason, detail, ts);
  const row = db
    .prepare('SELECT r.*, c.name AS character_name FROM reports r LEFT JOIN characters c ON c.id = r.character_id WHERE r.id = ?')
    .get(id) as Row;
  const report = rowToReport(row);
  const count = db.prepare('SELECT COUNT(*) AS c FROM reports WHERE user_id = ?').get(userId) as { c: number };
  return { ok: true, report, totalReports: Number(count.c) };
}

/* ── 사용자 차단 ──────────────────────────────────────────── */

export function blockedIdsFor(userId: string): Set<string> {
  const rows = db.prepare('SELECT character_id FROM blocked_characters WHERE user_id = ?').all(userId) as {
    character_id: string;
  }[];
  return new Set(rows.map((r) => r.character_id));
}

export function isBlocked(userId: string, characterId: string): boolean {
  return !!db.prepare('SELECT 1 AS x FROM blocked_characters WHERE user_id = ? AND character_id = ?').get(userId, characterId);
}

export function listBlocked(userId: string): BlockedListResponse {
  const rows = db
    .prepare(
      `SELECT b.*, c.name, c.image_url, c.color, c.world_id, w.name AS world_name
       FROM blocked_characters b
       JOIN characters c ON c.id = b.character_id
       LEFT JOIN worlds w ON w.id = c.world_id
       WHERE b.user_id = ? ORDER BY b.created_at DESC`,
    )
    .all(userId) as Row[];
  const items: BlockedCharacter[] = rows.map(rowToBlocked);
  return { items, total: items.length };
}

export function blockCharacter(userId: string, characterId: string): BlockCharacterResponse {
  const ch = accessibleCharacterRow(characterId, userId);
  if (!ch) throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
  db.prepare('INSERT OR IGNORE INTO blocked_characters(user_id, character_id, created_at) VALUES (?, ?, ?)').run(
    userId,
    ch.id,
    nowIso(),
  );
  return { ok: true, characterId: ch.id, blocked: true };
}

export function unblockCharacter(userId: string, characterId: string): BlockCharacterResponse {
  db.prepare('DELETE FROM blocked_characters WHERE user_id = ? AND character_id = ?').run(userId, characterId);
  return { ok: true, characterId, blocked: false };
}

/* ── 관리자용(내 계정 기준) 안전 점검 요약 ───────────────── */

export function getSafetySummary(userId: string): SafetySummaryResponse {
  const settings = getSafetySettings(userId);
  const reports = listReports(userId);
  const blocked = listBlocked(userId);
  const logRows = db
    .prepare(
      `SELECT l.*, c.name AS character_name FROM safety_logs l LEFT JOIN characters c ON c.id = l.character_id
       WHERE l.user_id = ? ORDER BY l.created_at DESC, l.rowid DESC`,
    )
    .all(userId) as Row[];
  const logs: SafetyLog[] = logRows.map((r) => rowToSafetyLog(r));
  const byCategory: Record<string, number> = {};
  const byAction: Record<string, number> = {};
  for (const l of logs) {
    byCategory[l.category] = (byCategory[l.category] ?? 0) + 1;
    byAction[l.action] = (byAction[l.action] ?? 0) + 1;
  }
  return {
    scope: 'self',
    userId,
    settings,
    reports: {
      total: reports.total,
      open: reports.reports.filter((r) => r.status === 'open').length,
      items: reports.reports.slice(0, 20),
    },
    blocked: { total: blocked.total, items: blocked.items },
    filterLogs: { total: logs.length, recent: logs.slice(0, 20), byCategory, byAction },
    settingsHistory: getSafetyHistory(userId, 15),
    checkedAt: nowIso(),
  };
}

export function safetyLogsFor(userId: string, limit = 50): SafetyLog[] {
  const rows = db
    .prepare(
      `SELECT l.*, c.name AS character_name FROM safety_logs l LEFT JOIN characters c ON c.id = l.character_id
       WHERE l.user_id = ? ORDER BY l.created_at DESC, l.rowid DESC LIMIT ?`,
    )
    .all(userId, limit) as Row[];
  return rows.map((r) => rowToSafetyLog(r));
}
