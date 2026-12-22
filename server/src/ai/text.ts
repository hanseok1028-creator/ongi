/** 한국어 텍스트 처리 유틸: 토큰화 · 키워드 추출 · 유사도 · 결정적 선택 */

const STOPWORDS = new Set([
  '그리고', '그러나', '하지만', '그래서', '그런데', '그건', '그거', '이거', '저거', '이건', '저건',
  '나는', '내가', '너는', '네가', '우리', '저는', '제가', '당신', '그냥', '정말', '진짜', '너무',
  '아주', '매우', '좀', '조금', '있다', '있다는', '한다', '했다', '입니다', '이에요', '예요', '이야',
  '거야', '거예요', '같아', '같은', '해서', '하고', '에는', '에서', '으로', '라고', '라는', '이랑',
  '한테', '에게', '보다', '처럼', '만큼', '때문', '오늘', '어제', '내일', '지금', '아까', '나중에',
  '뭐야', '뭐지', '뭐임', '왜', '어디', '누구', '언제', '어떻게', '어떤', '무슨', '있어', '없어',
  '해줘', '할게', '할래', '거지', '거든', '다면', '으면', '는데', '니까', '아서',
  '어서', '라서', '면서', '지만', '거나', '든지', '부터', '까지', '만', '도', '의', '가', '이', '은', '는',
  '전에', '내가', '그때', '저번에', '기억나', '기억해', '거', '것',
]);

const PARTICLE_SUFFIXES = [
  '이라고', '이라는', '이라도', '에서는', '에게는', '으로는', '에서', '에게', '한테', '으로', '까지', '부터', '처럼', '보다', '만큼',
  '이랑', '하고', '하는', '한다', '하며', '하면', '해서', '해요', '합니다', '했습니다', '했다', '했어', '할게', '할래',
  '라도', '이며', '이고', '이야', '예요', '이에요', '입니다', '다면', '인데',
  '은', '는', '이', '가', '을', '를', '에', '의', '와', '과', '도', '로', '만', '야', '아', '다',
];

export function stripParticle(word: string): string {
  for (const suffix of PARTICLE_SUFFIXES) {
    if (word.length - suffix.length >= 2 && word.endsWith(suffix)) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

/** 단어 단위 토큰 (형태소 근사: 조사 제거). 키워드 저장·중복 판정에 사용한다. */
export function tokenizeWords(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const out = new Set<string>();
  for (const raw of cleaned.split(' ')) {
    if (!raw) continue;
    if (raw.length >= 2 && !STOPWORDS.has(raw)) out.add(raw);
    const stem = stripParticle(raw);
    if (stem.length >= 2 && !STOPWORDS.has(stem)) out.add(stem);
  }
  return [...out];
}

/** 검색용 토큰: 단어 + 한글 2-gram(부분 일치·띄어쓰기 변화 보정) */
export function tokenizeForSearch(text: string): { words: string[]; bigrams: string[] } {
  const words = tokenizeWords(text);
  const bigrams = new Set<string>();
  for (const w of words) {
    if (w.length >= 2 && /[가-힣]/.test(w)) {
      for (let i = 0; i < w.length - 1; i += 1) bigrams.add(w.slice(i, i + 2));
    }
  }
  /* 띄어쓰기 변화 보정: 단어 경계를 이어 붙인 문자열의 2-gram 도 후보에 넣는다 ("딸기 우유" ↔ "딸기우유") */
  const joined = words.filter((w) => /[가-힣]/.test(w)).join('');
  if (joined.length >= 3) {
    for (let i = 0; i < joined.length - 1; i += 1) bigrams.add(joined.slice(i, i + 2));
  }
  return { words, bigrams: [...bigrams] };
}

export function extractKeywords(text: string, limit = 8): string[] {
  const words = tokenizeWords(text);
  // 긴 단어(의미어) 우선, 중복 제거
  const sorted = [...new Set(words)].sort((a, b) => b.length - a.length || a.localeCompare(b));
  return sorted.slice(0, limit);
}

export function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const t of new Set(a)) if (setB.has(t)) inter += 1;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 같은 seed 면 항상 같은 항목을 고른다 (결정적 로컬 엔진) */
export function pickDeterministic<T>(pool: readonly T[], seed: string | number): T {
  const h = typeof seed === 'number' ? seed : hashString(seed);
  return pool[h % pool.length];
}

/** 메시지에서 인용할 핵심 명사 추출 (첫 번째로 긴 토큰) */
export function salientKeyword(text: string): string {
  const words = [...new Set(tokenizeWords(text).map((w) => stripParticle(w)))].filter(
    (w) => w.length >= 2 && !/^(응|어|음|아|네|예|좋|나|너|저|제|거|것)$/.test(w),
  );
  if (words.length === 0) return '';
  return [...words].sort((a, b) => b.length - a.length)[0];
}

export function sentenceCount(text: string): number {
  return Math.max(1, text.split(/[.!?。！？\n]/).filter((s) => s.trim().length > 0).length);
}
