import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIMeta,
  ConversationDetailResponse,
  EmotionStateRow,
  Memory,
  MemoryHitBrief,
  Message,
  MessageChoice,
} from '@ai-roleplay/shared';
import { EMOTION_LABEL, MEMORY_TYPE_META, MEMORY_SEARCH_WEIGHTS } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { IconBack, IconClose, IconMask, IconMemory, IconSend, IconSpeaker } from '../components/icons';
import {
  cx,
  formatDateTime,
  formatWorldTime,
  memoryMeta,
  relativeTime,
  speakText,
  splitAction,
  topEmotionsOf,
} from '../utils';

interface Props {
  conversationId: string;
  aiMeta: AIMeta | null;
  onBack: () => void;
  onOpenMemory: (characterId: string) => void;
}

interface DrawerState {
  title: string;
  subtitle: string;
  items: { id: string; type: Memory['type']; content: string; importance: number; pinned: boolean; scope: string; score?: number }[];
}

export function ChatView({ conversationId, aiMeta, onBack, onOpenMemory }: Props) {
  const [detail, setDetail] = useState<ConversationDetailResponse | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [emotions, setEmotions] = useState<EmotionStateRow | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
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
        const res = await api.conversationDetail(conversationId);
        if (cancelled) return;
        setDetail(res);
        setMessages(res.messages);
        setEmotions(res.emotions);
        window.setTimeout(() => scrollToBottom(false), 30);
        try {
          await api.markRead(conversationId);
        } catch {
          /* 읽음 처리는 실패해도 대화 흐름에 영향 없음 */
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, scrollToBottom]);

  const send = useCallback(
    async (overrideText?: string) => {
      const raw = (overrideText ?? input).trim();
      if (!raw || sending) return;
      const { actionText, content } = splitAction(raw);
      if (!content && !actionText) return;
      const tempId = `temp-${Date.now()}`;
      const optimistic: Message = {
        id: tempId,
        conversationId,
        role: 'user',
        content,
        actionText,
        choices: [],
        emotionDelta: {},
        memoriesUsed: [],
        memoriesExtracted: [],
        voiceMeta: null,
        proactive: false,
        engine: 'local',
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimistic]);
      setInput('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      setSending(true);
      setError(null);
      scrollToBottom(true);
      try {
        const res = await api.sendMessage(conversationId, { content, actionText });
        setMessages((prev) => [...prev.filter((m) => m.id !== tempId), res.userMessage, res.reply]);
        setEmotions(res.emotions);
        if (res.extractedMemories.length > 0) {
          const labels = res.extractedMemories.map((m) => MEMORY_TYPE_META[m.type].label);
          flash(`🧠 새 기억 ${res.extractedMemories.length}개 자동 저장 · ${[...new Set(labels)].join(', ')}`);
        }
        if (res.conflicts.length > 0) {
          flash(`⚠ 기존 기억 ${res.conflicts.length}개와 내용이 달라 충돌 표시를 남겼어요`);
        }
      } catch (e) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setInput(raw);
        setError((e as Error).message);
      } finally {
        setSending(false);
        scrollToBottom(true);
      }
    },
    [conversationId, input, sending, flash, scrollToBottom],
  );

  const character = detail?.character;
  const world = detail?.world;

  const lastMessage = messages[messages.length - 1];
  const choices: MessageChoice[] = useMemo(() => {
    if (sending || !lastMessage || lastMessage.role !== 'character') return [];
    return lastMessage.choices ?? [];
  }, [lastMessage, sending]);

  const playVoice = (m: Message) => {
    const text = m.voiceMeta?.speakText || m.content;
    const ok = speakText(text, {
      rate: m.voiceMeta?.speed ?? (typeof character?.voiceSettings?.rate === 'number' ? character.voiceSettings.rate : 1),
      pitch: m.voiceMeta?.pitch ?? 1,
      voiceName: character?.voiceSettings?.voiceName || undefined,
    });
    flash(ok ? '🔊 기기 음성으로 읽었어요 (브라우저 음성 합성)' : '이 기기에서는 음성 합성을 지원하지 않아요');
  };

  const openUsedDrawer = (m: Message) => {
    setDrawer({
      title: '이번 응답에 사용된 기억',
      subtitle: '7종 기억 검색 파이프라인이 이번 턴에 불러온 상위 기억이에요.',
      items: m.memoriesUsed.map((b: MemoryHitBrief) => ({
        id: b.id,
        type: b.type,
        content: b.content,
        importance: b.importance,
        pinned: b.pinned,
        scope: b.accessScope,
        score: b.score,
      })),
    });
  };

  const openExtractedDrawer = (m: Message) => {
    setDrawer({
      title: '대화에서 자동 추출된 기억',
      subtitle: '사용자 메시지에서 규칙 기반 추출기가 새로 뽑아 저장한 기억이에요.',
      items: m.memoriesExtracted.map((b: MemoryHitBrief) => ({
        id: b.id,
        type: b.type,
        content: b.content,
        importance: b.importance,
        pinned: b.pinned,
        scope: b.accessScope,
      })),
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const autoGrow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(118, el.scrollHeight)}px`;
  };

  const insertActionTemplate = () => {
    if (input.trim() === '') {
      setInput('*행동 묘사* ');
      textareaRef.current?.focus();
      // '행동 묘사' 부분을 선택해 바로 덮어쓸 수 있게 한다
      window.setTimeout(() => {
        const el = textareaRef.current;
        if (el) el.setSelectionRange(1, 5);
      }, 0);
    } else if (!input.trim().startsWith('*')) {
      flash('행동 묘사는 *별표*로 감싸 적어 주세요. 예: *웃으며* 안녕!');
      textareaRef.current?.focus();
    } else {
      textareaRef.current?.focus();
    }
  };

  if (loading) {
    return (
      <div className="chat-screen">
        <div className="loading-block" style={{ flex: 1 }}>
          <div className="spinner" />
          대화를 불러오는 중…
        </div>
      </div>
    );
  }
  if (error && !detail) {
    return (
      <div className="chat-screen">
        <div className="chat-header">
          <button className="back-btn" onClick={onBack} aria-label="뒤로">
            <IconBack size={20} />
          </button>
          <div className="chat-name">대화</div>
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
  if (!detail || !character || !world) return null;

  const clock = formatWorldTime(detail.clock.currentTime);
  const topEmo = topEmotionsOf(emotions, 2);

  return (
    <div className="chat-screen" data-testid="chat-view">
      <div className="chat-inner">
        <header className="chat-header">
          <button className="back-btn" onClick={onBack} aria-label="뒤로" data-testid="chat-back">
            <IconBack size={20} />
          </button>
          <Avatar name={character.name} imageUrl={character.imageUrl} color={character.color} size={42} />
          <div className="chat-title">
            <div className="chat-name">
              {character.name}
              <span className="conv-world">
                {world.emoji} {world.name}
              </span>
            </div>
            <div className="chat-sub">
              <span className={cx('engine-mini', aiMeta?.externalConnected && 'external')}>
                <span className="dot" />
                {aiMeta ? (aiMeta.externalConnected ? aiMeta.engineLabel : '로컬 메모리 엔진') : '엔진 확인 중'}
              </span>
              <span>·</span>
              <span>
                {clock.date} {clock.time}
              </span>
              {topEmo[0] && (
                <>
                  <span>·</span>
                  <span style={{ color: topEmo[0].color }}>
                    {topEmo[0].emoji} {EMOTION_LABEL[topEmo[0].key]} {topEmo[0].value}
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            className="btn-icon"
            onClick={() => onOpenMemory(character.id)}
            aria-label="기억 관리"
            data-testid="chat-memory-btn"
            title="기억 관리"
          >
            <IconMemory size={18} />
          </button>
        </header>

        <div className="chat-scroll" ref={scrollRef} data-testid="chat-scroll">
          <div className="chat-day">
            {world.name} · {formatDateTime(messages[0]?.createdAt ?? detail.clock.currentTime, { year: undefined, month: 'long', day: 'numeric' })}
          </div>

          {messages.map((m) => {
            if (m.role === 'user') {
              return (
                <div key={m.id} className="msg-row user" data-testid="msg-user">
                  <div className="msg-col">
                    <div className="bubble">
                      {m.actionText && <span className="action-text">{m.actionText}</span>}
                      {m.content}
                    </div>
                    <div className="msg-meta">
                      {m.memoriesExtracted.length > 0 && (
                        <button
                          className="meta-chip memory-saved"
                          onClick={() => openExtractedDrawer(m)}
                          data-testid="chip-extracted"
                        >
                          🧠 새 기억 {m.memoriesExtracted.length}개 저장됨
                        </button>
                      )}
                      <span className="msg-time">{formatDateTime(m.createdAt, { month: undefined, day: undefined, hour: '2-digit', minute: '2-digit' }).replace('.', ':')}</span>
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} className="msg-row character" data-testid={m.proactive ? 'msg-proactive' : 'msg-character'}>
                <Avatar
                  name={character.name}
                  imageUrl={character.imageUrl}
                  color={character.color}
                  size={30}
                  className="msg-avatar"
                />
                <div className="msg-col">
                  <div className="bubble">
                    {m.proactive && <span className="proactive-tag">✦ 미접속 중 먼저 연락</span>}
                    {m.actionText && <span className="action-text">{m.actionText}</span>}
                    {m.content}
                  </div>
                  <div className="msg-meta">
                    {m.memoriesUsed.length > 0 && (
                      <button
                        className="meta-chip memory-used"
                        onClick={() => openUsedDrawer(m)}
                        data-testid="chip-used"
                      >
                        <IconMemory size={12} /> 기억 {m.memoriesUsed.length}개 사용
                      </button>
                    )}
                    {m.voiceMeta && (
                      <button className="meta-chip voice" onClick={() => playVoice(m)} title={m.voiceMeta.tone}>
                        <IconSpeaker size={12} /> 음성 · {m.voiceMeta.durationSec}초
                      </button>
                    )}
                    <span className="msg-time">{relativeTime(m.createdAt)}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="msg-row character" data-testid="typing">
              <Avatar name={character.name} imageUrl={character.imageUrl} color={character.color} size={30} className="msg-avatar" />
              <div className="msg-col">
                <div className="bubble typing-bubble" aria-label="응답 작성 중">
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
          {choices.length > 0 && (
            <div className="choices-row no-scrollbar" data-testid="choices-row">
              {choices.map((c) => (
                <button
                  key={c.id}
                  className="choice-chip"
                  onClick={() => void send(c.text)}
                  disabled={sending}
                  data-testid={`choice-${c.id}`}
                >
                  <span className="emoji">{c.emoji ?? '💬'}</span>
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <div className="composer">
            <button className="action-toggle" onClick={insertActionTemplate} aria-label="행동 묘사 넣기" title="행동 묘사 (*...*)" data-testid="action-toggle">
              <IconMask size={18} />
            </button>
            <textarea
              ref={textareaRef}
              rows={1}
              placeholder={`${character.name}에게 메시지…`}
              value={input}
              data-testid="chat-input"
              onChange={(e) => {
                setInput(e.target.value);
                autoGrow(e.target);
              }}
              onKeyDown={handleKeyDown}
              disabled={sending}
            />
            <button
              className="send-btn"
              onClick={() => void send()}
              disabled={sending || !input.trim()}
              aria-label="보내기"
              data-testid="chat-send"
            >
              <IconSend size={18} />
            </button>
          </div>
          <div className="composer-hint">
            보내기 → SQLite 저장 → 장기 기억 검색·추출 → 감정 누적 → 응답 · 엔터 전송 / Shift+엔터 줄바꿈
          </div>
        </div>
      </div>

      {toast && <div className="toast">{toast}</div>}

      {drawer && (
        <div className="sheet-backdrop" onClick={() => setDrawer(null)} data-testid="memory-drawer">
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="sheet-head">
              <div>
                <div className="sheet-title">
                  <IconMemory size={19} style={{ color: '#c4b5fd' }} /> {drawer.title}
                </div>
                <p className="sheet-sub">{drawer.subtitle}</p>
              </div>
              <button className="btn-icon" onClick={() => setDrawer(null)} aria-label="닫기" data-testid="drawer-close">
                <IconClose size={17} />
              </button>
            </div>
            <div className="drawer-list">
              {drawer.items.map((it) => {
                const meta = memoryMeta(it.type);
                return (
                  <div className="drawer-item" key={it.id} data-testid="drawer-item">
                    <span className="di-emoji">{meta.emoji}</span>
                    <div className="di-body">
                      <div className="di-top">
                        <span className="di-type" style={{ color: meta.color }}>
                          {meta.label}
                        </span>
                        <span className="badge badge-soft">중요도 {it.importance}</span>
                        {it.pinned && <span className="badge badge-accent">📌 고정</span>}
                        {it.scope === 'secret' && <span className="badge badge-danger">🔒 비밀</span>}
                        {typeof it.score === 'number' && it.score > 0 && (
                          <span className="di-score">관련도 {it.score.toFixed(2)}</span>
                        )}
                      </div>
                      <div className="di-content">{it.content}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="pipeline-box">
              <strong>7종 기억 검색 가중치</strong>
              키워드 겹침 {Math.round(MEMORY_SEARCH_WEIGHTS.keyword * 100)}% · 중요도 {Math.round(MEMORY_SEARCH_WEIGHTS.importance * 100)}% · 최근성
              (14일 반감) {Math.round(MEMORY_SEARCH_WEIGHTS.recency * 100)}% · 접근 빈도 {Math.round(MEMORY_SEARCH_WEIGHTS.frequency * 100)}% · 고정{' '}
              {Math.round(MEMORY_SEARCH_WEIGHTS.pinned * 100)}%
              <br />
              비밀(secret) 기억은 키워드가 강하게 겹칠 때만 검색 결과에 올라옵니다.
            </div>
            <div className="modal-actions">
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setDrawer(null);
                  onOpenMemory(character.id);
                }}
                data-testid="drawer-open-manager"
              >
                <IconMemory size={16} /> 기억 관리에서 전체 보기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
