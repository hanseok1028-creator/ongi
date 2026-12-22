/**
 * 7단계: 비밀 접근 제어(Secret Gate) 서비스
 * · 캐릭터 A의 비밀 기억은 A 본인(또는 같은 사용자 계정의 관리 화면)만 전체 내용을 본다.
 * · 다른 캐릭터 B 에게는 shared_with 허용 목록에 있거나 명시적 공개 로그(secret_reveals)가 있을 때만 허용된다.
 * · 1:1 대화에서 신뢰도 임계값 + 직접 질문/키워드 조건을 충족하면 플레이어에게 공개하고 로그를 남긴다.
 */
import {
  MEMORY_TYPE_META,
  type Character,
  type CharacterSecretsResponse,
  type Memory,
  type SecretGateCharacterSummary,
  type SecretGateOverview,
  type SecretItemView,
  type SecretRevealLog,
  type SecretRevealNotice,
  type World,
  type WorldEvent,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToCharacter, rowToMemory, rowToSecretReveal } from '../mappers.js';
import { extractKeywords, tokenizeWords } from '../ai/text.js';
import { clamp, nowIso, safeJsonParse, truncate, uid } from '../util.js';

type Row = Record<string, unknown>;

function characterRow(id: string): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Row | undefined;
  return row ? rowToCharacter(row) : null;
}

function accessible(userId: string, ch: Character | null): boolean {
  if (!ch) return false;
  return ch.isPublic || ch.ownerId === userId;
}

function secretMemoriesOf(userId: string, characterId: string): Memory[] {
  const rows = db
    .prepare(
      `SELECT * FROM memories
       WHERE user_id = ? AND character_id = ? AND (access_scope = 'secret' OR type = 'secret')
       ORDER BY pinned DESC, importance DESC, created_at DESC`,
    )
    .all(userId, characterId) as Row[];
  return rows.map(rowToMemory);
}

function allMemoriesOf(userId: string, characterId: string): Memory[] {
  const rows = db
    .prepare('SELECT * FROM memories WHERE user_id = ? AND character_id = ? ORDER BY pinned DESC, importance DESC, created_at DESC')
    .all(userId, characterId) as Row[];
  return rows.map(rowToMemory);
}

export function isSecretMemory(m: Pick<Memory, 'accessScope' | 'type'>): boolean {
  return m.accessScope === 'secret' || m.type === 'secret';
}

export function secretRevealedTo(userId: string, memoryId: string, viewerCharacterId: string): boolean {
  /* explicit_share 는 shared_with 허용 목록의 이력 로그 — 접근 권한은 현재 shared_with 가 결정한다.
     명시적 "비밀 털어놓기" 이벤트(다른 조건으로 다른 캐릭터에게 공개된 로그)만 별도 허용으로 본다. */
  const row = db
    .prepare(
      `SELECT 1 AS x FROM secret_reveals
       WHERE user_id = ? AND memory_id = ? AND revealed_to_character_id = ? AND condition_type != 'explicit_share' LIMIT 1`,
    )
    .get(userId, memoryId, viewerCharacterId);
  return !!row;
}

export function secretRevealedToPlayer(userId: string, memoryId: string, ownerCharacterId?: string): boolean {
  const row = ownerCharacterId
    ? db
        .prepare(
          `SELECT 1 AS x FROM secret_reveals
           WHERE user_id = ? AND memory_id = ? AND owner_character_id = ? AND revealed_to_character_id IS NULL LIMIT 1`,
        )
        .get(userId, memoryId, ownerCharacterId)
    : db
        .prepare(
          `SELECT 1 AS x FROM secret_reveals
           WHERE user_id = ? AND memory_id = ? AND revealed_to_character_id IS NULL LIMIT 1`,
        )
        .get(userId, memoryId);
  return !!row;
}

