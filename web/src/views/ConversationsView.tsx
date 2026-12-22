import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Conversation, ConversationListResponse } from '@ai-roleplay/shared';
import { CHAT_MODE_META } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { IconChat, IconCheck, IconChevron, IconClose, IconEdit, IconLock, IconMask, IconPin, IconTrash } from '../components/icons';
import { cx, relativeTime, truncate } from '../utils';

interface Props {
  onOpenChat: (conversationId: string) => void;
  onGoExplore: () => void;
}

type ConvTab = 'all' | 'pinned' | 'archived';

export function ConversationsView({ onOpenChat, onGoExplore }: Props) {
  const [data, setData] = useState<ConversationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ConvTab>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      setData(await api.conversations());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const conversations = data?.conversations ?? [];
  const unreadTotal = data?.unreadTotal ?? 0;

  const counts = useMemo(
    () => ({
      all: conversations.filter((c) => !c.archived).length,
      pinned: conversations.filter((c) => c.pinned && !c.archived).length,
      archived: conversations.filter((c) => c.archived).length,
    }),
    [conversations],
  );

  const visible = useMemo(() => {
    const list = conversations.filter((c) => {
      if (tab === 'archived') return c.archived;
      if (tab === 'pinned') return c.pinned && !c.archived;
      return !c.archived;
    });
    return [...list].sort((a, b) => {
      if (tab !== 'archived' && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.lastMessageAt.localeCompare(a.lastMessageAt);
    });
  }, [conversations, tab]);

  const patchConv = async (conv: Conversation, patch: Record<string, unknown>, message: string) => {
    if (busyId) return;
    setBusyId(conv.id);
    try {
      await api.updateConversation(conv.id, patch);
      await load(true);
      flash(message);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditTitle(conv.title || conv.character?.name || '');
  };

  const saveTitle = async (conv: Conversation) => {
    const title = editTitle.trim();
    if (!title) {
      flash('대화 제목을 입력해 주세요.');
      return;
    }
    setBusyId(conv.id);
    try {
      await api.updateConversation(conv.id, { title });
      setEditingId(null);
      await load(true);
      flash('대화 제목을 바꿨어요');
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const removeConv = async (conv: Conversation) => {
    setBusyId(conv.id);
    try {
      await api.deleteConversation(conv.id);
      setPendingDelete(null);
      await load(true);
      flash('대화를 삭제했어요');
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="page page-with-nav" data-testid="conversations-view">
      <header className="home-top">
        <div>
          <h1 className="page-title">대화</h1>
          <p className="page-sub">
            {unreadTotal > 0
              ? `미접속 중 먼저 연락이 왔어요 · 읽지 않은 소식 ${unreadTotal}개`
              : '최근 대화를 이어가거나 새 세션을 시작해 보세요 · 고정·보관·제목 변경 지원'}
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

      <div className="mem-tabs no-scrollbar" data-testid="conv-tabs">
        <button
          className={cx('mem-tab', tab === 'all' && 'active')}
          onClick={() => setTab('all')}
          data-testid="conv-tab-all"
        >
          💬 전체 <span className="n">{counts.all}</span>
        </button>
        <button
          className={cx('mem-tab', tab === 'pinned' && 'active')}
          onClick={() => setTab('pinned')}
          data-testid="conv-tab-pinned"
        >
          📌 고정 <span className="n">{counts.pinned}</span>
        </button>
        <button
          className={cx('mem-tab', tab === 'archived' && 'active')}
          onClick={() => setTab('archived')}
          data-testid="conv-tab-archived"
        >
          🗄 보관함 <span className="n">{counts.archived}</span>
        </button>
      </div>

      {error && <div className="error-banner">대화를 불러오지 못했어요: {error}</div>}

      {loading ? (
        <div className="conv-list">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 82 }} />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <span className="emoji">{tab === 'archived' ? '🗄' : tab === 'pinned' ? '📌' : '💬'}</span>
          <p>
            {tab === 'archived'
              ? '보관된 대화가 없어요.'
              : tab === 'pinned'
                ? '고정한 대화가 없어요. 대화 카드의 📌 버튼으로 고정해 보세요.'
                : '아직 시작한 대화가 없어요.\n홈에서 마음에 드는 캐릭터를 골라 첫 대화를 시작해 보세요.'}
          </p>
          {tab === 'all' && (
            <button className="btn btn-primary" onClick={onGoExplore} style={{ marginTop: 6 }}>
              <IconMask size={17} /> 캐릭터 둘러보기
            </button>
          )}
        </div>
      ) : (
        <div className="conv-list" data-testid="conv-list">
          {visible.map((conv) => {
            const modeMeta = CHAT_MODE_META[conv.mode] ?? CHAT_MODE_META.free;
            const isEditing = editingId === conv.id;
            return (
              <div
                key={conv.id}
                className={cx('conv-card-wrap', conv.unreadCount > 0 && 'unread', conv.pinned && 'pinned', conv.archived && 'archived')}
                data-conv-id={conv.id}
                data-testid={`conv-wrap-${conv.id}`}
              >
                {isEditing ? (
                  <div className="conv-title-edit">
                    <input
                      className="input"
                      value={editTitle}
                      maxLength={80}
                      autoFocus
                      onChange={(e) => setEditTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveTitle(conv);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      data-testid={`conv-title-input-${conv.id}`}
                      aria-label="대화 제목"
                    />
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => void saveTitle(conv)}
                      data-testid={`conv-title-save-${conv.id}`}
                    >
                      <IconCheck size={13} /> 저장
                    </button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(null)}>
                      <IconClose size={13} /> 취소
                    </button>
                  </div>
                ) : (
                  <button
                    className="conv-card conv-main"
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
                        <span className="conv-name">
                          {conv.pinned && <IconPin size={12} filled />} {conv.title || conv.character?.name || '알 수 없음'}
                        </span>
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
                      <div className="conv-badges">
                        <span className="badge badge-soft">
                          {modeMeta.emoji} {modeMeta.label}
                        </span>
                        {typeof conv.messageCount === 'number' && (
                          <span className="badge badge-soft">메시지 {conv.messageCount}</span>
                        )}
                        {(conv.summaryCount ?? 0) > 0 && (
                          <span className="badge badge-accent">🧾 요약 {conv.summaryCount}</span>
                        )}
                        {conv.archived && <span className="badge badge-warn">🗄 보관됨</span>}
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
                )}
                <div className="conv-actions">
                  <button
                    className={cx('conv-act', conv.pinned && 'on')}
                    onClick={() => void patchConv(conv, { pinned: !conv.pinned }, conv.pinned ? '고정을 해제했어요' : '대화를 고정했어요')}
                    data-testid={`conv-pin-${conv.id}`}
                    disabled={busyId === conv.id}
                    title="고정"
                  >
                    <IconPin size={12} filled={conv.pinned} /> {conv.pinned ? '고정됨' : '고정'}
                  </button>
                  <button
                    className={cx('conv-act', conv.archived && 'on')}
                    onClick={() => void patchConv(conv, { archived: !conv.archived }, conv.archived ? '보관을 해제했어요' : '대화를 보관함으로 옮겼어요')}
                    data-testid={`conv-archive-${conv.id}`}
                    disabled={busyId === conv.id}
                    title="보관"
                  >
                    <IconLock size={12} open={!conv.archived} /> {conv.archived ? '보관 해제' : '보관'}
                  </button>
                  <button
                    className="conv-act"
                    onClick={() => startEdit(conv)}
                    data-testid={`conv-edit-${conv.id}`}
                    title="제목 변경"
                  >
                    <IconEdit size={12} /> 제목
                  </button>
                  {pendingDelete === conv.id ? (
                    <>
                      <button
                        className="conv-act danger"
                        onClick={() => void removeConv(conv)}
                        data-testid={`conv-confirm-delete-${conv.id}`}
                        disabled={busyId === conv.id}
                      >
                        <IconCheck size={12} /> 삭제 확인
                      </button>
                      <button className="conv-act" onClick={() => setPendingDelete(null)}>
                        <IconClose size={12} /> 취소
                      </button>
                    </>
                  ) : (
                    <button
                      className="conv-act danger"
                      onClick={() => setPendingDelete(conv.id)}
                      data-testid={`conv-delete-${conv.id}`}
                      title="대화 삭제"
                    >
                      <IconTrash size={12} /> 삭제
                    </button>
                  )}
                </div>
              </div>
            );
          })}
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

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
