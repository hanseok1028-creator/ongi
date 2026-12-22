/**
 * 5단계: 대화 중 캐릭터의 "현재 표정 · 장소 · 기분" 슬롯 계산.
 * · 표정: 지배 감정 / 기분 → 캐릭터 expressions 슬롯 매칭 (없으면 기본 표정)
 * · 장소: 세계 시계의 현재 시각에 진행 중인 character_schedules 활동 장소 (없으면 세계관 대표 장소)
 */
import { EMOTION_META, type Character, type EmotionStateRow, type StageState, type World, type WorldClock } from '@ai-roleplay/shared';
import { db } from '../db.js';
import { dominantEmotion, moodFromEmotions, moodLabel, type EmotionValues, type ReplyMood } from '../ai/emotion.js';
import { seoulHour } from '../util.js';

const MOOD_EXPRESSION: Record<ReplyMood, { names: string[]; label: string; emoji: string }> = {
  happy: { names: ['smile', 'happy', 'joy', 'blush'], label: '살짝 웃는 표정', emoji: '😊' },
  angry: { names: ['angry', 'serious'], label: '화난 표정', emoji: '😠' },
  hurt: { names: ['sad', 'hurt'], label: '서운한 표정', emoji: '🥲' },
  sad: { names: ['sad'], label: '슬픈 표정', emoji: '😢' },
  shy: { names: ['blush'], label: '얼굴이 빨개진 표정', emoji: '😳' },
  afraid: { names: ['surprised', 'serious'], label: '놀란 표정', emoji: '😨' },
  calm: { names: ['default'], label: '무심한 표정', emoji: '😐' },
};

function parseHm(t: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function currentScheduleLocation(characterId: string, worldClockIso: string): string | null {
  const rows = db
    .prepare('SELECT time_start, time_end, location, activity FROM character_schedules WHERE character_id = ? ORDER BY time_start')
    .all(characterId) as { time_start: string; time_end: string; location: string; activity: string }[];
  if (!rows || rows.length === 0) return null;
  const hour = seoulHour(worldClockIso);
  const minutes = hour * 60;
  for (const r of rows) {
    const start = parseHm(r.time_start);
    const end = parseHm(r.time_end);
    if (start < 0 || end < 0) continue;
    if (minutes >= start && minutes < end) {
      const loc = (r.location ?? '').trim();
      if (loc) return loc;
    }
  }
  return null;
}

export function computeStage(
  character: Character,
  world: World,
  clock: WorldClock,
  emotions: EmotionValues | EmotionStateRow,
): StageState {
  const values: EmotionValues = 'values' in emotions ? emotions.values : emotions;
  const mood = moodFromEmotions(values);
  const dom = dominantEmotion(values);
  const pref = MOOD_EXPRESSION[mood];

  const names = pref.names.map((n) => n.toLowerCase());
  const matched = (character.expressions ?? []).find((e) => names.includes(e.name.toLowerCase()));
  const hasDefault = (character.expressions ?? []).find((e) => e.name.toLowerCase() === 'default');

  let expressionName = matched?.name ?? pref.names[0];
  let expressionLabel = matched?.label ?? pref.label;
  let expressionEmoji = pref.emoji;
  if (!matched && mood === 'calm' && hasDefault) {
    expressionName = hasDefault.name;
    expressionLabel = hasDefault.label;
  }
  if (!matched && !hasDefault && mood === 'calm' && character.expressions?.length) {
    expressionName = character.expressions[0].name;
    expressionLabel = character.expressions[0].label;
  }
  if (!character.expressions?.length) {
    /* 캐릭터에 정의된 표정 슬롯이 없으면 지배 감정으로 표정을 만든다 */
    expressionLabel = `${EMOTION_META[dom.key].label} 기색`;
    expressionEmoji = EMOTION_META[dom.key].emoji;
  }

  const location =
    currentScheduleLocation(character.id, clock.currentTime) ||
    character.worldSetting.split('—')[0].trim() ||
    world.name;

  return {
    expressionName,
    expressionLabel,
    expressionEmoji,
    location,
    mood,
    moodLabel: moodLabel(mood),
  };
}
