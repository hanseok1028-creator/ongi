/**
 * 6단계: 로컬 규칙 기반 대화 요약기
 * · 일정 턴(기본 12메시지)마다 또는 "지금 요약하기"로 호출된다.
 * · 핵심 사건 · 약속 · 관계 변화 · 핵심 사실을 뽑아 장기/사건 기억으로 압축 저장할 재료를 만든다.
 * · 외부 LLM 연결 시에는 ExternalLLMProvider.summarizeConversation 이 같은 형태의 결과를 돌려준다.
 */
import type { Character, ConversationSummaryHighlights, Message } from '@ai-roleplay/shared';
import { truncate } from '../util.js';

export interface LocalSummaryDraft {
  content: string;
  highlights: ConversationSummaryHighlights;
}

const PROMISE_RE = /약속|꼭\s*(?:하|보|만나|가|해)|다음에|할게|보자|만나자|해\s*줄게|가자|지킬게/;
const EVENT_RE =
  /축제|시험|생일|고백|여행|사고|경기|발표|면접|입학|전학|졸업|데이트|첫날|갔다|갔어|왔다|왔어|했어|했다|봤어|봤다|만났어|만났다|먹었어|샀어|읽었어|끝냈어|시작했어/;
const RELATION_RE = /좋아해|사랑해|보고\s*싶|보고싶|설레|친구|절친|동반자|동생|형|누나|오빠|언니|선배|후배|고마워|미안|화났|서운|다정|믿어/;
const FACT_RE = /이름|살|좋아하|싫어하|취미|꿈|학교|직업|사는|취향|비밀|기억/;

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？\n])\s*/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2);
}

function stripDecorations(text: string): string {
  return text
    .replace(/\*[^*]+\*/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pushUnique(arr: string[], value: string, max = 3): void {
  const cleaned = truncate(value.replace(/\s+/g, ' ').trim(), 110);
  if (!cleaned) return;
  if (arr.some((x) => x === cleaned || x.includes(cleaned) || cleaned.includes(x))) return;
  if (arr.length < max) arr.push(cleaned);
}

export function summarizeMessagesLocal(messages: Message[], character: Character): LocalSummaryDraft {
  const highlights: ConversationSummaryHighlights = { events: [], promises: [], relationChanges: [], keyFacts: [] };
  const userMessages = messages.filter((m) => m.role === 'user');
  const charMessages = messages.filter((m) => m.role === 'character');

  for (const m of messages) {
    const baseText = `${m.actionText} ${m.content}`.trim();
    const clean = stripDecorations(baseText);
    if (!clean) continue;
    for (const sentence of splitSentences(clean)) {
      if (m.role === 'user') {
        if (PROMISE_RE.test(sentence)) pushUnique(highlights.promises, sentence);
        else if (EVENT_RE.test(sentence)) pushUnique(highlights.events, sentence);
        else if (RELATION_RE.test(sentence)) pushUnique(highlights.relationChanges, sentence);
        else if (FACT_RE.test(sentence)) pushUnique(highlights.keyFacts, sentence);
      } else if (m.role === 'character') {
        if (/약속|기억할게|잊지\s*않|함께|같이\s*가|좋아해|고마워|미안/.test(sentence) && sentence.length <= 110) {
          if (/약속|기억할게|잊지\s*않/.test(sentence)) pushUnique(highlights.promises, `${character.name}: ${sentence}`);
          else if (/좋아해|고마워|미안|함께|같이\s*가/.test(sentence)) pushUnique(highlights.relationChanges, `${character.name}: ${sentence}`);
        }
      }
    }
  }

  /* 아무 규칙에도 걸리지 않았으면 사용자 발화 앞뒤 문장으로 핵심 사실을 채운다 */
  if (
    highlights.events.length === 0 &&
    highlights.promises.length === 0 &&
    highlights.relationChanges.length === 0 &&
    highlights.keyFacts.length === 0
  ) {
    const first = userMessages[0];
    const last = userMessages[userMessages.length - 1];
    if (first) pushUnique(highlights.keyFacts, stripDecorations(`${first.actionText} ${first.content}`));
    if (last && last.id !== first?.id) {
      pushUnique(highlights.keyFacts, stripDecorations(`${last.actionText} ${last.content}`));
    }
  }

  const turnCount = userMessages.length;
  const lastCharLine = charMessages[charMessages.length - 1];
  const parts: string[] = [];
  parts.push(`[${character.name}와의 대화 요약 · ${messages.length}메시지/${turnCount}턴]`);
  if (highlights.events.length) parts.push(`사건: ${highlights.events.join(' / ')}`);
  if (highlights.promises.length) parts.push(`약속: ${highlights.promises.join(' / ')}`);
  if (highlights.relationChanges.length) parts.push(`관계 변화: ${highlights.relationChanges.join(' / ')}`);
  if (highlights.keyFacts.length) parts.push(`핵심 사실: ${highlights.keyFacts.join(' / ')}`);
  if (lastCharLine) {
    const tail = truncate(stripDecorations(lastCharLine.content), 70);
    if (tail) parts.push(`최근 반응: ${character.name} — "${tail}"`);
  }
  return { content: truncate(parts.join('. '), 480), highlights };
}
