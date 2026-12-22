/**
 * 5단계: 대화 중 캐릭터의 "현재 표정 · 장소 · 기분" 슬롯 계산.
 * · 표정: 지배 감정 / 기분 → 캐릭터 expressions 슬롯 매칭 (없으면 기본 표정)
 * · 장소: 세계 시계의 현재 시각에 진행 중인 character_schedules 활동 장소 (없으면 세계관 대표 장소)
 */
import { EMOTION_META, type Character, type EmotionStateRow, type StageState, type World, type WorldClock } from '@ai-roleplay/shared';
import { db } from '../db.js';
import { dominantEmotion, moodFromEmotions, moodLabel, type EmotionValues, type ReplyMood } from '../ai/emotion.js';
import { seoulHour, timeOfDayKo, timeOfDaySeoul } from '../util.js';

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

export interface ScheduleSlot {
  timeStart: string;
  timeEnd: string;
  activity: string;
  location: string;
}

/** 8단계: 현재 세계 시각에 진행 중인 일정(활동·장소). 자정을 넘기는 일정(23:30–02:00)도 처리한다. */
export function currentScheduleFor(characterId: string, worldClockIso: string): ScheduleSlot | null {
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
    const inRange = end >= start ? minutes >= start && minutes < end : minutes >= start || minutes < end;
    if (inRange) {
      return {
        timeStart: r.time_start,
        timeEnd: r.time_end,
        activity: (r.activity ?? '').trim(),
        location: (r.location ?? '').trim(),
      };
    }
  }
  return null;
}

/** 다음에 시작할 일정 (현재 시간 이후 가장 가까운 슬롯) */
export function nextScheduleFor(characterId: string, worldClockIso: string): ScheduleSlot | null {
  const rows = db
    .prepare('SELECT time_start, time_end, location, activity FROM character_schedules WHERE character_id = ? ORDER BY time_start')
    .all(characterId) as { time_start: string; time_end: string; location: string; activity: string }[];
  const hour = seoulHour(worldClockIso);
  const minutes = hour * 60;
  let best: { slot: ScheduleSlot; diff: number } | null = null;
  for (const r of rows) {
    const start = parseHm(r.time_start);
    if (start < 0) continue;
    let diff = start - minutes;
    if (diff <= 0) diff += 1440;
    if (!best || diff < best.diff) {
      best = {
        diff,
        slot: {
          timeStart: r.time_start,
          timeEnd: r.time_end,
          activity: (r.activity ?? '').trim(),
          location: (r.location ?? '').trim(),
        },
      };
    }
  }
  return best?.slot ?? null;
}

export function currentScheduleLocation(characterId: string, worldClockIso: string): string | null {
  const slot = currentScheduleFor(characterId, worldClockIso);
  return slot?.location ? slot.location : null;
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

  const schedule = currentScheduleFor(character.id, clock.currentTime);
  const nextSchedule = nextScheduleFor(character.id, clock.currentTime);
  const location = schedule?.location || character.worldSetting.split('—')[0].trim() || world.name;
  const tod = timeOfDaySeoul(clock.currentTime);
  const timeMood = {
    morning: '상쾌한 아침 기운',
    afternoon: '활기찬 낮 기운',
    evening: '나른한 저녁 기운',
    night: '고요한 밤 기운',
  }[tod];

  const domMeta = EMOTION_META[dom.key] ?? EMOTION_META.joy;
  /* 9단계: 지배 감정에 따른 표정 라벨 보정 — 캐릭터 표정 슬롯이 감정과 어긋나면 지배 감정 라벨을 함께 노출한다 */
  const emotionLabel = `${domMeta.emoji} ${domMeta.label}`;

  return {
    expressionName,
    expressionLabel,
    expressionEmoji,
    location,
    mood,
    moodLabel: `${moodLabel(mood)} · ${timeMood}`,
    dominantEmotion: dom.key,
    dominantEmotionLabel: domMeta.label,
    dominantEmotionEmoji: domMeta.emoji,
    dominantEmotionColor: domMeta.color,
    dominantEmotionValue: dom.value,
    emotionLabel,
    timeOfDay: tod,
    timeOfDayLabel: timeOfDayKo(tod),
    timeMoodLabel: timeMood,
    activity: schedule?.activity || '자유 시간',
    scheduleLocation: schedule?.location || null,
    nextSchedule,
  };
}
