/**
 * 6단계 하이브리드 기억 검색 보조 모듈
 * · BM25 (한국어 조사 제거 단어 + 한글 2-gram 토큰)
 * · 로컬 해시/n-gram 임베딩 (외부 임베딩 API 없이 결정적으로 코사인 유사도 계산)
 *
 * 외부 임베딩 API(OpenAI text-embedding 등)로 교체할 때는
 * `embedText()` 구현만 비동기 API 호출로 바꾸면 되도록 순수 함수로 분리했다.
 */
import { hashString, tokenizeForSearch } from './text.js';

export const EMBED_DIM = 128;

/** 텍스트 → 정규화된 해시/n-gram 벡터 (L2 norm = 1, 결정적) */
export function embedText(text: string, dim = EMBED_DIM): number[] {
  const vec = new Array<number>(dim).fill(0);
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return vec;

  const words = cleaned.split(' ').filter(Boolean);
  for (const word of words) {
    /* 단어 자체 (가중치 1.4) */
    const wHash = hashString(`w:${word}`);
    vec[wHash % dim] += 1.4;
    /* 단어 내부 문자 unigram/bigram/trigram (어순 변화·부분 일치 보정) */
    const chars = [...word];
    for (let i = 0; i < chars.length; i += 1) {
      const uni = chars[i];
      vec[hashString(`u:${uni}`) % dim] += 0.18;
      if (i + 1 < chars.length) {
        const bi = chars[i] + chars[i + 1];
        vec[hashString(`b:${bi}`) % dim] += 0.55;
      }
      if (i + 2 < chars.length) {
        const tri = chars[i] + chars[i + 1] + chars[i + 2];
        vec[hashString(`t:${tri}`) % dim] += 0.35;
      }
    }
  }
  /* 구(3-gram) 단위 어순 보존 신호 */
  for (let i = 0; i + 2 < words.length; i += 1) {
    const gram = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
    vec[hashString(`g:${gram}`) % dim] += 0.9;
  }

  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dim; i += 1) vec[i] = vec[i] / norm;
  }
  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return Math.max(0, Math.min(1, dot));
}

/** 하이브리드 검색용 문서 토큰 (조사 제거 단어 + 한글 2-gram) */
export function documentTokens(text: string): string[] {
  const { words, bigrams } = tokenizeForSearch(text);
  /* 2-gram 은 단어보다 약한 신호로 2배 반복해 가중치를 준다 */
  return [...words, ...bigrams, ...bigrams];
}

export interface Bm25Result {
  raw: number;
  normalized: number;
}

/**
 * 후보 문서 전체에 대한 BM25 점수 계산 (k1=1.2, b=0.75) 후 0~1 정규화.
 * 문서가 1개여도 안전하게 동작한다.
 */
export function bm25Scores(queryTokens: string[], docsTokens: string[][]): Bm25Result[] {
  const N = docsTokens.length;
  if (N === 0) return [];
  const uniqueQuery = [...new Set(queryTokens)].filter(Boolean);
  if (uniqueQuery.length === 0) return docsTokens.map(() => ({ raw: 0, normalized: 0 }));

  const docLens = docsTokens.map((d) => d.length);
  const avgLen = docLens.reduce((s, n) => s + n, 0) / N || 1;

  /* df: 질의 토큰이 등장하는 문서 수 */
  const df = new Map<string, number>();
  const tfPerDoc = docsTokens.map((doc) => {
    const tf = new Map<string, number>();
    for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of uniqueQuery) if (tf.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
    return tf;
  });

  const k1 = 1.2;
  const b = 0.75;
  const raws = docsTokens.map((doc, i) => {
    const tf = tfPerDoc[i];
    let score = 0;
    for (const term of uniqueQuery) {
      const f = tf.get(term) ?? 0;
      if (f === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      const denom = f + k1 * (1 - b + (b * docLens[i]) / avgLen);
      score += idf * ((f * (k1 + 1)) / denom);
    }
    return score;
  });
  const maxRaw = Math.max(...raws, 0);
  return raws.map((raw) => ({
    raw,
    normalized: maxRaw > 0 ? Math.max(0, Math.min(1, raw / maxRaw)) : 0,
  }));
}
