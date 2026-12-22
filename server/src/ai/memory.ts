import {
  MEMORY_EMBEDDING_WEIGHTS,
  MEMORY_HYBRID_WEIGHTS,
  MEMORY_SEARCH_WEIGHTS,
  MEMORY_TYPE_META,
  type Memory,
  type MemoryAccessScope,
  type MemoryScoreBreakdown,
  type MemoryType,
  type RetrievalMode,
} from '@ai-roleplay/shared';
import {
  clamp,
  daysAgoIso,
  safeJsonParse,
  truncate,
} from '../util.js';
import {
  extractKeywords,
  jaccard,
  stripParticle,
  tokenizeForSearch,
  tokenizeWords,
} from './text.js';
import { bm25Scores, cosineSimilarity, documentTokens, embedText } from './retrieval.js';

export interface ScoredMemory extends Memory {
  score: number;
  scoreBreakdown: MemoryScoreBreakdown;
}

export interface SearchOptions {
  nowIso?: string;
  limit?: number;
  /** 6단계: hybrid(기본) | keyword(기존) | embedding(로컬 임베딩 중심) */
  mode?: RetrievalMode;
}

export function weightsForRetrievalMode(mode: RetrievalMode): Record<string, number> {
  if (mode === 'keyword') return { ...MEMORY_SEARCH_WEIGHTS };
  if (mode === 'embedding') return { ...MEMORY_EMBEDDING_WEIGHTS };
  return { ...MEMORY_HYBRID_WEIGHTS };
}

/**
 * 7종 기억 검색 파이프라인 (결정적 · 설명 가능) — 6단계 하이브리드 고도화.
 * 1) 세계관/캐릭터 격리 필터 (호출자가 이미 user_id + character_id 로 조회)
 * 2) 어휘 신호: 기존 키워드 겹침(조사 제거 단어 + 한글 2-gram) + BM25(TF-IDF 포화)
 * 3) 의미 신호(옵션): 로컬 해시/n-gram 임베딩 벡터의 코사인 유사도
 * 4) 중요도 · 최근성(14일 반감) · 접근 빈도 · 고정(pinned) 가중 합산
 * 5) 비밀(secret) 기억은 키워드가 충분히 강하게 겹칠 때만 노출
 * 6) 상위 K 개 반환 + retrieval_mode · score_breakdown 첨부
 */
