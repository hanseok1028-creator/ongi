import { EMOTIONS, EMOTION_META, type EmotionKey, type EmotionStateRow } from '@ai-roleplay/shared';
import { clamp } from '../util.js';

export type EmotionValues = Record<EmotionKey, number>;

export function zeroEmotions(): EmotionValues {
  return Object.fromEntries(EMOTIONS.map((k) => [k, 0])) as EmotionValues;
}

/** 감정별 기본 성향(베이스라인). 캐릭터 시드의 baseline 이 없을 때 쓰는 기본값. */
export function defaultBaseline(): Partial<Record<EmotionKey, number>> {
  return { affection: 15, trust: 20, pride: 25, joy: 18, loneliness: 8, anxiety: 6 };
}

interface LexiconRule {
  pattern: RegExp;
  delta: Partial<Record<EmotionKey, number>>;
  trigger: string;
}

/**
 * 규칙 기반 감정 분석 렉시콘.
 * 외부 LLM 연결 시에도 이 렉시콘은 "안전망"으로 남고, LLM 응답의 emotionDelta 를 합산한다.
 */
const LEXICON: LexiconRule[] = [
  { pattern: /고마워|고맙|감사|덕분/, delta: { joy: 6, affection: 5, trust: 4, relief: 3 }, trigger: '감사 표현' },
  { pattern: /사랑해|좋아해|설레|보고\s*싶|보고싶/, delta: { affection: 10, excitement: 8, joy: 5, trust: 3 }, trigger: '애정 표현' },
  { pattern: /예뻐|예쁘|멋있|멋져|귀여|잘했|최고|대단|천재/, delta: { joy: 7, pride: 5, affection: 4, excitement: 3 }, trigger: '칭찬' },
  { pattern: /바보|멍청|한심|싫어|꺼져|닥쳐|짜증|화나|밉상|최악/, delta: { anger: 9, hurt: 10, affection: -8, trust: -5, disappointment: 5, joy: -4 }, trigger: '거친 말' },
  { pattern: /미안|사과|잘못했|용서|내\s*탓/, delta: { hurt: -6, anger: -5, trust: 3, relief: 3, guilt: 2 }, trigger: '사과' },
  { pattern: /슬퍼|슬프|울고|울어|우울|힘들|지쳤|피곤|외로|그리워/, delta: { sadness: 7, loneliness: 4, affection: 3, longing: 3, joy: -3 }, trigger: '위로가 필요한 말' },
  { pattern: /무서워|무섭|공포|겁나|떨려|두려/, delta: { fear: 8, anxiety: 6, trust: 2 }, trigger: '두려움' },
  { pattern: /시험|숙제|과제|마감|지각|벌점|면접|발표/, delta: { anxiety: 6, sadness: 2, surprise: 1 }, trigger: '부담/시험' },
  { pattern: /축제|생일|선물|놀러|여행|파티|소풍|데이트/, delta: { excitement: 8, joy: 6, affection: 3 }, trigger: '즐거운 약속' },
  { pattern: /비밀|솔직|진실|고백|털어놓/, delta: { surprise: 5, trust: 6, affection: 3, anxiety: 2 }, trigger: '비밀/고백' },
  { pattern: /잘\s*자|굿밤|안녕히|잘\s*있어|이만/, delta: { affection: 3, relief: 2, longing: 2, loneliness: 2 }, trigger: '작별 인사' },
  { pattern: /같이|만나|어디|놀자|보러\s*갈/, delta: { excitement: 5, affection: 3, surprise: 1 }, trigger: '만남/초대' },
  { pattern: /기억\s*나|기억해|잊었|까먹|전에\s*말/, delta: { surprise: 3, trust: 2, longing: 2 }, trigger: '기억 소환' },
  { pattern: /화났|삐쳤|서운|섭섭/, delta: { hurt: 5, sadness: 2, affection: 2 }, trigger: '서운함 호소' },
  { pattern: /누구야|누구|뭐야|뭐야\?|왜|어떻게|알려줘|궁금/, delta: { surprise: 2 }, trigger: '질문' },
  { pattern: /\?|？/, delta: { surprise: 1 }, trigger: '질문' },
  { pattern: /ㅋㅋ|ㅎㅎ|웃겨|장난|농담/, delta: { joy: 5, excitement: 3, affection: 2 }, trigger: '웃음' },
  { pattern: /다정|따뜻|힘이\s*돼|기대돼|믿어/, delta: { trust: 6, affection: 5, joy: 3, relief: 2 }, trigger: '신뢰 표현' },
  { pattern: /질투|샘나|부럽/, delta: { jealousy: 4, pride: 2, longing: 2 }, trigger: '질투/부러움' },
];