/** 캐릭터 A의 비밀을 다른 캐릭터 B 가 알 수 있는지 (API·프롬프트 공통 게이트) */
export function canCharacterKnowSecret(userId: string, memory: Memory, viewerCharacterId: string): boolean {
  if (memory.characterId === viewerCharacterId) return true;
  if (isSecretMemory(memory)) {
    if (memory.sharedWith.includes(viewerCharacterId)) return true;
    if (secretRevealedTo(userId, memory.id, viewerCharacterId)) return true;
    return false;
  }
  /* 비밀이 아닌 기억: world 공유 기억만 같은 세계관 캐릭터가 참조 가능 */
  return memory.accessScope === 'shared' && memory.type === 'world';
}

export function listSecretReveals(
  userId: string,
  opts: { worldId?: string; characterId?: string; limit?: number } = {},
): SecretRevealLog[] {
  const limit = opts.limit ?? 60;
  let sql = `SELECT r.*, c1.name AS owner_name, c2.name AS revealed_to_name, m.content AS memory_content
             FROM secret_reveals r
             LEFT JOIN characters c1 ON c1.id = r.owner_character_id
             LEFT JOIN characters c2 ON c2.id = r.revealed_to_character_id
             LEFT JOIN memories m ON m.id = r.memory_id
             WHERE r.user_id = ?`;
  const params: (string | number)[] = [userId];
  if (opts.worldId) {
    sql += ' AND r.world_id = ?';
    params.push(opts.worldId);
  }
  if (opts.characterId) {
    sql += ' AND (r.owner_character_id = ? OR r.revealed_to_character_id = ?)';
    params.push(opts.characterId, opts.characterId);
  }
  sql += ' ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?';
  params.push(limit);
  const rows = db.prepare(sql).all(...params) as Row[];
  return rows.map(rowToSecretReveal);
}

export function insertSecretReveal(input: {
  userId: string;
  worldId: string;
  memoryId: string;
  ownerCharacterId: string;
  revealedToCharacterId: string | null;
  conversationId?: string | null;
  conditionType: SecretRevealLog['conditionType'];
  conditionDetail: string;
  messageExcerpt: string;
  createdAt?: string;
}): SecretRevealLog {
  const id = uid('srev');
  const ts = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO secret_reveals(
      id, user_id, world_id, memory_id, owner_character_id, revealed_to_character_id, conversation_id,
      condition_type, condition_detail, message_excerpt, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.worldId,
    input.memoryId,
    input.ownerCharacterId,
    input.revealedToCharacterId,
    input.conversationId ?? null,
    input.conditionType,
    input.conditionDetail.slice(0, 200),
    input.messageExcerpt.slice(0, 200),
    ts,
  );
  const row = db
    .prepare(
      `SELECT r.*, c1.name AS owner_name, c2.name AS revealed_to_name, m.content AS memory_content
       FROM secret_reveals r
       LEFT JOIN characters c1 ON c1.id = r.owner_character_id
       LEFT JOIN characters c2 ON c2.id = r.revealed_to_character_id
       LEFT JOIN memories m ON m.id = r.memory_id
       WHERE r.id = ?`,
    )
    .get(id) as Row;
  return rowToSecretReveal(row);
}

export function getSecretGateOverview(userId: string, world: World): SecretGateOverview {
  const charRows = db
    .prepare('SELECT * FROM characters WHERE world_id = ? AND (is_public = 1 OR owner_id = ?) ORDER BY recommend_score DESC')
    .all(world.id, userId) as Row[];
  const chars = charRows.map((r) => rowToCharacter(r));
  const reveals = listSecretReveals(userId, { worldId: world.id, limit: 40 });
  const characters: SecretGateCharacterSummary[] = [];
  let totalSecrets = 0;
  let blockedPairs = 0;
  for (const c of chars) {
    const secrets = secretMemoriesOf(userId, c.id);
    const sharedCount = secrets.filter((s) => s.sharedWith.length > 0).length;
    const revealedCount = secrets.filter((s) => secretRevealedToPlayer(userId, s.id, c.id)).length;
    const lockedCount = secrets.filter((s) => s.sharedWith.length === 0 && !secretRevealedToPlayer(userId, s.id, c.id)).length;
    totalSecrets += secrets.length;
    for (const s of secrets) {
      for (const other of chars) {
        if (other.id === c.id) continue;
        if (!canCharacterKnowSecret(userId, s, other.id)) blockedPairs += 1;
      }
    }
    characters.push({
      characterId: c.id,
      characterName: c.name,
      secretCount: secrets.length,
      sharedCount,
      lockedCount,
      revealedCount,
    });
  }
  return {
    worldId: world.id,
    characters,
    reveals,
    totalSecrets,
    blockedBetweenCharacters: blockedPairs,
  };
}