export function searchMemories(
  memories: Memory[],
  query: string,
  opts: SearchOptions = {},
): ScoredMemory[] {
  const mode: RetrievalMode = opts.mode ?? 'hybrid';
  const weights = weightsForRetrievalMode(mode);
  const nowMs = opts.nowIso ? Date.parse(opts.nowIso) : Date.now();
  const limit = opts.limit ?? 5;
  const q = tokenizeForSearch(query);
  const qWordSet = new Set(q.words);
  const qBigramSet = new Set(q.bigrams);
  const hasQuery = q.words.length > 0;
  /* "내가/나는/플레이어" 처럼 플레이어 본인을 묻는 질의면 플레이어 관련 기억을 우대한다 */
  const queryAboutPlayer = /(?:^|\s)(?:내|나|내가|나는|저|제|제가|저는|플레이어)/.test(query);

  /* 6단계: 후보 전체 기준 BM25 + 로컬 임베딩 벡터를 한 번에 계산 */
  const useBm25 = mode !== 'keyword';
  const useEmbedding = mode !== 'keyword';
  const queryTerms = [...q.words, ...q.bigrams, ...q.bigrams];
  const docTexts = memories.map((m) => `${m.content} ${m.keywords.join(' ')}`);
  const docsTokens = useBm25 ? docTexts.map((t) => documentTokens(t)) : [];
  const bm25 = useBm25 ? bm25Scores(queryTerms, docsTokens) : [];
  const queryVec = useEmbedding && hasQuery ? embedText(query) : [];

  const scored: ScoredMemory[] = [];
  for (let idx = 0; idx < memories.length; idx += 1) {
    const m = memories[idx];
    const memWords = new Set<string>([
      ...m.keywords.map((k) => stripParticle(String(k).toLowerCase())).filter(Boolean),
      ...tokenizeWords(m.content),
      ...m.keywords.map((k) => String(k).toLowerCase()),
    ]);
    const memBigrams = tokenizeForSearch(m.content + ' ' + m.keywords.join(' ')).bigrams;
    const memBigramSet = new Set(memBigrams);

    let matchedWords = 0;
    let matchedKeywords = 0;
    if (hasQuery) {
      for (const w of qWordSet) {
        if (memWords.has(w)) {
          matchedWords += 1;
          if (m.keywords.some((k) => stripParticle(String(k).toLowerCase()) === w)) matchedKeywords += 1;
        }
      }
    }
    let matchedBigrams = 0;
    if (hasQuery && qBigramSet.size > 0) {
      for (const b of qBigramSet) if (memBigramSet.has(b)) matchedBigrams += 1;
    }

    const wordCoverage = hasQuery ? matchedWords / Math.max(1, Math.min(q.words.length, 4)) : 0;
    const bigramCoverage = q.bigrams.length > 0 ? matchedBigrams / q.bigrams.length : 0;
    const keywordScore = hasQuery
      ? clamp(0.7 * Math.min(1, wordCoverage) + 0.2 * bigramCoverage + (matchedKeywords > 0 ? 0.1 : 0), 0, 1) +
        (queryAboutPlayer && (m.content.startsWith('플레이어') || m.keywords.includes('플레이어')) ? 0.15 : 0)
      : 0;
    const keywordScoreClamped = clamp(keywordScore, 0, 1);

    // 비밀 기억 게이트: 강한 키워드 일치가 없으면 검색 결과에서 제외
    if (m.accessScope === 'secret' && keywordScoreClamped < 0.35) continue;

    const ageDays = Math.max(0, (nowMs - Date.parse(m.createdAt)) / 86_400_000);
    const recencyScore = Math.exp(-ageDays / 14);
    const importanceScore = clamp(m.importance / 100, 0, 1);
    const frequencyScore = clamp(Math.log1p(m.accessCount) / Math.log(11), 0, 1);
    const pinnedScore = m.pinned ? 1 : 0;

    /* BM25 정규화 점수 (0~1) */
    const bm25Norm = useBm25 && hasQuery ? bm25[idx]?.normalized ?? 0 : 0;
    /* 로컬 임베딩 코사인 유사도 (0~1). 아주 낮은 우연 일치는 0 으로 눌러 노이즈를 줄인다. */
    let embSim = 0;
    if (useEmbedding && hasQuery) {
      const sim = cosineSimilarity(queryVec, embedText(docTexts[idx]));
      embSim = sim >= 0.18 ? sim : 0;
    }

    const breakdown: MemoryScoreBreakdown = {
      keyword: round3(keywordScoreClamped * (weights.keyword ?? 0)),
      importance: round3(importanceScore * (weights.importance ?? 0)),
      recency: round3(recencyScore * (weights.recency ?? 0)),
      frequency: round3(frequencyScore * (weights.frequency ?? 0)),
      pinned: round3(pinnedScore * (weights.pinned ?? 0)),
      bm25: round3(bm25Norm * (weights.bm25 ?? 0)),
      embedding: round3(embSim * (weights.embedding ?? 0)),
    };
    const total = round3(
      breakdown.keyword +
        breakdown.importance +
        breakdown.recency +
        breakdown.frequency +
        breakdown.pinned +
        (breakdown.bm25 ?? 0) +
        (breakdown.embedding ?? 0),
    );
    scored.push({ ...m, score: total, scoreBreakdown: breakdown, score_breakdown: breakdown });
  }

  scored.sort((a, b) => b.score - a.score || b.importance - a.importance || a.createdAt.localeCompare(b.createdAt));
  return scored.slice(0, limit);
}

