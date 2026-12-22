import { useEffect, useState } from 'react';
import type { ConversationListResponse } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { IconChat, IconChevron, IconMask } from '../components/icons';
import { cx, relativeTime, truncate } from '../utils';

interface Props {
  onOpenChat: (conversationId: string) => void;
  onGoExplore: () => void;
}

export function ConversationsView({ onOpenChat, onGoExplore }: Props) {
  const [data, setData] = useState<ConversationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.conversations());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const conversations = data?.conversations ?? [];
  const unreadTotal = data?.unreadTotal ?? 0;

  return (
    <div className="page page-with-nav" data-testid="conversations-view">
      <header className="home-top">
        <div>
          <h1 className="page-title">대화</h1>
          <p className="page-sub">
            {unreadTotal > 0
              ? `미접속 중 먼저 연락이 왔어요 · 읽지 않은 소식 ${unreadTotal}개`
              : '최근 대화를 이어가거나 새로운 캐릭터에게 말을 걸어 보세요'}
          </p>
        </div>
        <button
          className={cx('btn-icon', unreadTotal > 0 && 'active')}
          onClick={() => void load()}
          aria-label="대화 새로고침"
          data-testid="refresh-conversations"
        >
          <IconChat size={19} />
        </button>
      </header>

      {error && <div className="error-banner">대화를 불러오지 못했어요: {error}</div>}

      {loading ? (
        <div className="conv-list">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 82 }} />
          ))}
        </div>
      ) : conversations.length === 0 ? (
        <div className="empty-state">
          <span className="emoji">💬</span>
          <p>
            아직 시작한 대화가 없어요.
            <br />
            홈에서 마음에 드는 캐릭터를 골라 첫 대화를 시작해 보세요.
          </p>
          <button className="btn btn-primary" onClick={onGoExplore} style={{ marginTop: 6 }}>
            <IconMask size={17} /> 캐릭터 둘러보기
          </button>
        </div>
      ) : (
        <div className="conv-list" data-testid="conv-list">
          {conversations.map((conv) => (
            <button
              key={conv.id}
              className={cx('conv-card', conv.unreadCount > 0 && 'unread')}
              onClick={() => onOpenChat(conv.id)}
              data-testid={`conv-${conv.characterId}`}
            >
              <Avatar
                name={conv.character?.name ?? '?'}
                imageUrl={conv.character?.imageUrl}
                color={conv.character?.color}
                size={52}
              />
              <div className="conv-body">
                <div className="conv-top">
                  <span className="conv-name">{conv.character?.name ?? '알 수 없음'}</span>
                  {conv.world && (
                    <span className="conv-world">
                      {conv.world.emoji} {conv.world.name}
                    </span>
                  )}
                  <span className="conv-time">{relativeTime(conv.lastMessageAt)}</span>
                </div>
                <div className="conv-preview">
                  {conv.lastMessageRole === 'character' ? '' : '나: '}
                  {truncate(conv.lastMessagePreview ?? '', 52)}
                </div>
                {conv.unreadCount > 0 && (
                  <div className="conv-newline">
                    <span className="dot" /> {conv.character?.name}님이 먼저 연락을 보냈어요 · 새 메시지 {conv.unreadCount}개
                  </div>
                )}
              </div>
              {conv.unreadCount > 0 ? (
                <span className="conv-unread">{conv.unreadCount}</span>
              ) : (
                <IconChevron size={16} style={{ color: 'var(--faint)', flexShrink: 0 }} />
              )}
            </button>
          ))}
        </div>
      )}

      <div className="card" style={{ marginTop: 20, padding: '15px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <span style={{ fontSize: 20 }}>🌙</span>
          <div>
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 3 }}>미접속 중에도 세계는 흐릅니다</div>
            <p style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.6 }}>
              세계 시계가 가속되는 세계관에서는 잠깐 자리를 비운 사이에도 캐릭터가 먼저 메시지를 보내거나 오프라인
              사건이 기록됩니다. 받은 소식은 대화를 열면 읽음 처리돼요.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