/** 캐릭터 비밀 목록 — 다른 캐릭터 시점(viewerCharacterId)에서는 허용되지 않은 비밀 내용을 완전히 가린다. */
export function getCharacterSecrets(
  userId: string,
  ownerCharacterId: string,
  viewerCharacterId?: string | null,
): CharacterSecretsResponse {
  const owner = characterRow(ownerCharacterId);
  if (!owner || !accessible(userId, owner)) {
    throw Object.assign(new Error('캐릭터를 찾을 수 없습니다.'), { status: 404 });
  }
  const viewer = viewerCharacterId && viewerCharacterId !== ownerCharacterId ? characterRow(viewerCharacterId) : null;
  if (viewerCharacterId && viewerCharacterId !== ownerCharacterId) {
    if (!viewer || !accessible(userId, viewer) || viewer.worldId !== owner.worldId) {
      throw Object.assign(new Error('해당 세계관의 캐릭터가 아닙니다.'), { status: 400 });
    }
  }
  const isSelf = !viewer;
  const secrets = secretMemoriesOf(userId, ownerCharacterId);
  const items: SecretItemView[] = secrets.map((m) => {
    const revealedToPlayer = secretRevealedToPlayer(userId, m.id, ownerCharacterId);
    if (isSelf) {
      return {
        id: m.id,
        characterId: m.characterId,
        content: m.content,
        redacted: false,
        label: MEMORY_TYPE_META.secret.label,
        keywords: m.keywords,
        importance: m.importance,
        sharedWith: m.sharedWith,
        revealedToPlayer,
        createdAt: m.createdAt,
      };
    }
    const allowed = canCharacterKnowSecret(userId, m, viewer!.id);
    if (!allowed) {
      return {
        id: m.id,
        characterId: m.characterId,
        content: null,
        redacted: true,
        label: '🔒 비밀 (다른 캐릭터에게 차단됨)',
        keywords: [],
        importance: m.importance,
        sharedWith: [],
        revealedToPlayer: false,
        createdAt: m.createdAt,
      };
    }
    return {
      id: m.id,
      characterId: m.characterId,
      content: m.content,
      redacted: false,
      label: '🔓 공유 허용된 비밀',
      keywords: m.keywords,
      importance: m.importance,
      sharedWith: m.sharedWith,
      revealedToPlayer,
      createdAt: m.createdAt,
    };
  });
  const blockedCount = items.filter((i) => i.redacted).length;
  return {
    characterId: owner.id,
    characterName: owner.name,
    viewerCharacterId: viewer?.id ?? null,
    viewerName: viewer?.name,
    isSelf,
    secrets: items,
    blockedCount,
  };
}

