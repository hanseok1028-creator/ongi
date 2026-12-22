import type { EmotionKey, EmotionStateRow, MemoryType, WorldClock } from '@ai-roleplay/shared';
import { EMOTION_META, EMOTIONS, MEMORY_TYPE_META } from '@ai-roleplay/shared';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/** '2026-12-22T10:30:00.000Z' → 서울 기준 표시 */
export function formatDateTime(iso: string, opts: Intl.DateTimeFormatOptions = {}): string {
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...opts,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatWorldTime(iso: string): { date: string; time: string; weekday: string } {
  try {
    const d = new Date(iso);
    const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' }).format(d);
    const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    const weekday = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short' }).format(d);
    return { date, time, weekday };
  } catch {
    return { date: iso, time: '', weekday: '' };
  }
}

export function formatDateShort(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function relativeTime(iso: string, nowMs = Date.now()): string {
  const diff = nowMs - Date.parse(iso);
  if (Number.isNaN(diff)) return '';
  const min = Math.floor(diff / 60_000);
  if (min < 1) return '방금 전';
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}일 전`;
  return formatDateShort(iso);
}

/** '*행동 묘사* 대사' 형태를 분리한다 */
export function splitAction(text: string): { actionText: string; content: string } {
  const trimmed = text.trim();
  const m = trimmed.match(/^\*([^*]+)\*\s*([\s\S]*)$/);
  if (m) return { actionText: m[1].trim(), content: m[2].trim() };
  return { actionText: '', content: trimmed };
}

export function parseActionOnly(actionText: string): string {
  return actionText.replace(/^\*|\*$/g, '').trim();
}

export interface EmotionBar {
  key: EmotionKey;
  label: string;
  emoji: string;
  color: string;
  value: number;
}

export function emotionBars(row: EmotionStateRow | null | undefined): EmotionBar[] {
  if (!row) return EMOTIONS.map((k) => ({ ...EMOTION_META[k], value: 0 }));
  return EMOTIONS.map((k) => ({
    key: k,
    label: EMOTION_META[k].label,
    emoji: EMOTION_META[k].emoji,
    color: EMOTION_META[k].color,
    value: row.values[k] ?? 0,
  }));
}

export function topEmotionsOf(row: EmotionStateRow | null | undefined, n = 3): EmotionBar[] {
  return emotionBars(row)
    .slice()
    .sort((a, b) => b.value - a.value)
    .slice(0, n);
}

export function memoryMeta(type: MemoryType) {
  return MEMORY_TYPE_META[type] ?? MEMORY_TYPE_META.short_term;
}

export function worldClockModeLabel(clock: WorldClock): string {
  if (clock.mode === 'paused') return '정지됨';
  if (clock.mode === 'fast') return `가속 ×${clock.timeScale}`;
  return `실시간 ×${clock.timeScale}`;
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max).trimEnd() + '…';
}

/** 브라우저(기기) 음성 합성으로 대사 읽기 — 외부 TTS API 없이 동작 */
export function speakText(
  text: string,
  opts: { rate?: number; pitch?: number; voiceName?: string } = {},
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return false;
  try {
    const clean = text.replace(/\*[^*]+\*/g, '').trim();
    if (!clean) return false;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'ko-KR';
    utter.rate = Math.max(0.5, Math.min(2, opts.rate ?? 1));
    utter.pitch = Math.max(0.5, Math.min(2, opts.pitch ?? 1));
    const voices = window.speechSynthesis.getVoices();
    let picked = opts.voiceName ? voices.find((v) => v.name === opts.voiceName) : undefined;
    if (!picked) picked = voices.find((v) => v.lang.toLowerCase().startsWith('ko'));
    if (picked) utter.voice = picked;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}
