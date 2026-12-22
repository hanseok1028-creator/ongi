import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AIMeta, GroupDetailResponse, GroupMessage, GroupSendResponse } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { IconBack, IconMemory, IconSend } from '../components/icons';
import { cx, formatDateTime, formatWorldTime, relativeTime, splitAction } from '../utils';

interface Props {
  groupId: string;
  onBack: () => void;
  aiMeta?: AIMeta | null;
  /** 14단계: 엔진 배지 탭 → Gemini 무료 AI 연결 모달 */
  onOpenGeminiSettings?: () => void;
}

interface ReplyGateInfo {
  blockedSecrets: number;
  allowedSecrets: number;
  relationLabels: string[];
}

/**
 * 8단계: 같은 세계관 단체 대화 화면.
 * 각 캐릭터가 자신의 기억·감정·다른 멤버와의 관계만 참조해 순서대로 반응하고,
 * 비밀은 다른 멤버에게 새지 않는다(Secret Gate).
 */
export function GroupChatView({ groupId, onBack, aiMeta, onOpenGeminiSettings }: Props) {
  const [detail, setDetail] = useState<GroupDetailResponse | null>(null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [replyGate, setReplyGate] = useState<Record<string, ReplyGateInfo>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2800);
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    window.requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await api.groupDetail(groupId);
        if (cancelled) return;
        setDetail(res);
        setMessages(res.messages);
        window.setTimeout(() => scrollToBottom(false), 40);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [groupId, scrollToBottom]);

  const send = useCallback(async () => {
    const raw = input.trim();
    if (!raw || sending) return;
    const { actionText, content } = splitAction(raw);
    if (!content && !actionText) return;
    setError(null);
    setInput('');
    setSending(true);
    scrollToBottom(true);
    try {
      const res: GroupSendResponse = await api.sendGroupMessage(groupId, { content, actionText });
      setMessages((prev) => [...prev, res.userMessage, ...res.replies]);
      setDetail((d) => (d ? { ...d, group: res.group, clock: res.clock } : d));
      const gates: Record<string, ReplyGateInfo> = {};
      for (const pm of res.secretGate.perMember) {
        const reply = res.replies.find((r) => r.characterId === pm.characterId);
        if (!reply) continue;
        gates[reply.id] = {
          blockedSecrets: pm.blockedSecrets,
          allowedSecrets: pm.allowedSecrets,
          relationLabels: pm.relationHints.map((h) => `${h.otherName} ${h.badge.emoji}${h.badge.label}`),
        };
      }
      setReplyGate((prev) => ({ ...prev, ...gates }));
      flash(res.aiNotice ?? `👥 ${res.replies.length}명이 반응 · 비밀 차단 ${res.secretGate.blockedSecrets}건`);
      scrollToBottom(true);
    } catch (e) {
      setInput(raw);
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }, [groupId, input, sending, flash, scrollToBottom]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const memberById = useMemo(() => {
    const map = new Map<string, GroupDetailResponse['members'][number]>();
    for (const m of detail?.members ?? []) map.set(m.characterId, m);
    return map;
  }, [detail?.members]);

  if (loading) {
    return (
      <div className="chat-screen" data-testid="group-chat-view">
        <div className="loading-block" style={{ flex: 1 }}>
          <div className="spinner" /> 단체 대화방 불러오는 중…
        </div>
      </div>
    );
  }
  if (error && !detail) {
    return (
      <div className="chat-screen" data-testid="group-chat-view">
        <div className="chat-header">
          <button className="back-btn" onClick={onBack} aria-label="뒤로">
            <IconBack size={20} />
          </button>
          <div className="chat-name">단체 대화</div>
        </div>
        <div className="page">
          <div className="error-banner">{error}</div>
          <button className="btn btn-secondary" onClick={onBack}>
            돌아가기
          </button>
        </div>
      </div>
    );
  }
  if (!detail) return null;

  const { group, world, members, relations, secretGate, clock } = detail;
  const clockView = formatWorldTime(clock.currentTime);

  return (
    <div className="chat-screen group-chat-screen" data-testid="group-chat-view">
      <div className="chat-inner">
        <header className="chat-header">
          <button className="back-btn" onClick={onBack} aria-label="뒤로" data-testid="group-chat-back">
            <IconBack size={20} />
          </button>
          <div className="group-header-avatars">
            {members.slice(0, 3).map((m) => (
              <Avatar key={m.characterId} name={m.name} imageUrl={m.imageUrl} color={m.color} size={34} className="group-header-avatar" />
            ))}
          </div>
          <div className="chat-title">
            <div className="chat-name">
              {group.title}
              <span className="conv-world">
                👥 {members.length}명 · {world.emoji} {world.name}
              </span>
            </div>
            <div className="chat-sub">
              <button
                type="button"
                className={cx('engine-mini', aiMeta?.externalConnected && 'external', aiMeta?.externalConnected && __STANDALONE__ && 'gemini')}
                data-testid="group-engine-badge"
                data-engine={aiMeta?.engine ?? 'loading'}
                onClick={() => onOpenGeminiSettings?.()}
                title={__STANDALONE__ ? '엔진 설정 — Gemini 무료 AI 연결' : '현재 AI 엔진'}
              >
                <span className="dot" />
                {aiMeta ? (aiMeta.externalConnected ? (__STANDALONE__ ? `🟢 ${aiMeta.engineLabel}` : aiMeta.engineLabel) : __STANDALONE__ ? '온기 단독 엔진' : '로컬 메모리 엔진') : '엔진 확인 중'}
              </button>
              <span>·</span>
              <span>{clockView.date} {clockView.time}</span>
              <span>·</span>
              <span>각자 자기 기억·감정·관계만 참조</span>
            </div>
          </div>
          <span className="badge badge-danger group-secret-badge" data-testid="group-secret-badge">
            🔒 비밀 차단
          </span>
        </header>

        {/* 멤버별 비밀 게이트 상태 */}
        <div className="group-secret-gate no-scrollbar" data-testid="group-secret-gate">
          <span className="gsg-title">🔒 Secret Gate</span>
          {secretGate.map((g) => (
            <span key={g.memberId} className="gsg-chip" data-testid={`group-gate-${g.memberId}`}>
              <b>{g.memberName}</b> 차단 {g.blockedSecrets} · 허용 {g.allowedSecrets}
            </span>
          ))}
        </div>

        {/* 멤버 관계 칩 */}
        {relations.length > 0 && (
          <div className="group-relations no-scrollbar" data-testid="group-relations">
            {relations.map((r) => (
              <span
                key={r.id}
                className="group-relation-chip"
                data-testid={`group-relation-chip-${r.fromCharacterId}-${r.toCharacterId}`}
                style={{ borderColor: `${r.badge?.color ?? '#a78bfa'}66`, color: r.badge?.color ?? '#c4b5fd' }}
              >
                {r.fromName} → {r.toName} {r.badge?.emoji} {r.badge?.label}
              </span>
            ))}
          </div>
        )}

        <div className="chat-scroll group-chat-scroll" ref={scrollRef} data-testid="group-chat-scroll">
          <div className="chat-day">
            {group.title} · {members.map((m) => m.name).join(', ')} ·{' '}
            {formatDateTime(messages[0]?.createdAt ?? clock.currentTime, { year: undefined, month: 'long', day: 'numeric' })}
          </div>

          {messages.map((m) => {
            if (m.role === 'system') {
              return (
                <div className="group-system-msg" key={m.id} data-testid="group-msg-system">
                  {m.content}
                </div>
              );
            }
            if (m.role === 'user') {
              return (
                <div key={m.id} className="msg-row user" data-testid="group-msg-user" data-message-id={m.id}>
                  <div className="msg-col">
                    <div className="bubble">
                      {m.actionText && <span className="action-text">{m.actionText.replace(/^\*+|\*+$/g, '')}</span>}
                      {m.content}
                    </div>
                    <div className="msg-meta">
                      <span className="msg-time">{relativeTime(m.createdAt)}</span>
                    </div>
                  </div>
                </div>
              );
            }
            const member = m.characterId ? memberById.get(m.characterId) : undefined;
            const gate = replyGate[m.id];
            return (
              <div
                key={m.id}
                className="msg-row character"
                data-testid="group-msg-character"
                data-character-id={m.characterId ?? ''}
                data-message-id={m.id}
              >
                <Avatar
                  name={m.characterName}
                  imageUrl={member?.imageUrl}
                  color={member?.color}
                  size={30}
                  className="msg-avatar"
                />
                <div className="msg-col">
                  <div className="group-speaker-line">
                    <span className="group-speaker-name" style={{ color: member?.color ?? '#c4b5fd' }}>
                      {m.characterName}
                    </span>
                    {gate && gate.relationLabels.length > 0 && (
                      <span className="group-rel-hint" data-testid={`group-rel-hint-${m.id}`}>
                        {gate.relationLabels.join(' · ')}
                      </span>
                    )}
                  </div>
                  <div className="bubble">
                    {m.actionText && <span className="action-text">{m.actionText.replace(/^\*+|\*+$/g, '')}</span>}
                    {m.thought && <span className="thought-text">{m.thought}</span>}
                    {m.content}
                  </div>
                  <div className="msg-meta">
                    {m.memoriesUsed.length > 0 && (
                      <span className="meta-chip memory-used" data-testid="group-msg-memory">
                        <IconMemory size={12} /> 내 기억 {m.memoriesUsed.length}개 참조
                      </span>
                    )}
                    {gate && (
                      <span className="meta-chip group-gate-chip" data-testid={`group-reply-gate-${m.id}`}>
                        🔒 비밀 차단 {gate.blockedSecrets}건
                      </span>
                    )}
                    <span className="msg-time">{relativeTime(m.createdAt)}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="msg-row character" data-testid="group-typing">
              <div className="msg-col">
                <div className="bubble typing-bubble" aria-label="멤버들이 반응 작성 중">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="chat-bottom">
          {error && <div className="error-banner">{error}</div>}
          <div className="composer-chips no-scrollbar">
            {members.map((m) => (
              <button
                key={m.characterId}
                className="input-chip"
                onClick={() => {
                  setInput((v) => `${v}${v && !v.endsWith(' ') ? ' ' : ''}${m.name}, `);
                  textareaRef.current?.focus();
                }}
                data-testid={`group-mention-${m.characterId}`}
              >
                @{m.name}
              </button>
            ))}
          </div>
          <div className="composer">
            <textarea
              ref={textareaRef}
              rows={1}
              placeholder={`${members.map((m) => m.name).join(', ')}에게 함께 말 걸기…`}
              value={input}
              data-testid="group-chat-input"
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.target;
                el.style.height = 'auto';
                el.style.height = `${Math.min(118, el.scrollHeight)}px`;
              }}
              onKeyDown={handleKeyDown}
              disabled={sending}
            />
            <button
              className="send-btn"
              onClick={() => void send()}
              disabled={sending || !input.trim()}
              aria-label="보내기"
              data-testid="group-chat-send"
            >
              <IconSend size={18} />
            </button>
          </div>
          <div className="composer-hint">
            👥 각 멤버는 자신의 기억·감정·다른 멤버와의 관계만 참조합니다 · 비밀(Secret Gate)은 타 멤버에게 전달·유출되지 않아요 ·
            Enter 전송
          </div>
        </div>
      </div>
      {toast && <div className="toast" data-testid="group-toast">{toast}</div>}
    </div>
  );
}