export function updateMemorySharedWith(userId: string, memoryId: string, sharedWithRaw: unknown): Memory {
  const row = db.prepare('SELECT * FROM memories WHERE id = ?').get(memoryId) as Row | undefined;
  if (!row) throw Object.assign(new Error('기억을 찾을 수 없습니다.'), { status: 404 });
  const memory = rowToMemory(row);
  if (memory.userId !== userId) throw Object.assign(new Error('기억을 찾을 수 없습니다.'), { status: 404 });
  const owner = characterRow(memory.characterId);
  if (!owner || !accessible(userId, owner)) {
    throw Object.assign(new Error('기억을 찾을 수 없습니다.'), { status: 404 });
  }
  const raw = Array.isArray(sharedWithRaw) ? sharedWithRaw.map(String) : [];
  const valid: string[] = [];
  for (const id of [...new Set(raw)]) {
    if (id === owner.id) continue;
    const target = characterRow(id);
    if (!target || !accessible(userId, target) || target.worldId !== owner.worldId) {
      throw Object.assign(new Error('같은 세계관의 캐릭터에게만 비밀을 공유할 수 있습니다.'), { status: 400 });
    }
    valid.push(id);
  }
  const before = new Set(memory.sharedWith);
  const ts = nowIso();
  db.prepare('UPDATE memories SET shared_with = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    JSON.stringify(valid),
    ts,
    memoryId,
    userId,
  );
  /* 새로 허용된 캐릭터에게는 명시적 공유 로그를 남긴다 */
  for (const targetId of valid) {
    if (before.has(targetId)) continue;
    insertSecretReveal({
      userId,
      worldId: memory.worldId,
      memoryId: memory.id,
      ownerCharacterId: owner.id,
      revealedToCharacterId: targetId,
      conditionType: 'explicit_share',
      conditionDetail: `${owner.name}의 비밀을 ${characterRow(targetId)?.name ?? targetId}에게 명시적으로 공유`,
      messageExcerpt: truncate(memory.content, 100),
      createdAt: ts,
    });
  }
  return rowToMemory(db.prepare('SELECT * FROM memories WHERE id = ?').get(memoryId) as Row);
}

const DIRECT_QUESTION_RE = /비밀|숨기|숨기는|숨긴|털어놔|솔직히\s*말해|말\s*못\s*한|감추|감춘|뭐\s*감춘|숨기는\s*거/;

/* '비밀', '플레이어' 같은 일반 단어가 키워드 일치로 오인되지 않도록 제외 */
const SECRET_GENERIC_WORDS = new Set(['비밀', '플레이어', '털어놓은', '사실', '기억', '이야기', '얘기']);

function keywordOverlap(query: string, memory: Memory): { hit: boolean; matched: string[] } {
  const qWords = new Set(tokenizeWords(query));
  const memWords = new Set(tokenizeWords(`${memory.content} ${memory.keywords.join(' ')}`));
  const matched: string[] = [];
  for (const w of qWords) {
    if (w.length >= 2 && !SECRET_GENERIC_WORDS.has(w) && memWords.has(w)) matched.push(w);
  }
  const qSet = new Set(qWords);
  for (const k of memory.keywords) {
    const kw = String(k).toLowerCase();
    if (kw.length >= 2 && !SECRET_GENERIC_WORDS.has(kw) && (qSet.has(kw) || query.includes(kw))) matched.push(kw);
  }
  const uniq = [...new Set(matched)];
  return { hit: uniq.length >= 1, matched: uniq };
}

/**
 * 1:1 대화에서 비밀 공개 조건 판정.
 * 조건: (직접 질문 AND 신뢰도 >= 45) OR (키워드 일치 AND 신뢰도 >= 50) OR (직접 질문 AND 키워드 일치)
 * 공개 시 secret_reveals + world_events('secret_reveal') 에 로그를 남기고 알림 칩 데이터를 반환한다.
 */
