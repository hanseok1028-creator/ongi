import { useEffect, useState } from 'react';
import type { OfflineSummaryResponse } from '@ai-roleplay/shared';
import { api } from '../api';
import { relativeTime } from '../utils';

const EVENT_LABEL: Record<string, { emoji: string; label: string }> = {
  autonomous_event: { emoji: '✨', label: '자율 사건' },
  offline_event: { emoji: '🌙', label: '오프라인 사건' },
  proactive_message: { emoji: '💌', label: '선제 연락' },
  secret_reveal: { emoji: '🔓', label: '비밀 공개' },
};

interface Props {
  /** 값이 바뀌면 요약을 다시 불러온다 */
  refreshKey?: number;
  onOpenWorld?: (slugOrId: string) => void;
}

/**
 * 8단계: 홈·대화 목록 상단의 "부재 중 일어난 일 N건" 요약 배너.
 * 서버의 /offline-summary 가 마지막 접속 이후 세계 시간 경과를 확인해 자율 사건을 생성·반환한다.
 */
export function OfflineBanner({ refreshKey = 0, onOpenWorld }: Props) {
  const [summary, setSummary] = useState<OfflineSummaryResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await api.offlineSummary();
      setSummary(res);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, [refreshKey]);

  const ackAll = async () => {
    setBusy(true);
    try {
      const res = await api.ackAllOffline();
      setSummary(res);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!summary || summary.unacknowledged <= 0) return null;

  return (
    <div className="offline-banner" data-testid="offline-summary-banner">
      <button className="offline-banner-main" onClick={() => setOpen((v) => !v)} data-testid="offline-banner-toggle">
        <span className="ob-icon">🌙</span>
        <span className="ob-body">
          <strong>{summary.title}</strong>
          <span className="ob-sub">
            {summary.byWorld.map((w) => `${w.emoji} ${w.worldName} ${w.count}건`).join(' · ')}
          </span>
        </span>
        <span className="ob-chevron">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="offline-event-list" data-testid="offline-summary-list">
          {summary.events
            .filter((e) => !e.acknowledged)
            .slice(0, 12)
            .map((ev) => {
              const meta = EVENT_LABEL[ev.type] ?? { emoji: '✨', label: '사건' };
              return (
                <div className="offline-event-item" key={ev.id} data-testid={`offline-event-${ev.id}`}>
                  <span className="oe-emoji">{meta.emoji}</span>
                  <div className="oe-body">
                    <div className="oe-top">
                      <span className="badge badge-accent">{meta.label}</span>
                      <span className="oe-world">
                        {ev.worldEmoji ?? '🌍'} {ev.worldName ?? ''}
                      </span>
                      {ev.characterName && <span className="oe-char">{ev.characterName}</span>}
                      <span className="oe-time">{relativeTime(ev.occurredAt)}</span>
                    </div>
                    <div className="oe-title">{ev.title}</div>
                    {ev.description && <div className="oe-desc">{ev.description}</div>}
                    {onOpenWorld && ev.worldId && (
                      <button className="oe-link" onClick={() => onOpenWorld(ev.worldId)}>
                        세계관에서 보기 →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          <div className="offline-banner-foot">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void ackAll()}
              disabled={busy}
              data-testid="offline-ack-all"
            >
              모두 확인
            </button>
            <span className="field-hint">시간이 흐르면 같은 세계관 캐릭터들이 스스로 사건을 만들고 관계·선제 연락을 남깁니다.</span>
          </div>
        </div>
      )}
      {error && <div className="field-hint" style={{ color: '#fca5a5', padding: '0 14px 10px' }}>{error}</div>}
    </div>
  );
}
