/**
 * 6단계: 대화 요약 서비스
 * · 대화의 아직 요약되지 않은 메시지 구간을 요약기에 넘긴다 (로컬 규칙 요약기 / 외부 LLM 어댑터).
 * · 결과를 conversation_summaries 에 저장하고, 핵심 사건·약속·관계 변화·핵심 사실을
 *   장기/사건/관계 기억으로 압축 저장한다.
 * · 모든 조회/저장은 user_id + character_id 범위로 격리된다.
 */
import {
  MEMORY_TYPE_META,
  type ConversationSummary,
  type Memory,
  type MemoryAccessScope,
  type MemoryType,
  type SummarizeResponse,
} from '@ai-roleplay/shared';
import { db } from '../db.js';
import { rowToCharacter } from '../mappers.js';
import { getConversationRow, getMessages } from './store.js';
import { insertMemory, insertSummary, listMemories, listSummariesByConversation } from './memoryStore.js';
import { isDuplicateCandidate } from '../ai/memory.js';
import { extractKeywords } from '../ai/text.js';
import { getProvider } from '../ai/provider.js';
import { logUsage } from './usage.js';
import { nowIso } from '../util.js';

export async function summarizeConversation(
  conversationId: string,
  userId: string,
  opts: { auto?: boolean } = {},
): Promise<SummarizeResponse> {
  const conv = getConversationRow(conversationId);
  if (!conv) throw Object.assign(new Error('conversation not found'), { status: 404 });
  if (conv.userId !== userId) throw Object.assign(new Error('이 대화에 접근할 수 없습니다.'), { status: 403 });
  const chRow = db.prepare('SELECT * FROM characters WHERE id = ?').get(conv.characterId) as Record<string, unknown> | undefined;
  if (!chRow) throw Object.assign(new Error('character not found'), { status: 404 });
  const character = rowToCharacter(chRow);

  const all = getMessages(conv.id);
  /* 대화 되돌리기로 메시지 수가 줄었을 수 있으니 커버리지를 안전하게 보정 */
  const fromCount = Math.max(0, Math.min(conv.summaryCoveredCount ?? 0, all.length));
  const slice = all.slice(fromCount);
  if (slice.length === 0) {
    throw Object.assign(new Error('요약할 새 대화가 없습니다.'), { status: 400 });
  }

  const previous = listSummariesByConversation(conv.id, userId);
  const provider = getProvider();
  const summaryStartMs = Date.now();
  const result = await provider.summarizeConversation({
    character,
    messages: slice,
    previousSummary: previous[0]?.content ?? null,
  });
  try {
    logUsage({
      userId,
      conversationId: conv.id,
      characterId: character.id,
      kind: 'summary',
      engine: result.engine,
      model: provider.model,
      promptText: slice.map((m) => `${m.role}: ${m.content}`).join(' ').slice(0, 6000),
      completionText: `${result.content} ${JSON.stringify(result.highlights)}`,
      latencyMs: Date.now() - summaryStartMs,
    });
  } catch (err) {
    console.warn('[usage] 요약 사용량 로그 기록 실패:', (err as Error).message);
  }

  const ts = nowIso();
  const mutable = [...listMemories(character.id, userId)];
  const createdMemories: Memory[] = [];

  const addMem = (
    type: MemoryType,
    content: string,
    importance: number,
    extraKeywords: string[],
    accessScope?: MemoryAccessScope,
  ) => {
    const cleaned = content.trim().slice(0, 500);
    if (!cleaned) return;
    const keywords = [...new Set([...extraKeywords, ...extractKeywords(cleaned, 6)])].slice(0, 10);
    const scope = accessScope ?? MEMORY_TYPE_META[type].defaultScope;
    const candidate = { type, content: cleaned, keywords, importance, accessScope: scope };
    if (isDuplicateCandidate(candidate, mutable)) return;
    const created = insertMemory({
      userId,
      characterId: character.id,
      worldId: conv.worldId,
      conversationId: conv.id,
      type,
      content: cleaned,
      keywords,
      importance,
      accessScope: scope,
      createdAt: ts,
    });
    createdMemories.push(created);
    mutable.push(created);
  };

  /* 1) 압축 요약 → 장기 기억 */
  addMem('long_term', `대화 요약: ${result.content}`, 80, ['대화요약', '요약'], 'character');
  /* 2) 핵심 사건 · 약속 → 사건 기억 */
  if (result.highlights.events.length > 0) {
    addMem('event', `사건: ${result.highlights.events.join(' / ')}`, 72, ['사건'], 'character');
  }
  if (result.highlights.promises.length > 0) {
    addMem('event', `약속: ${result.highlights.promises.join(' / ')}`, 74, ['약속'], 'character');
  }
  /* 3) 관계 변화 → 관계 기억 */
  if (result.highlights.relationChanges.length > 0) {
    addMem('relation', `관계 변화: ${result.highlights.relationChanges.join(' / ')}`, 70, ['관계'], 'character');
  }
  /* 4) 핵심 사실 → 인물/장기 기억 (용량 보호를 위해 최대 1개) */
  if (result.highlights.keyFacts.length > 0 && createdMemories.length < 4) {
    addMem('person', `핵심 사실: ${result.highlights.keyFacts.join(' / ')}`, 68, ['핵심사실'], 'character');
  }

  const summary: ConversationSummary = insertSummary({
    userId,
    conversationId: conv.id,
    characterId: character.id,
    worldId: conv.worldId,
    content: result.content,
    highlights: result.highlights,
    messageCount: all.length,
    fromMessageCount: fromCount,
    createdMemoryIds: createdMemories.map((m) => m.id),
    createdAt: ts,
  });

  db.prepare('UPDATE conversations SET summary_covered_count = ?, last_summary_at = ? WHERE id = ?').run(
    all.length,
    ts,
    conv.id,
  );

  return { summary, createdMemories, auto: opts.auto };
}

export function countMessages(conversationId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?').get(conversationId) as { c: number };
  return Number(row.c);
}