export function evaluateSecretReveals(input: {
  userId: string;
  character: Character;
  world: World;
  conversationId: string | null;
  text: string;
  trustValue: number;
  messageExcerpt?: string;
  /** 이번 턴 사용자 메시지에서 방금 추출된 기억은 공개 판정에서 제외 */
  excludeMemoryIds?: string[];
}): { reveals: SecretRevealNotice[]; lockedCount: number; revealedMemories: Memory[] } {
  const secrets = secretMemoriesOf(input.userId, input.character.id);
  const directQuestion = DIRECT_QUESTION_RE.test(input.text);
  const reveals: SecretRevealNotice[] = [];
  const revealedMemories: Memory[] = [];
  let lockedCount = 0;
  const ts = nowIso();

  const excluded = new Set(input.excludeMemoryIds ?? []);
  for (const m of secrets) {
    if (excluded.has(m.id)) continue;
    /* 플레이어가 털어놓은 비밀은 캐릭터가 플레이어에게 "공개"할 대상이 아니다 */
    if (m.content.startsWith('플레이어가 털어놓은 비밀')) continue;
    const already = secretRevealedToPlayer(input.userId, m.id, input.character.id);
    if (already) continue;
    const overlap = keywordOverlap(input.text, m);
    /* 신뢰도 임계값 필수: 직접 질문은 45 이상, 키워드 일치는 50 이상 */
    const trustOkForQuestion = directQuestion && input.trustValue >= 45;
    const trustOkForKeyword = overlap.hit && input.trustValue >= 50;
    if (!trustOkForQuestion && !trustOkForKeyword) {
      lockedCount += 1;
      continue;
    }
    const conditionType: SecretRevealNotice['conditionType'] = directQuestion ? 'direct_question' : 'keyword';
    const parts: string[] = [];
    if (directQuestion) parts.push('직접 질문');
    if (overlap.hit) parts.push(`키워드 일치(${overlap.matched.slice(0, 3).join(', ')})`);
    parts.push(`신뢰도 ${Math.round(input.trustValue)} (임계 ${directQuestion ? 45 : 50})`);
    const conditionDetail = parts.join(' · ');
    insertSecretReveal({
      userId: input.userId,
      worldId: input.world.id,
      memoryId: m.id,
      ownerCharacterId: input.character.id,
      revealedToCharacterId: null,
      conversationId: input.conversationId,
      conditionType,
      conditionDetail,
      messageExcerpt: input.messageExcerpt ?? truncate(input.text, 100),
      createdAt: ts,
    });
    db.prepare(
      `INSERT INTO world_events(id, user_id, world_id, character_id, conversation_id, type, title, description, occurred_at, acknowledged)
       VALUES (?, ?, ?, ?, ?, 'secret_reveal', ?, ?, ?, 0)`,
    ).run(
      uid('evt'),
      input.userId,
      input.world.id,
      input.character.id,
      input.conversationId,
      `비밀이 드러났어요! · ${input.character.name}`,
      truncate(m.content, 140),
      ts,
    );
    reveals.push({
      memoryId: m.id,
      title: `${input.character.name}의 비밀`,
      label: '비밀이 드러났어요!',
      content: m.content,
      conditionType,
      conditionDetail,
      revealedAt: ts,
    });
    revealedMemories.push(m);
    if (reveals.length >= 2) break;
  }
  return { reveals, lockedCount, revealedMemories };
}

/** 새 비밀 기억이 생성될 때 shared_with 검증 (기본 []) */
export function normalizeSharedWith(raw: unknown): string[] {
  const parsed = typeof raw === 'string' ? safeJsonParse<string[]>(raw, []) : Array.isArray(raw) ? raw.map(String) : [];
  return [...new Set(parsed.filter((x) => typeof x === 'string' && x.trim()))].slice(0, 10);
}

/** 대화 응답/프롬프트에 들어갈 비밀 게이트 요약 텍스트 */
export function secretGatePromptBlock(secrets: Memory[], allowedIds: Set<string>): string {
  if (secrets.length === 0) return '(비밀 기억 없음)';
  const lines = secrets.map((s) =>
    allowedIds.has(s.id) ? `- [공개 허용] ${truncate(s.content, 90)}` : `- [🔒 차단됨 — 다른 캐릭터에게 절대 언급 금지] (키워드만: ${s.keywords.slice(0, 3).join(', ')})`,
  );
  return lines.join('\n');
}

export { allMemoriesOf, secretMemoriesOf };