/** 목록 검색(q) 화면에서 관련 기억만 남기는 판정 — 모드별 어휘/의미 신호 합 */
export function isRelevantHit(m: Memory): boolean {
  const b = m.scoreBreakdown;
  if (!b) return true;
  const lexical = (b.keyword ?? 0) > 0 || (b.bm25 ?? 0) > 0;
  const semantic = (b.embedding ?? 0) > 0.04;
  return lexical || semantic;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/* ────────────────────────────────────────────────────────────
 * 기억 자동 추출 (규칙 기반)
 * ──────────────────────────────────────────────────────────── */

export interface MemoryCandidate {
  type: MemoryType;
  content: string;
  keywords: string[];
  importance: number;
  accessScope: MemoryAccessScope;
  /** 동일 주제(키워드)에서 충돌 가능성이 있는 주제 라벨 (예: '이름', '나이') */
  subject?: string;
}

const NAME_STOP = new Set([
  '학생', '사람', '바보', '너', '친구', '선배', '후배', '동생', '누나', '형', '오빠', '언니', '사장',
  '선생님', '의사', '개발자', '작가', '기사', '용사', '마법사', '안드로이드', '로봇', '사람이야',
  '그냥', '진짜', '정말', '아직', '지금', '오늘', '내일', '여기', '거기', '이곳', '그곳', '누구',
]);

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？\n])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function cleanSentence(s: string): string {
  return s
    .replace(/^[\s*~-]+|[\s*~-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 마지막 글자의 받침 여부에 따라 목적격 조사를 붙인다 (을/를) */
function withObjectParticle(word: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) return word + ((last - 0xac00) % 28 !== 0 ? '을' : '를');
  return `${word}을(를)`;
}

function cleanCapturedName(raw: string): string {
  let name = raw.trim();
  name = name.replace(/(이라고|이라|이고|이며|이다|이야|야|입니다|이에요|예요|라고)$/, '');
  if (name.length > 2) name = name.replace(/(이|가|은|는|도|만)$/, '');
  return name;
}

const JOB_RE =
  /(고등학교|중학교|초등학교|대학교|고등학생|중학생|대학생|학생|회사원|직장인|선생님|교사|프리랜서|개발자|프로그래머|디자이너|의사|간호사|약사|알바|아르바이트|카페\s*사장|기사|연구원|작가|유튜버|가수|배우|운동선수|농구부|축구부)/;

const EVENT_STRONG_RE = /축제|시험|생일|고백|약속|여행|사고|경기|발표|면접|입학|전학|졸업|데이트|첫날/;
const VERB_RE = /(갔다|갔어|왔다|왔어|했어|했다|먹었어|먹었다|봤어|봤다|만났어|만났다|샀어|샀다|읽었어|읽었다|끝냈어|끝냈다|시작했어|시작했다|잤어|잤다|깼어|깼다|쳤어|쳤다|받았어|받았다|울었어|울었다|웃었어|웃었다)/;

export function extractMemoriesFromText(text: string, characterName?: string): MemoryCandidate[] {
  const out: MemoryCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: MemoryCandidate) => {
    const key = tokenizeWords(c.content).sort().join('|');
    if (!key || seen.has(key)) return;
    // 기존 후보와 매우 유사하면 중복으로 본다
    for (const prev of out) {
      if (jaccard(tokenizeWords(prev.content), tokenizeWords(c.content)) > 0.7) return;
    }
    seen.add(key);
    out.push(c);
  };
  const raw = cleanSentence(text);
  if (!raw) return out;
  const sentences = splitSentences(raw).map(cleanSentence);

  /* 1. 이름 */
  const nameMatch =
    raw.match(/(?:내|제)\s*이름(?:은|는|이|가)?\s*([가-힣A-Za-z]{2,6})/) ||
    raw.match(/(?:나는|저는)\s*([가-힣]{2,4})\s*(?:이야|야|이라고|라고|이고|이며|입니다|이에요|예요)/);
  if (nameMatch) {
    const name = cleanCapturedName(nameMatch[1]);
    if (name.length >= 2 && !NAME_STOP.has(name) && name !== characterName) {
      push({
        type: 'person',
        content: `플레이어의 이름은 ${name}이다.`,
        keywords: ['이름', name],
        importance: 88,
        accessScope: 'character',
        subject: '이름',
      });
    }
  }

  /* 2. 나이 */
  const ageMatch = raw.match(/(\d{1,2})\s*(?:살|세)/);
  if (ageMatch && Number(ageMatch[1]) >= 8 && Number(ageMatch[1]) <= 99) {
    const age = ageMatch[1];
    push({
      type: 'person',
      content: `플레이어는 ${age}살이다.`,
      keywords: ['나이', `${age}살`],
      importance: 70,
      accessScope: 'character',
      subject: '나이',
    });
  }

  /* 3. 직업/학교 */
  const jobMatch = raw.match(JOB_RE);
  if (jobMatch && nameMatch?.[1] !== jobMatch[1]) {
    push({
      type: 'person',
      content: `플레이어는 ${jobMatch[1]}이다.`,
      keywords: ['직업', jobMatch[1]],
      importance: 62,
      accessScope: 'character',
      subject: '직업',
    });
  }

  /* 4. 좋아하는 것 / 싫어하는 것 */
  const likeMatch =
    raw.match(/([가-힣A-Za-z0-9]{1,10}?)(?:을|를)?\s*(?:정말|엄청|너무|많이|되게|진짜|제일|가장)?\s*(?:좋아해|좋아한다|좋아함)/);
  if (likeMatch) {
    const thing = likeMatch[1].replace(/(이|가|을|를)$/, '');
    if (thing.length >= 1 && !/^(너|당신|그대|널|나|저|그|이것|그것|저것|것)$/.test(thing) && thing !== characterName) {
      push({
        type: 'long_term',
        content: `플레이어는 ${withObjectParticle(thing)} 좋아한다.`,
        keywords: [...extractKeywords(thing, 3), '좋아함'],
        importance: 64,
        accessScope: 'character',
        subject: '취향',
      });
    }
  }
  const likeNoun = raw.match(/좋아하는\s*(?:것은|건|거는|음식은|음식|거)\s*([^.!,?]{1,24})/);
  if (
    likeNoun &&
    !/기억|알아|모르|뭐|어떤|해줘|줄래|건가|거야|까/.test(likeNoun[1]) &&
    !/기억\s*나|기억해|기억나/.test(raw)
  ) {
    const thing = cleanSentence(likeNoun[1]).replace(/(이야|야|이다|이에요|예요|을|를|이|가)$/, '');
    if (thing.length >= 1 && !/^(거|것|기억나|모르겠어)$/.test(thing)) {
      push({
        type: 'long_term',
        content: `플레이어가 좋아하는 것: ${thing}`,
        keywords: [...extractKeywords(thing, 4), '좋아함'],
        importance: 62,
        accessScope: 'character',
        subject: '취향',
      });
    }
  }
  const hateMatch =
    raw.match(/([가-힣A-Za-z0-9]{1,10}?)(?:을|를)?\s*(?:정말|엄청|너무|많이|진짜|제일)?\s*(?:싫어해|싫어한다|못\s*먹어|못\s*해)/);
  if (hateMatch) {
    const thing = hateMatch[1].replace(/(이|가|을|를)$/, '');
    if (thing.length >= 1 && thing !== characterName) {
      push({
        type: 'long_term',
        content: `플레이어는 ${withObjectParticle(thing)} 싫어한다.`,
        keywords: [...extractKeywords(thing, 3), '싫어함'],
        importance: 60,
        accessScope: 'character',
        subject: '취향',
      });
    }
  }

  /* 5. 비밀 / 고백 */
  if (/비밀|아무한테도|말하지\s*마|털어놓|고백할게/.test(raw)) {
    for (const s of sentences) {
      if (/비밀|아무한테도|말하지\s*마|털어놓|고백/.test(s)) {
        push({
          type: 'secret',
          content: `플레이어가 털어놓은 비밀: ${truncate(s, 80)}`,
          keywords: extractKeywords(s, 6),
          importance: 82,
          accessScope: 'secret',
        });
        break;
      }
    }
  }

  /* 6. 약속 */
  if (/약속|꼭|다음에/.test(raw) && /(할게|보자|만나자|해줄게|가자|할래|지키)/.test(raw)) {
    for (const s of sentences) {
      if (/약속|꼭|다음에/.test(s)) {
        push({
          type: 'event',
          content: `플레이어와의 약속: ${truncate(s, 80)}`,
          keywords: [...extractKeywords(s, 6), '약속'],
          importance: 72,
          accessScope: 'character',
        });
        break;
      }
    }
  }

  /* 7. 관계 */
  const relMatch =
    raw.match(/(?:내|제|우리)\s*(친구|절친|단짝|여자친구|남자친구|동생|형|누나|오빠|언니|엄마|아빠|사촌|동료|선배|후배|선생님)/) ||
    raw.match(/(친구|절친|단짝|여자친구|남자친구|동료|선배|후배)\s*(?:야|이다|이야|인데|랑|와|이랑)/);
  if (relMatch) {
    for (const s of sentences) {
      if (relMatch[1] && s.includes(relMatch[1])) {
        push({
          type: 'relation',
          content: `플레이어의 관계: ${truncate(cleanSentence(s), 80)}`,
          keywords: [...extractKeywords(s, 5), '관계'],
          importance: 68,
          accessScope: 'character',
        });
        break;
      }
    }
  }

  /* 8. 세계관 정보 */
  if (/(?:이\s*세계|이곳은|여기는|세계관|마법|길드|제국|왕국|우주정거장|이 학교|우리 학교)/.test(raw)) {
    for (const s of sentences) {
      if (s.length >= 10 && /(?:이\s*세계|이곳은|여기는|세계관|마법|길드|제국|왕국|우주정거장|이 학교|우리 학교)/.test(s)) {
        push({
          type: 'world',
          content: `세계관 정보: ${truncate(s, 90)}`,
          keywords: [...extractKeywords(s, 6), '세계'],
          importance: 56,
          accessScope: 'shared',
        });
        break;
      }
    }
  }

  /* 9. 사건 / 일상 (문장 단위) */
  if (VERB_RE.test(raw)) {
    for (const s of sentences) {
      if (!VERB_RE.test(s) || s.length < 6) continue;
      const isStrong = EVENT_STRONG_RE.test(s);
      push({
        type: isStrong ? 'event' : 'short_term',
        content: isStrong ? `플레이어가 겪은 사건: ${truncate(s, 80)}` : `플레이어의 최근 이야기: ${truncate(s, 80)}`,
        keywords: extractKeywords(s, 6),
        importance: isStrong ? 66 : 36,
        accessScope: 'character',
      });
    }
  }

  return out.slice(0, 5);
}

/** 새 후보가 기존 기억과 충돌(같은 주제 · 다른 내용)하는지 판정 */
export function findConflicts(candidate: MemoryCandidate, existing: Memory[]): Memory[] {
  const conflicts: Memory[] = [];
  for (const m of existing) {
    if (m.locked) continue;
    const sameSubject =
      candidate.subject != null &&
      m.keywords.includes(candidate.subject) &&
      m.type === candidate.type;
    const sameName = candidate.subject === '이름' && m.keywords.includes('이름');
    const sameAge = candidate.subject === '나이' && m.keywords.includes('나이');
    if ((sameSubject || sameName || sameAge) && m.content !== candidate.content) {
      const sim = jaccard(tokenizeWords(m.content), tokenizeWords(candidate.content));
      if (sim < 0.85) conflicts.push(m);
    }
  }
  return conflicts;
}

export function isDuplicateCandidate(candidate: MemoryCandidate, existing: Memory[]): Memory | null {
  const candTokens = tokenizeWords(candidate.content);
  for (const m of existing) {
    if (m.type !== candidate.type) continue;
    if (m.content === candidate.content) return m;
    if (jaccard(candTokens, tokenizeWords(m.content)) > 0.82) return m;
  }
  return null;
}

export function defaultImportanceFor(type: MemoryType): number {
  return MEMORY_TYPE_META[type].defaultImportance;
}

/**
 * 6단계 short_term → long_term 자동 승격 규칙.
 * · 잠금(locked) 기억은 타입을 바꾸지 않는다.
 * · 1일 이상 지났고 (중요도 45 이상 OR 접근 2회 이상 OR 중요도 35 이상 + 접근 1회 + 2일 경과)이면 승격.
 */
export function shouldPromoteShortTerm(m: Memory, nowMs = Date.now()): boolean {
  if (m.type !== 'short_term' || m.locked) return false;
  const ageDays = (nowMs - Date.parse(m.createdAt)) / 86_400_000;
  if (ageDays < 1) return false;
  if (m.importance >= 45) return true;
  if (m.accessCount >= 2 && m.importance >= 25) return true;
  if (ageDays >= 2 && m.importance >= 35 && m.accessCount >= 1) return true;
  return false;
}

/** 시드 헬퍼: 문장에서 키워드 배열을 JSON 문자열로 */
export function keywordsJson(content: string, extra: string[] = []): string {
  return JSON.stringify([...new Set([...extra, ...extractKeywords(content, 6)])].slice(0, 10));
}

export function parseKeywords(value: unknown): string[] {
  return safeJsonParse<string[]>(value, []);
}

export function seedCreatedAt(daysAgo: number): string {
  return daysAgoIso(daysAgo);
}
