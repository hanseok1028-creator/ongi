import type { EmotionKey, EmotionStateRow, MemoryType, WorldClock } from '@ai-roleplay/shared';
import { EMOTION_META, EMOTIONS, MEMORY_TYPE_META } from '@ai-roleplay/shared';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

const BASE_URL = import.meta.env.BASE_URL || '/';

/**
 * 단독(정적) 배포: 시드 이미지처럼 루트 절대경로('/characters/...')로 저장된 자산 URL 을
 * 현재 배포 경로(GitHub Pages 하위 경로 '/ongi/' · Capacitor 'https://localhost/') 기준으로 바꾼다.
 * 서버 모드에서는 저장된 값을 그대로 돌려준다.
 */
export function assetUrl<T extends string | null | undefined>(url: T): T {
  if (!url) return url;
  if (!__STANDALONE__) return url;
  if (url.startsWith('/') && !url.startsWith('//')) return `${BASE_URL}${url.slice(1)}` as T;
  return url;
}

/** 공유 링크 — 배포 경로(BASE_URL)를 보존한다 (?c=CODE) */
export function shareLinkFor(code: string): string {
  return new URL(`${BASE_URL}?c=${encodeURIComponent(code)}`, window.location.href).href;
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

/** 5단계 리치 렌더링: *행동 묘사* / "대사" / (속마음) 구간을 나눈다 */
export interface RichSegment {
  kind: 'action' | 'dialogue' | 'thought' | 'text';
  text: string;
}

export function parseRichContent(content: string): RichSegment[] {
  if (!content) return [];
  const re = /(\*[^*\n]+\*|\([^()\n]{1,140}\)|（[^（）\n]{1,140}）|"[^"\n]{1,240}"|“[^”\n]{1,240}”)/g;
  const out: RichSegment[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m.index > last) {
      const prev = content.slice(last, m.index);
      if (prev) out.push({ kind: 'text', text: prev });
    }
    const raw = m[0];
    if (raw.startsWith('*')) out.push({ kind: 'action', text: raw.slice(1, -1).trim() });
    else if (raw.startsWith('"') || raw.startsWith('“')) out.push({ kind: 'dialogue', text: raw.slice(1, -1).trim() });
    else out.push({ kind: 'thought', text: raw.slice(1, -1).trim() });
    last = m.index + raw.length;
  }
  if (last < content.length) {
    const tail = content.slice(last);
    if (tail) out.push({ kind: 'text', text: tail });
  }
  return out;
}

export interface EmotionDeltaItem {
  key: EmotionKey;
  label: string;
  emoji: string;
  color: string;
  value: number;
}

export function emotionDeltaItems(
  delta: Partial<Record<EmotionKey, number>> | null | undefined,
  limit = 3,
): EmotionDeltaItem[] {
  if (!delta) return [];
  const items: EmotionDeltaItem[] = [];
  for (const k of EMOTIONS) {
    const v = delta[k];
    if (typeof v === 'number' && v !== 0) {
      const meta = EMOTION_META[k];
      items.push({ key: k, label: meta.label, emoji: meta.emoji, color: meta.color, value: v });
    }
  }
  return items.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, limit);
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
