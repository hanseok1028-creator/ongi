import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Character, Conversation, ConversationListResponse, GroupConversation, World } from '@ai-roleplay/shared';
import { CHAT_MODE_META } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { OfflineBanner } from '../components/OfflineBanner';
import { IconChat, IconCheck, IconChevron, IconClose, IconEdit, IconLock, IconMask, IconPin, IconTrash } from '../components/icons';
import { cx, relativeTime, truncate } from '../utils';

interface Props {
  onOpenChat: (conversationId: string) => void;
  onGoExplore: () => void;
  worlds?: World[];
  onOpenGroup?: (groupId: string) => void;
}

type ConvTab = 'all' | 'pinned' | 'archived';

export function ConversationsView({ onOpenChat, onGoExplore, worlds = [], onOpenGroup }: Props) {
  const [data, setData] = useState<ConversationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ConvTab>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /* 8단계: 단체 대화 목록 + 만들기 모달 */
  const [groups, setGroups] = useState<GroupConversation[]>([]);
  const [groupModal, setGroupModal] = useState(false);
  const [groupWorld, setGroupWorld] = useState('academy');
  const [worldChars, setWorldChars] = useState<Character[]>([]);
  const [groupCharsLoading, setGroupCharsLoading] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [convRes, groupRes] = await Promise.all([api.conversations(), api.groups().catch(() => ({ groups: [] }))]);
      setData(convRes);
      setGroups(groupRes.groups);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* 단체 대화 모달: 선택한 세계관의 캐릭터 목록 로드 */
  useEffect(() => {
    if (!groupModal) return;
    let cancelled = false;
    setGroupCharsLoading(true);
    api
      .characters({ world: groupWorld })
      .then((res) => {
        if (!cancelled) setWorldChars(res.characters);
      })
      .catch(() => {
        if (!cancelled) setWorldChars([]);
      })
      .finally(() => {
        if (!cancelled) setGroupCharsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupModal, groupWorld]);

  const openGroupModal = () => {
    setPicked([]);
    setGroupTitle('');
    setGroupWorld(worlds.find((w) => w.slug === 'academy')?.slug ?? worlds[0]?.slug ?? 'academy');
    setGroupModal(true);
  };

  const togglePick = (id: string) => {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) {
        flash('단체 대화는 최대 3명까지 선택할 수 있어요.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const createGroupRoom = async () => {
    if (picked.length < 2) {
      flash('같은 세계관의 캐릭터를 2~3명 선택해 주세요.');
      return;
    }
    setGroupBusy(true);
    try {
      const group = await api.createGroup({ characterIds: picked, title: groupTitle.trim() || undefined });
      setGroupModal(false);
      await load(true);
      flash(`👥 ${group.title} 단체방을 만들었어요`);
      onOpenGroup?.(group.id);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setGroupBusy(false);
    }
  };;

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

      <OfflineBanner />

      <div className="conv-top-actions">
        <button className="btn btn-secondary btn-sm" onClick={openGroupModal} data-testid="open-group-create">
          👥 같은 세계관 단체 대화 만들기
        </button>
      </div>

      {groups.length > 0 && (
        <div className="group-room-list" data-testid="group-room-list">
          <div className="section-head" style={{ margin: '10px 0 8px' }}>
            <h2 className="section-title" style={{ fontSize: 14 }}>
              👥 단체 대화 <span className="count">{groups.length}</span>
            </h2>
            <span className="section-link">멤버별 독립 기억 · 비밀 차단</span>
          </div>
          {groups.map((g) => (
            <button
              key={g.id}
              className="conv-card group-card"
              onClick={() => onOpenGroup?.(g.id)}
              data-testid={`group-card-${g.id}`}
            >
              <div className="group-card-avatars">
                {g.members.slice(0, 3).map((m) => (
                  <Avatar key={m.characterId} name={m.name} imageUrl={m.imageUrl} color={m.color} size={34} />
                ))}
              </div>
              <div className="conv-body">
                <div className="conv-top">
                  <span className="conv-name">
                    {g.title} <span className="badge badge-accent">👥 {g.members.length}명</span>
                  </span>
                  {g.world && (
                    <span className="conv-world">
                      {g.world.emoji} {g.world.name}
                    </span>
                  )}
                  <span className="conv-time">{relativeTime(g.lastMessageAt)}</span>
                </div>
                <div className="conv-preview">
                  {g.lastSpeakerName ? `${g.lastSpeakerName}: ` : ''}
                  {truncate(g.lastMessagePreview ?? '', 52)}
                </div>
                <div className="conv-badges">
                  {g.members.map((m) => (
                    <span className="badge badge-soft" key={m.characterId}>
                      {m.name}
                    </span>
                  ))}
                  {typeof g.messageCount === 'number' && <span className="badge badge-soft">메시지 {g.messageCount}</span>}
                </div>
              </div>
              <IconChevron size={16} style={{ color: 'var(--faint)', flexShrink: 0 }} />
            </button>
          ))}
        </div>
      )}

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

      {groupModal && (
        <div className="sheet-backdrop" onClick={() => setGroupModal(false)} data-testid="group-create-modal">
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="sheet-head">
              <div>
                <div className="sheet-title">👥 같은 세계관 단체 대화 만들기</div>
                <p className="sheet-sub">
                  같은 세계관의 캐릭터 2~3명을 고르세요. 각자 자신의 기억·감정·다른 멤버와의 관계만 참조하고, 비밀은 서로 새지 않습니다.
                </p>
              </div>
              <button className="btn-icon" onClick={() => setGroupModal(false)} aria-label="닫기" data-testid="group-create-close">
                <IconClose size={17} />
              </button>
            </div>
            <div className="group-create-form">
              <label className="rel-edit-field">
                <span>세계관</span>
                <select
                  className="input"
                  value={groupWorld}
                  onChange={(e) => {
                    setGroupWorld(e.target.value);
                    setPicked([]);
                  }}
                  data-testid="group-world-select"
                >
                  {worlds.map((w) => (
                    <option key={w.slug} value={w.slug}>
                      {w.emoji} {w.name}
                    </option>
                  ))}
                </select>
              </label>
              {groupCharsLoading ? (
                <div className="field-hint">캐릭터 불러오는 중…</div>
              ) : worldChars.length < 2 ? (
                <div className="empty-inline" data-testid="group-not-enough">
                  이 세계관에는 캐릭터가 {worldChars.length}명뿐이에요. 단체 대화는 같은 세계관 캐릭터가 2명 이상 필요합니다.
                </div>
              ) : (
                <div className="group-pick-grid" data-testid="group-pick-grid">
                  {worldChars.map((c) => {
                    const on = picked.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        className={cx('group-pick-card', on && 'active')}
                        onClick={() => togglePick(c.id)}
                        data-testid={`group-pick-${c.id}`}
                      >
                        <Avatar name={c.name} imageUrl={c.imageUrl} color={c.color} size={38} />
                        <span className="gp-name">{c.name}</span>
                        <span className="gp-tag">{truncate(c.tagline, 26)}</span>
                        <span className="gp-check">{on ? '✓ 선택됨' : '선택'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <label className="rel-edit-field">
                <span>방 제목 (비워두면 자동 생성)</span>
                <input
                  className="input"
                  value={groupTitle}
                  maxLength={80}
                  placeholder="예: 방과 후 옥상 모임"
                  onChange={(e) => setGroupTitle(e.target.value)}
                  data-testid="group-title-input"
                />
              </label>
              <div className="group-pick-count" data-testid="group-pick-count">
                선택된 멤버 {picked.length}/3
              </div>
              <div className="modal-actions">
                <button
                  className="btn btn-primary"
                  onClick={() => void createGroupRoom()}
                  disabled={groupBusy || picked.length < 2 || picked.length > 3}
                  data-testid="group-create-submit"
                >
                  {groupBusy ? '만드는 중…' : '단체 대화 시작'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
