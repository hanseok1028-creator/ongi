import crypto from 'node:crypto';

export function uid(prefix = ''): string {
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return prefix ? `${prefix}_${id}` : id;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function hoursAgoIso(hours: number, from = Date.now()): string {
  return new Date(from - hours * 3600_000).toISOString();
}

export function daysAgoIso(days: number, from = Date.now()): string {
  return new Date(from - days * 86_400_000).toISOString();
}

export function safeJsonParse<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value !== 'string') return (value as T) ?? fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed == null ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function boolToInt(v: boolean | undefined | null): number {
  return v ? 1 : 0;
}

/** 서울 시간대 기준 시(hour 0~23) */
export function seoulHour(iso: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      hour: 'numeric',
      hour12: false,
    }).format(new Date(iso));
    return Number(parts) % 24;
  } catch {
    return new Date(iso).getHours();
  }
}

export function timeOfDaySeoul(iso: string): 'morning' | 'afternoon' | 'evening' | 'night' {
  const h = seoulHour(iso);
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 18) return 'afternoon';
  if (h >= 18 && h < 22) return 'evening';
  return 'night';
}

export function timeOfDayKo(tod: 'morning' | 'afternoon' | 'evening' | 'night'): string {
  return { morning: '아침', afternoon: '낮', evening: '저녁', night: '한밤중' }[tod];
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max).trimEnd() + '…';
}

export function scryptHash(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString('hex');
}