export interface EmotionAnalysis {
  delta: Partial<Record<EmotionKey, number>>;
  triggers: string[];
}

export function analyzeEmotion(text: string): EmotionAnalysis {
  const delta: Partial<Record<EmotionKey, number>> = {};
  const triggers: string[] = [];
  for (const rule of LEXICON) {
    if (rule.pattern.test(text)) {
      triggers.push(rule.trigger);
      for (const [k, v] of Object.entries(rule.delta)) {
        if (!(EMOTIONS as readonly string[]).includes(k)) continue;
        const key = k as EmotionKey;
        delta[key] = (delta[key] ?? 0) + (v as number);
      }
    }
  }
  return { delta, triggers };
}

/** 감정 누적: 델타 적용 + 베이스라인으로 4% 완만한 회귀 + 0~100 클램프 */
export function applyEmotionDelta(
  current: EmotionValues,
  delta: Partial<Record<EmotionKey, number>>,
  baseline: Partial<Record<EmotionKey, number>>,
): EmotionValues {
  const base = { ...defaultBaseline(), ...baseline };
  const next = zeroEmotions();
  for (const key of EMOTIONS) {
    const cur = current[key] ?? 0;
    const b = base[key] ?? 0;
    const drifted = cur + (b - cur) * 0.04;
    const d = delta[key] ?? 0;
    next[key] = Math.round(clamp(drifted + d, 0, 100));
  }
  return next;
}

export function dominantEmotion(values: EmotionValues): { key: EmotionKey; value: number } {
  let best: EmotionKey = 'joy';
  let bestVal = -1;
  for (const k of EMOTIONS) {
    const v = values[k] ?? 0;
    if (v > bestVal) {
      bestVal = v;
      best = k;
    }
  }
  return { key: best, value: bestVal };
}

export function topEmotions(values: EmotionValues, n = 4): { key: EmotionKey; value: number }[] {
  return EMOTIONS.map((k) => ({ key: k, value: values[k] ?? 0 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, n);
}

/** 응답 톤 결정: 현재 감정이 임계치를 넘으면 기본 성격 톤보다 감정이 우선한다. */
export type ReplyMood = 'happy' | 'angry' | 'hurt' | 'sad' | 'shy' | 'afraid' | 'calm';

export function moodFromEmotions(values: EmotionValues): ReplyMood {
  if ((values.anger ?? 0) >= 48) return 'angry';
  if ((values.hurt ?? 0) >= 45 && (values.affection ?? 0) < 60) return 'hurt';
  if ((values.fear ?? 0) >= 45 || (values.anxiety ?? 0) >= 55) return 'afraid';
  if ((values.sadness ?? 0) >= 45) return 'sad';
  if ((values.affection ?? 0) >= 55 || (values.excitement ?? 0) >= 55) return 'happy';
  if ((values.affection ?? 0) >= 35) return 'shy';
  return 'calm';
}

export function moodLabel(mood: ReplyMood): string {
  return {
    happy: '들뜬',
    angry: '날카로운',
    hurt: '서운한',
    sad: '가라앉은',
    shy: '수줍은',
    afraid: '불안한',
    calm: '차분한',
  }[mood];
}

export function emotionStateToValues(row: Record<string, unknown>): EmotionValues {
  const out = zeroEmotions();
  for (const k of EMOTIONS) out[k] = Number(row[k] ?? 0);
  return out;
}

export function formatEmotionSummary(row: EmotionStateRow): string {
  return topEmotions(row.values, 3)
    .filter((e) => e.value > 0)
    .map((e) => `${EMOTION_META[e.key].label} ${e.value}`)
    .join(' · ');
}
