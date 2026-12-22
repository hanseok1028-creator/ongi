import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIMeta,
  ChatMode,
  ConversationDetailResponse,
  ConversationSummary,
  EmotionStateRow,
  FormalityMode,
  Memory,
  MemoryHitBrief,
  Message,
  RelationUpdateNotice,
  ReplyLength,
  SecretRevealNotice,
  SendMessageResponse,
  StageState,
  StoryEndingRecord,
  StoryStateView,
} from '@ai-roleplay/shared';
import {
  CHAT_MODES,
  CHAT_MODE_META,
  EMOTION_LABEL,
  EMOTION_META,
  FORMALITY_MODES,
  FORMALITY_MODE_META,
  MEMORY_HYBRID_WEIGHTS,
  MEMORY_TYPE_META,
  REPLY_LENGTHS,
  REPLY_LENGTH_META,
  STORY_ENDING_META,
} from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import {
  IconBack,
  IconClose,
  IconEdit,
  IconMask,
  IconMemory,
  IconRefresh,
  IconSend,
  IconSparkle,
  IconSpeaker,
} from '../components/icons';
import {
  cx,
  emotionDeltaItems,
  formatDateTime,
  formatWorldTime,
  memoryMeta,
  parseRichContent,
  relativeTime,
  speakText,
  splitAction,
  topEmotionsOf,
} from '../utils';

interface Props {
  conversationId: string;
  focusMessageId?: string;
  aiMeta: AIMeta | null;
  onBack: () => void;
  onOpenMemory: (characterId: string) => void;
  onSwitchConversation?: (conversationId: string) => void;
  /** 14단계: 엔진 배지 탭 → Gemini 무료 AI 연결 모달 */
  onOpenGeminiSettings?: () => void;
}

interface DrawerState {
  title: string;
  subtitle: string;
  items: { id: string; type: Memory['type']; content: string; importance: number; pinned: boolean; scope: string; score?: number }[];
}

interface StreamState {
  action: string;
  thought: string;
  content: string;
}

const TYPING_KEY = 'ongi_typing_effect';
/* 채팅 상단 툴바(모드·설정·표정·스토리 진행률) 접기 상태 — 기본은 접힘 */
const TOOLBAR_KEY = 'ongi_chat_toolbar_open';

function readToolbarOpenPref(): boolean {
  try {
    return window.localStorage.getItem(TOOLBAR_KEY) === '1';
  } catch {
    return false;
  }
}
/* 리브랜딩 이전(ZETA) 설정 호환용 키 — 읽으면 새 키로 이전하고 지운다. */
const LEGACY_TYPING_KEY = 'zeta_typing_effect';

function readTypingPref(): boolean {
  try {
    const current = window.localStorage.getItem(TYPING_KEY);
    if (current !== null) return current !== 'off';
    const legacy = window.localStorage.getItem(LEGACY_TYPING_KEY);
    if (legacy !== null) {
      window.localStorage.setItem(TYPING_KEY, legacy);
      window.localStorage.removeItem(LEGACY_TYPING_KEY);
      return legacy !== 'off';
    }
    return true;
  } catch {
    return true;
  }
}

/** *행동 묘사* / "대사" / (속마음) 리치 렌더링 */
function RichContent({ content }: { content: string }) {
  const segs = parseRichContent(content);
  return (
    <>
      {segs.map((s, i) => {
        if (s.kind === 'action') {
          return (
            <span key={i} className="rich-action">
              {s.text}
            </span>
          );
        }
        if (s.kind === 'thought') {
          return (
            <span key={i} className="rich-thought">
              ({s.text})
            </span>
          );
        }
        if (s.kind === 'dialogue') {
          return (
            <span key={i} className="rich-dialogue">
              “{s.text}”
            </span>
          );
        }
        return <span key={i}>{s.text}</span>;
      })}
    </>
  );
}

export function ChatView({ conversationId, focusMessageId, aiMeta, onBack, onOpenMemory, onSwitchConversation, onOpenGeminiSettings }: Props) {
  const [detail, setDetail] = useState<ConversationDetailResponse | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [emotions, setEmotions] = useState<EmotionStateRow | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [typingEffect, setTypingEffect] = useState<boolean>(readTypingPref);
  const [toolbarOpen, setToolbarOpen] = useState<boolean>(readToolbarOpenPref);
  const [streaming, setStreaming] = useState<StreamState | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [summarySheet, setSummarySheet] = useState<ConversationSummary | null>(null);
  const [secretReveals, setSecretReveals] = useState<SecretRevealNotice[]>([]);
  const [relationUpdates, setRelationUpdates] = useState<RelationUpdateNotice[]>([]);
  const [storyBusy, setStoryBusy] = useState(false);
  const [endingSheet, setEndingSheet] = useState<{ ending: StoryEndingRecord; unlocked: boolean } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(focusMessageId ?? null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<StreamState>({ action: '', thought: '', content: '' });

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

  const loadDetail = useCallback(
    async (markRead = true) => {
      const res = await api.conversationDetail(conversationId);
      setDetail(res);
      setMessages(res.messages);
      setEmotions(res.emotions);
      if (markRead) {
        try {
          await api.markRead(conversationId);
        } catch {
          /* 읽음 처리는 실패해도 대화 흐름에 영향 없음 */
        }
      }
      return res;
    },
    [conversationId],
  );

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
        /* 스토리 모드 대화는 챕터·분기 선택지가 필수라서, 사용자가 접기 상태를 직접 고른 적이 없으면 상단 바를 펼쳐 둔다 */
        if (res.conversation.mode === 'story') {
          try {
            if (window.localStorage.getItem(TOOLBAR_KEY) === null) setToolbarOpen(true);
          } catch {
            /* ignore */
          }
        }
        window.setTimeout(() => scrollToBottom(false), 30);
        try {
          await api.markRead(conversationId);
        } catch {
          /* ignore */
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

  /* 타임라인에서 넘어온 경우 원본 메시지로 점프 + 강조 */
  useEffect(() => {
    if (!focusMessageId || loading) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector(`[data-message-id="${focusMessageId}"]`) as HTMLElement | null;
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setHighlightId(focusMessageId);
    }, 120);
    const clear = window.setTimeout(() => setHighlightId(null), 3200);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(clear);
    };
  }, [focusMessageId, loading, messages.length]);

  const applySendResult = useCallback(
    (res: SendMessageResponse) => {
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              conversation: res.conversation,
              stage: res.stage,
              story: res.storyState !== undefined ? res.storyState : prev.story,
            }
          : prev,
      );
      /* 11단계: 안전 필터 차단 안내 */
      if (res.safety?.blocked) {
        flash(`🛡️ 안전 안내 (${res.safety.categoryLabel}) — 역할극을 잠시 멈추고 도움을 안내했어요`);
      }
      /* 7단계: 비밀 공개 / 관계 동적 갱신 알림 칩 */
      const reveals = res.secretReveals ?? [];
      setSecretReveals(reveals);
      if (reveals.length > 0) {
        flash(`🔓 비밀이 드러났어요! · ${reveals[0].title}`);
      }
      const relUpdates = res.relationUpdates ?? [];
      setRelationUpdates(relUpdates);
      if (relUpdates.length > 0) {
        const u = relUpdates[0];
        flash(
          `💞 관계 변화: ${u.fromName} → ${u.toName} (${u.badge.emoji} ${u.badge.label}) · 친밀도 ${u.deltaIntimacy >= 0 ? '+' : ''}${u.deltaIntimacy} · 신뢰 ${u.deltaTrust >= 0 ? '+' : ''}${u.deltaTrust} · 갈등 ${u.deltaConflict >= 0 ? '+' : ''}${u.deltaConflict}`,
        );
      }
      if (res.extractedMemories.length > 0) {
        const labels = res.extractedMemories.map((m) => MEMORY_TYPE_META[m.type].label);
        flash(`🧠 새 기억 ${res.extractedMemories.length}개 자동 저장 · ${[...new Set(labels)].join(', ')}`);
      }
      if (res.conflicts.length > 0) {
        flash(`⚠ 기존 기억 ${res.conflicts.length}개와 내용이 달라 충돌 표시를 남겼어요`);
      }
      if (res.summary) {
        setSummarySheet(res.summary);
        flash(`🧠 자동 대화 요약 저장 · 새 기억 ${res.summaryMemories?.length ?? 0}개`);
      }
      /* 14단계: Gemini 호출 실패(401/403/429/오프라인/시간초과) → 단독 엔진 자동 폴백 안내를 가장 마지막에 띄운다 */
      if (res.aiNotice) {
        flash(res.aiNotice);
      }
    },
    [flash],
  );

  const send = useCallback(
    async (overrideText?: string) => {
      const raw = (overrideText ?? input).trim();
      if (!raw || sending) return;
      const { actionText, content } = splitAction(raw);
      if (!content && !actionText) return;
      setError(null);

      /* 5단계: 이전 사용자 메시지 편집 → 그 지점부터 다시 전송 */
      if (editingMessageId) {
        const targetId = editingMessageId;
        setInput('');
        setSending(true);
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
        try {
          const res = await api.editMessage(conversationId, targetId, { content, actionText });
          setEditingMessageId(null);
          await loadDetail(false);
          flash(res.aiNotice ?? '메시지를 수정하고 그 지점부터 다시 이어갔어요');
        } catch (e) {
          setInput(raw);
          setError((e as Error).message);
        } finally {
          setSending(false);
          scrollToBottom(true);
        }
        return;
      }

      const tempId = `temp-${Date.now()}`;
      const optimistic: Message = {
        id: tempId,
        conversationId,
        role: 'user',
        content,
        actionText,
        thought: '',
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
      scrollToBottom(true);

      const finish = (res: SendMessageResponse) => {
        /* onAccepted 가 임시 메시지를 실제 userMessage 로 이미 바꿨으므로 두 id 모두 제거하고 한 번만 넣는다 */
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== tempId && m.id !== res.userMessage.id),
          res.userMessage,
          res.reply,
        ]);
        setEmotions(res.emotions);
        applySendResult(res);
      };

      try {
        if (typingEffect) {
          streamRef.current = { action: '', thought: '', content: '' };
          setStreaming({ action: '', thought: '', content: '' });
          await api.sendMessageStream(
            conversationId,
            { content, actionText },
            {
              onAccepted: (data) => {
                setMessages((prev) => prev.map((m) => (m.id === tempId ? data.userMessage : m)));
              },
              onChunk: (chunk) => {
                streamRef.current = {
                  ...streamRef.current,
                  [chunk.kind]: streamRef.current[chunk.kind] + chunk.text,
                };
                setStreaming({ ...streamRef.current });
                scrollToBottom(false);
              },
              onDone: (res) => {
                finish(res);
                setStreaming(null);
                setSending(false);
                scrollToBottom(true);
              },
              onError: (msg) => {
                setStreaming(null);
                setMessages((prev) => prev.filter((m) => m.id !== tempId));
                setInput(raw);
                setError(msg);
                setSending(false);
              },
            },
          );
        } else {
          const res = await api.sendMessage(conversationId, { content, actionText });
          finish(res);
          setSending(false);
          scrollToBottom(true);
        }
      } catch (e) {
        setStreaming(null);
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setInput(raw);
        setError((e as Error).message);
        setSending(false);
      }
    },
    [conversationId, input, sending, editingMessageId, typingEffect, flash, scrollToBottom, applySendResult, loadDetail],
  );

  const regenerate = useCallback(
    async (messageId: string) => {
      if (sending) return;
      setSending(true);
      setError(null);
      try {
        const res = await api.regenerateReply(conversationId, messageId);
        setMessages((prev) => [...prev.filter((m) => m.id !== messageId), res.reply]);
        setEmotions(res.emotions);
        setDetail((d) => (d ? { ...d, conversation: res.conversation, stage: res.stage } : d));
        flash(res.aiNotice ?? '🔄 응답을 다시 생성했어요');
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
        scrollToBottom(true);
      }
    },
    [conversationId, sending, flash, scrollToBottom],
  );

  const undo = useCallback(
    async (messageId: string) => {
      if (busy) return;
      setBusy(true);
      try {
        const res = await api.undoMessage(conversationId, messageId);
        setMessages(res.messages);
        setDetail((d) => (d ? { ...d, conversation: res.conversation } : d));
        flash(`↩ 메시지 ${res.deletedCount}개를 되돌렸어요`);
      } catch (e) {
        flash((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [conversationId, busy, flash],
  );

  const startEdit = useCallback((m: Message) => {
    setEditingMessageId(m.id);
    setInput(`${m.actionText ? `${m.actionText} ` : ''}${m.content}`.trim());
    setError(null);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const branch = useCallback(
    async (messageId: string) => {
      if (busy) return;
      setBusy(true);
      try {
        const res = await api.branchConversation(conversationId, messageId);
        flash(`🌿 새 대화로 분기했어요 · ${res.messageCount}개 메시지`);
        if (onSwitchConversation) onSwitchConversation(res.conversation.id);
        else await loadDetail(false);
      } catch (e) {
        flash((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [conversationId, busy, flash, onSwitchConversation, loadDetail],
  );

  const summarizeNow = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.summarizeConversation(conversationId);
      setSummarySheet(res.summary);
      setDetail((d) => (d ? { ...d, summaries: [res.summary, ...(d.summaries ?? [])] } : d));
      flash(`🧠 대화 요약 저장 · 기억 ${res.createdMemories.length}개`);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [conversationId, busy, flash]);

  const startNewSession = useCallback(async () => {
    if (!detail?.character || busy) return;
    setBusy(true);
    try {
      const conv = await api.createConversation(detail.character.id, {
        fresh: true,
        mode: detail.conversation.mode,
      });
      flash('✨ 새 대화 세션을 시작했어요');
      if (onSwitchConversation) onSwitchConversation(conv.id);
      else await loadDetail(false);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [detail, busy, flash, onSwitchConversation, loadDetail]);

  const patchSetting = useCallback(
    async (
      patch: { mode?: ChatMode; replyLength?: ReplyLength; formalityMode?: FormalityMode },
      message: string,
    ) => {
      if (!detail) return;
      const prev = detail.conversation;
      setDetail({ ...detail, conversation: { ...prev, ...patch } });
      try {
        const updated = await api.updateConversation(conversationId, patch);
        setDetail((d) => (d ? { ...d, conversation: updated } : d));
        /* 9단계: 모드 전환 시 스토리 상태(챕터·선택지)를 즉시 다시 불러온다 */
        if (patch.mode) {
          try {
            const fresh = await api.conversationDetail(conversationId);
            setDetail((d) => (d ? { ...d, story: fresh.story ?? null, stage: fresh.stage } : d));
          } catch {
            /* 스토리 상태 조회 실패는 모드 전환을 막지 않는다 */
          }
        }
        flash(message);
      } catch (e) {
        setDetail((d) => (d ? { ...d, conversation: prev } : d));
        flash((e as Error).message);
      }
    },
    [detail, conversationId, flash],
  );

  /* 9단계: 스토리 분기 선택지 클릭 → 진행도·감정·관계·기억 반영 */
  const chooseStory = useCallback(
    async (choiceId: string) => {
      if (!detail || storyBusy || sending) return;
      setStoryBusy(true);
      setError(null);
      try {
        const res = await api.chooseStory(conversationId, choiceId);
        setMessages((prev) => [...prev, res.outcomeMessage, res.characterReply]);
        setEmotions(res.emotions);
        setRelationUpdates(res.relationUpdates ?? []);
        setDetail((d) => (d ? { ...d, story: res.storyState, stage: res.stage } : d));
        const nextChapter = res.storyState.chapter ? `${res.storyState.chapter.chapter}장` : '엔딩 도달';
        flash(
          `📖 ${res.choice.emoji} ${res.choice.label} → ${nextChapter} · 진행률 ${res.storyState.chapterProgress}%` +
            (res.memory ? ' · 기억 저장' : ''),
        );
        if (res.ending) {
          setEndingSheet({ ending: res.ending, unlocked: res.endingUnlocked });
        }
        scrollToBottom(true);
      } catch (e) {
        flash((e as Error).message);
      } finally {
        setStoryBusy(false);
      }
    },
    [conversationId, detail, storyBusy, sending, flash, scrollToBottom],
  );

  const restartStory = useCallback(async () => {
    if (storyBusy) return;
    setStoryBusy(true);
    try {
      const state = await api.restartStory(conversationId);
      setDetail((d) => (d ? { ...d, story: state } : d));
      setEndingSheet(null);
      flash('📖 스토리를 1장부터 다시 시작했어요. 다른 선택으로 새로운 엔딩을 모아 보세요.');
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setStoryBusy(false);
    }
  }, [conversationId, storyBusy, flash]);

  const toggleToolbar = () => {
    setToolbarOpen((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(TOOLBAR_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const toggleTyping = () => {
    setTypingEffect((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(TYPING_KEY, next ? 'on' : 'off');
        window.localStorage.removeItem(LEGACY_TYPING_KEY);
      } catch {
        /* ignore */
      }
      flash(next ? '⌨ 타이핑 효과를 켰어요 (SSE 청크 스트리밍)' : '타이핑 효과를 껐어요 (한 번에 표시)');
      return next;
    });
  };

  const character = detail?.character;
  const world = detail?.world;
  const stage: StageState | undefined = detail?.stage;
  const story: StoryStateView | null | undefined = detail?.story;

  const lastCharacterId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'character') return messages[i].id;
    }
    return null;
  }, [messages]);

  const playVoice = (m: Message) => {
    if (!character) return;
    const text = m.voiceMeta?.speakText || m.content;
    /* 9단계: voice_settings 감정별 프로필이 계산된 voiceMeta.speed / pitch 를 기기 Web Speech 파라미터로 실제 반영 */
    const ok = speakText(text, {
      rate: m.voiceMeta?.speed ?? (typeof character.voiceSettings?.rate === 'number' ? character.voiceSettings.rate : 1),
      pitch: m.voiceMeta?.pitch ?? 1,
      voiceName: character.voiceSettings?.voiceName || undefined,
    });
    const meta = m.voiceMeta;
    flash(
      ok
        ? `🔊 기기 음성 재생 · ${meta?.emotionLabel ?? '기본'} · 속도 ${meta?.speed ?? 1}x · 피치 ${meta?.pitch ?? 1}`
        : '이 기기에서는 음성 합성을 지원하지 않아요',
    );
  };

  const openUsedDrawer = (m: Message) => {
    setDrawer({
      title: '이번 응답에 사용된 기억',
      subtitle: '6단계 하이브리드 검색(키워드 + BM25 + 로컬 임베딩)이 이번 턴에 불러온 상위 기억이에요.',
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

  const conv = detail.conversation;
  const clock = formatWorldTime(detail.clock.currentTime);
  const topEmo = topEmotionsOf(emotions, 2);
  const currentEnding: StoryEndingRecord | null =
    story && story.progress.status === 'completed' && story.progress.endingKey
      ? story.endings.find((e) => e.endingKey === story.progress.endingKey) ?? story.endings[story.endings.length - 1] ?? null
      : null;
  const endingMeta = currentEnding ? STORY_ENDING_META[currentEnding.endingKey] : null;

  return (
    <div className="chat-screen" data-testid="chat-view">
      <div className="chat-inner">
        <header className="chat-header">
          <button className="back-btn" onClick={onBack} aria-label="뒤로" data-testid="chat-back">
            <IconBack size={20} />
          </button>
          {/* 9단계: 지배 감정에 따라 아바타 테두리·배지가 동적으로 바뀐다 */}
          <span
            className={cx('emotion-avatar-ring', stage && 'active')}
            style={
              stage
                ? {
                    borderColor: stage.dominantEmotionColor,
                    boxShadow: `0 0 0 3px ${stage.dominantEmotionColor}22, 0 0 14px ${stage.dominantEmotionColor}55`,
                  }
                : undefined
            }
            data-testid="stage-emotion-ring"
            data-emotion={stage?.dominantEmotion}
          >
            <Avatar name={character.name} imageUrl={character.imageUrl} color={character.color} size={42} />
            {stage && (
              <span className="emotion-avatar-dot" style={{ background: stage.dominantEmotionColor }} data-testid="stage-emotion-dot">
                {stage.dominantEmotionEmoji}
              </span>
            )}
          </span>
          <div className="chat-title">
            <div className="chat-name">
              {character.name}
              <span className="conv-world">
                {world.emoji} {world.name}
              </span>
            </div>
            <div className="chat-sub">
              <button
                type="button"
                className={cx('engine-mini', aiMeta?.externalConnected && 'external', aiMeta?.externalConnected && __STANDALONE__ && 'gemini')}
                data-testid="chat-engine-badge"
                data-engine={aiMeta?.engine ?? 'loading'}
                onClick={() => onOpenGeminiSettings?.()}
                title={__STANDALONE__ ? '엔진 설정 — Gemini 무료 AI 연결' : '현재 AI 엔진'}
              >
                <span className="dot" />
                {aiMeta ? (aiMeta.externalConnected ? (__STANDALONE__ ? `🟢 ${aiMeta.engineLabel}` : aiMeta.engineLabel) : __STANDALONE__ ? '온기 단독 엔진' : '로컬 메모리 엔진') : '엔진 확인 중'}
              </button>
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
              {stage && (
                <span
                  className="emotion-badge"
                  data-testid="stage-dominant-emotion"
                  style={{ color: stage.dominantEmotionColor, borderColor: `${stage.dominantEmotionColor}55`, background: `${stage.dominantEmotionColor}18` }}
                  title={`현재 지배 감정 · ${stage.dominantEmotionLabel} ${stage.dominantEmotionValue}`}
                >
                  {stage.dominantEmotionEmoji} {stage.dominantEmotionLabel}
                </span>
              )}
            </div>
          </div>
          <button
            className="btn-icon"
            onClick={() => void startNewSession()}
            aria-label="새 대화 세션"
            data-testid="chat-new-session"
            title="새 대화 세션 시작"
            disabled={busy}
          >
            <IconSparkle size={18} />
          </button>
          <button
            className="btn-icon"
            onClick={() => onOpenMemory(character.id)}
            aria-label="기억 관리"
            data-testid="chat-memory-btn"
            title="기억 관리"
          >
            <IconMemory size={18} />
          </button>
          <button
            className={cx('btn-icon chat-toolbar-toggle', toolbarOpen && 'open')}
            onClick={toggleToolbar}
            aria-label={toolbarOpen ? '상단 바 접기' : '상단 바 펼치기'}
            aria-expanded={toolbarOpen}
            data-testid="chat-toolbar-toggle"
            title={toolbarOpen ? '상단 바 접기' : '상단 바 펼치기'}
          >
            <span className="toolbar-caret" aria-hidden="true">
              {toolbarOpen ? '^' : '⌄'}
            </span>
          </button>
        </header>

        {/* 상단 툴바(스토리 진행률·모드·설정·표정/장소) — ^/⌄ 버튼으로 접고 펼친다. 기본 접힘 */}
        {toolbarOpen && (
          <div className="chat-toolbar" data-testid="chat-toolbar">
        {/* 9단계: 스토리 모드 상단 — 현재 챕터·진행률 바·목표 힌트·분기 선택지·엔딩 기록 */}
        {conv.mode === 'story' && story && (
          <div className="story-panel" data-testid="story-panel">
            <div className="sp-head">
              <div className="sp-title">📖 {story.story.title}</div>
              <div className="sp-badges">
                {story.progress.status === 'completed' ? (
                  <span className="badge badge-accent" data-testid="story-status-badge">👑 엔딩 완료</span>
                ) : (
                  <span className="badge badge-accent" data-testid="story-chapter-badge">
                    {story.chapter?.chapter ?? story.progress.currentChapter}장 / {story.progress.totalChapters}장
                  </span>
                )}
                <span className="badge badge-soft" data-testid="story-ending-count">
                  엔딩 {story.endingCollection.achieved}/{story.endingCollection.total}
                </span>
              </div>
            </div>
            <div className="sp-progress-row">
              <div
                className="sp-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={story.chapterProgress}
                data-testid="story-progress"
              >
                <div className="sp-progress-fill" data-testid="story-progress-fill" style={{ width: `${story.chapterProgress}%` }} />
              </div>
              <span className="sp-progress-pct" data-testid="story-progress-pct">{story.chapterProgress}%</span>
            </div>
            <div className="sp-goal" data-testid="story-goal-hint">🎯 {story.goalHint}</div>
            {story.chapter && story.progress.status === 'active' && (
              <>
                <div className="sp-chapter-line" data-testid="story-chapter-line">
                  <b>{story.chapter.chapter}장 · {story.chapter.label}</b> — {story.chapter.description}
                </div>
                <div className="sp-choices no-scrollbar" data-testid="story-choices">
                  {story.chapter.choices.map((c) => (
                    <button
                      key={c.id}
                      className={cx('sp-choice', `tone-${c.tone}`)}
                      onClick={() => void chooseStory(c.id)}
                      disabled={storyBusy || sending}
                      data-testid={`story-choice-${c.id}`}
                      title={c.description}
                    >
                      <span className="spc-emoji">{c.emoji}</span>
                      <span className="spc-label">{c.label}</span>
                      <span className="spc-desc">{c.description}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {story.progress.status === 'completed' && currentEnding && endingMeta && (
              <div className="sp-ending" data-testid="story-ending-summary">
                <div className="sp-ending-main" style={{ color: endingMeta.color, borderColor: `${endingMeta.color}55` }}>
                  <span className="spem-emoji">{endingMeta.emoji}</span>
                  <div>
                    <b data-testid="story-ending-label">{currentEnding.endingLabel} 달성!</b>
                    <small>{endingMeta.description}</small>
                  </div>
                </div>
                <div className="sp-ending-items" data-testid="story-ending-collection">
                  {story.endingCollection.items.map((it) => (
                    <span
                      key={it.key}
                      className={cx('sp-ending-item', it.achieved && 'achieved')}
                      data-testid={`story-ending-item-${it.key}`}
                      style={it.achieved ? { borderColor: it.color, color: it.color } : undefined}
                      title={it.achieved ? it.description : it.conditionHint}
                    >
                      {it.achieved ? `${it.emoji} ${it.label}` : `🔒 ${it.label}`}
                    </span>
                  ))}
                </div>
                <div className="sp-ending-actions">
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEndingSheet({ ending: currentEnding, unlocked: false })}
                    data-testid="story-ending-card-open"
                  >
                    🏆 엔딩 카드 보기
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => void restartStory()} disabled={storyBusy} data-testid="story-restart">
                    🔄 다시 도전
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 5단계: 대화 모드 전환 + 지금 요약하기 */}
        <div className="chat-mode-bar no-scrollbar" data-testid="chat-mode-switch">
          {CHAT_MODES.map((m) => {
            const meta = CHAT_MODE_META[m];
            return (
              <button
                key={m}
                className={cx('mode-btn', conv.mode === m && 'active')}
                onClick={() => void patchSetting({ mode: m }, `${meta.emoji} ${meta.label} 모드로 전환했어요`)}
                data-testid={`mode-${m}`}
                title={meta.description}
              >
                <span className="emoji">{meta.emoji}</span>
                {meta.label}
              </button>
            );
          })}
          <button
            className="mode-btn summarize-btn"
            onClick={() => void summarizeNow()}
            disabled={busy}
            data-testid="chat-summarize"
            title="지금까지의 대화를 핵심 사건·약속·관계 변화로 요약해 기억에 저장"
          >
            <IconMemory size={13} /> 지금 요약하기
          </button>
        </div>

        {/* 5단계: 응답 길이 · 말투 유지 · 타이핑 효과 토글 */}
        <div className="chat-controls-bar no-scrollbar" data-testid="chat-controls">
          <div className="seg-group" role="group" aria-label="응답 길이">
            {REPLY_LENGTHS.map((len) => (
              <button
                key={len}
                className={cx('seg-btn', conv.replyLength === len && 'active')}
                onClick={() => void patchSetting({ replyLength: len }, `응답 길이: ${REPLY_LENGTH_META[len].label}`)}
                data-testid={`len-${len}`}
                title={REPLY_LENGTH_META[len].description}
              >
                {REPLY_LENGTH_META[len].label}
              </button>
            ))}
          </div>
          <div className="seg-group" role="group" aria-label="말투 유지">
            {FORMALITY_MODES.map((f) => (
              <button
                key={f}
                className={cx('seg-btn', conv.formalityMode === f && 'active')}
                onClick={() =>
                  void patchSetting({ formalityMode: f }, `말투: ${FORMALITY_MODE_META[f].label}`)
                }
                data-testid={`form-${f}`}
                title={FORMALITY_MODE_META[f].description}
              >
                {FORMALITY_MODE_META[f].label}
              </button>
            ))}
          </div>
          <button
            className={cx('seg-btn typing-toggle', typingEffect && 'active')}
            onClick={toggleTyping}
            data-testid="typing-effect-toggle"
            title="로컬 엔진 응답을 SSE 청크로 타이핑하듯 표시"
          >
            ⌨ 타이핑 {typingEffect ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* 5단계: 현재 표정 · 장소 · 기분 슬롯 */}
        {stage && (
          <div className="chat-stage-bar" data-testid="stage-slots">
            <span className="stage-slot" data-testid="stage-expression">
              <span className="stage-label">표정</span>
              {stage.expressionEmoji} {stage.expressionLabel}
              <span className="stage-emotion-tag" data-testid="stage-emotion-label" style={{ color: stage.dominantEmotionColor }}>
                · {stage.dominantEmotionEmoji} {stage.dominantEmotionLabel}
              </span>
            </span>
            <span className="stage-slot" data-testid="stage-location">
              <span className="stage-label">장소</span>📍 {stage.location}
            </span>
            <span className="stage-slot" data-testid="stage-activity">
              <span className="stage-label">일정</span>📅 {stage.activity} · {stage.timeOfDayLabel}
            </span>
            <span className="stage-slot mood">
              <span className="stage-label">기분</span>
              {stage.moodLabel}
            </span>
          </div>
        )}
          </div>
        )}

        <div className="chat-scroll" ref={scrollRef} data-testid="chat-scroll">
          <div className="chat-day">
            {conv.title || character.name} · {world.name} ·{' '}
            {formatDateTime(messages[0]?.createdAt ?? detail.clock.currentTime, {
              year: undefined,
              month: 'long',
              day: 'numeric',
            })}
          </div>

          {messages.map((m) => {
            const deltaItems = emotionDeltaItems(m.emotionDelta);
            if (m.role === 'user') {
              return (
                <div
                  key={m.id}
                  className={cx('msg-row user', highlightId === m.id && 'focus-highlight')}
                  data-testid="msg-user"
                  data-message-id={m.id}
                >
                  <div className="msg-col">
                    <div className="bubble">
                      {m.actionText && <span className="action-text">{m.actionText.replace(/^\*+|\*+$/g, '')}</span>}
                      {m.content}
                    </div>
                    {deltaItems.length > 0 && (
                      <div className="emotion-delta-badge user" data-testid="emotion-delta-badge">
                        {deltaItems.map((it) => (
                          <span
                            key={it.key}
                            className={cx('ed-item', it.value > 0 ? 'up' : 'down')}
                            style={{ color: it.color }}
                          >
                            {it.emoji} {it.label} {it.value > 0 ? '+' : ''}
                            {it.value}
                          </span>
                        ))}
                      </div>
                    )}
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
                      <span className="msg-time">
                        {formatDateTime(m.createdAt, { month: undefined, day: undefined, hour: '2-digit', minute: '2-digit' }).replace('.', ':')}
                      </span>
                    </div>
                    <div className="msg-actions">
                      <button
                        className="msg-act-btn"
                        onClick={() => startEdit(m)}
                        data-testid={`edit-${m.id}`}
                        title="이 메시지를 고쳐서 이 지점부터 다시 보내기"
                      >
                        <IconEdit size={11} /> 편집
                      </button>
                      <button
                        className="msg-act-btn"
                        onClick={() => void undo(m.id)}
                        data-testid={`undo-${m.id}`}
                        title="이 메시지와 이후 메시지 모두 되돌리기"
                        disabled={busy}
                      >
                        ↩ 되돌리기
                      </button>
                      <button
                        className="msg-act-btn"
                        onClick={() => void branch(m.id)}
                        data-testid={`branch-${m.id}`}
                        title="이 지점까지의 대화를 새 세션으로 분기"
                        disabled={busy}
                      >
                        🌿 분기
                      </button>
                    </div>
                  </div>
                </div>
              );
            }
            /* 11단계: 안전 필터가 차단한 턴 — 캐릭터 역할극 대신 안전 안내 카드로 표시 */
            if (m.engine === 'safety-filter') {
              return (
                <div key={m.id} className="msg-row character safety-row" data-testid="msg-safety" data-message-id={m.id}>
                  <div className="safety-bubble" role="note" aria-label="안전 안내">
                    {m.content.split('\n').map((line, i) => (
                      <div key={i} className={i === 0 ? 'safety-title' : 'safety-line'}>
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              );
            }
            const isLastChar = m.id === lastCharacterId;
            const msgEmoKey = m.voiceMeta?.emotion ?? stage?.dominantEmotion ?? null;
            const msgEmoMeta = msgEmoKey ? EMOTION_META[msgEmoKey] : null;
            return (
              <div
                key={m.id}
                className={cx('msg-row character', highlightId === m.id && 'focus-highlight')}
                data-testid={m.proactive ? 'msg-proactive' : 'msg-character'}
                data-message-id={m.id}
              >
                {/* 9단계: 메시지 시점의 지배 감정에 따른 아바타 테두리 */}
                <span
                  className={cx('msg-avatar-ring', msgEmoMeta && 'active')}
                  style={msgEmoMeta ? { borderColor: msgEmoMeta.color, boxShadow: `0 0 0 2px ${msgEmoMeta.color}22` } : undefined}
                  data-testid="msg-avatar-ring"
                  data-emotion={msgEmoMeta?.key}
                >
                  <Avatar
                    name={character.name}
                    imageUrl={character.imageUrl}
                    color={character.color}
                    size={30}
                    className="msg-avatar"
                  />
                </span>
                <div className="msg-col">
                  {msgEmoMeta && (
                    <span
                      className="msg-emotion-badge"
                      data-testid="msg-emotion-badge"
                      style={{ color: msgEmoMeta.color, borderColor: `${msgEmoMeta.color}55`, background: `${msgEmoMeta.color}18` }}
                    >
                      {msgEmoMeta.emoji} {msgEmoMeta.label}
                    </span>
                  )}
                  <div className="bubble">
                    {m.proactive && <span className="proactive-tag">✦ 미접속 중 먼저 연락</span>}
                    {m.actionText && <span className="action-text">{m.actionText.replace(/^\*+|\*+$/g, '')}</span>}
                    {m.thought && <span className="thought-text">{m.thought}</span>}
                    <RichContent content={m.content} />
                  </div>
                  {deltaItems.length > 0 && (
                    <div className="emotion-delta-badge" data-testid="emotion-delta-badge">
                      {deltaItems.map((it) => (
                        <span
                          key={it.key}
                          className={cx('ed-item', it.value > 0 ? 'up' : 'down')}
                          style={{ color: it.color }}
                        >
                          {it.emoji} {it.label} {it.value > 0 ? '+' : ''}
                          {it.value}
                        </span>
                      ))}
                    </div>
                  )}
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
                      <button
                        className="meta-chip voice"
                        onClick={() => playVoice(m)}
                        title={`${m.voiceMeta.tone} · ${m.voiceMeta.profileLabel ?? `속도 ${m.voiceMeta.speed}x · 피치 ${m.voiceMeta.pitch}`}`}
                        data-testid="msg-voice-chip"
                        data-emotion={m.voiceMeta.emotion}
                        data-speed={m.voiceMeta.speed}
                        data-pitch={m.voiceMeta.pitch}
                      >
                        <IconSpeaker size={12} /> 음성 · {m.voiceMeta.emotionLabel ?? EMOTION_LABEL[m.voiceMeta.emotion] ?? '기본'} ·{' '}
                        {m.voiceMeta.speed}x/{m.voiceMeta.pitch}p · {m.voiceMeta.durationSec}초
                      </button>
                    )}
                    <span className="msg-time">{relativeTime(m.createdAt)}</span>
                  </div>
                  <div className="msg-actions">
                    {isLastChar && (
                      <button
                        className="msg-act-btn"
                        onClick={() => void regenerate(m.id)}
                        data-testid={`regen-${m.id}`}
                        title="같은 메시지로 응답을 다시 생성"
                        disabled={sending}
                      >
                        <IconRefresh size={11} /> 다시 생성
                      </button>
                    )}
                    <button
                      className="msg-act-btn"
                      onClick={() => void undo(m.id)}
                      data-testid={`undo-${m.id}`}
                      title="이 응답 되돌리기"
                      disabled={busy}
                    >
                      ↩ 되돌리기
                    </button>
                    <button
                      className="msg-act-btn"
                      onClick={() => void branch(m.id)}
                      data-testid={`branch-${m.id}`}
                      title="이 지점까지의 대화를 새 세션으로 분기"
                      disabled={busy}
                    >
                      🌿 분기
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {/* SSE 스트리밍 중 실시간 타이핑 버블 */}
          {streaming && (streaming.action || streaming.thought || streaming.content) && (
            <div className="msg-row character" data-testid="msg-streaming">
              <Avatar name={character.name} imageUrl={character.imageUrl} color={character.color} size={30} className="msg-avatar" />
              <div className="msg-col">
                <div className="bubble streaming-bubble">
                  {streaming.action && <span className="action-text">{streaming.action.replace(/^\*+|\*+$/g, '')}</span>}
                  {streaming.thought && <span className="thought-text">{streaming.thought}</span>}
                  <RichContent content={streaming.content} />
                  <span className="stream-caret" />
                </div>
              </div>
            </div>
          )}

          {sending && !(streaming && (streaming.action || streaming.thought || streaming.content)) && (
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
          {secretReveals.length > 0 && (
            <div className="secret-reveal-chip" data-testid="secret-reveal-chip">
              <div className="src-head">
                <strong>🔓 비밀이 드러났어요!</strong>
                <button className="btn-icon" onClick={() => setSecretReveals([])} aria-label="비밀 알림 닫기" data-testid="secret-reveal-close">
                  <IconClose size={13} />
                </button>
              </div>
              {secretReveals.map((r) => (
                <div className="src-body" key={r.memoryId} data-testid="secret-reveal-body">
                  <b>{r.title}</b>: {r.content}
                  <div className="src-condition">{r.conditionDetail}</div>
                </div>
              ))}
            </div>
          )}
          {relationUpdates.length > 0 && (
            <div className="relation-update-chip" data-testid="relation-update-chip">
              {relationUpdates.map((u) => (
                <span className="ruc-item" key={`${u.relationId}:${u.kind}`}>
                  💞 {u.fromName} → {u.toName} {u.badge.emoji} {u.badge.label} · 친밀도 {u.deltaIntimacy >= 0 ? '+' : ''}
                  {u.deltaIntimacy} · 신뢰 {u.deltaTrust >= 0 ? '+' : ''}
                  {u.deltaTrust} · 갈등 {u.deltaConflict >= 0 ? '+' : ''}
                  {u.deltaConflict}
                </span>
              ))}
            </div>
          )}
          {editingMessageId && (
            <div className="edit-banner" data-testid="edit-banner">
              <span>✏️ 메시지 수정 중 — 전송하면 이 지점부터 다시 이어집니다.</span>
              <button
                className="btn-icon"
                onClick={() => {
                  setEditingMessageId(null);
                  setInput('');
                }}
                aria-label="편집 취소"
                data-testid="edit-cancel"
              >
                <IconClose size={14} />
              </button>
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
            {editingMessageId
              ? '수정 전송 → 이 지점 이후 삭제 후 새 응답 생성 · 엔터 전송 / Shift+엔터 줄바꿈'
              : `${CHAT_MODE_META[conv.mode].emoji} ${CHAT_MODE_META[conv.mode].label} · ${REPLY_LENGTH_META[conv.replyLength].label} · ${FORMALITY_MODE_META[conv.formalityMode].label} · ${typingEffect ? '타이핑 ON(SSE)' : '타이핑 OFF'}`}
          </div>
        </div>
      </div>

      {toast && <div className="toast" data-testid="chat-toast">{toast}</div>}

      {/* 9단계: 엔딩 기록 카드 — 엔딩 달성 시/엔딩 카드 보기 버튼으로 열린다 */}
      {endingSheet && (() => {
        const em = STORY_ENDING_META[endingSheet.ending.endingKey];
        return (
          <div className="sheet-backdrop" onClick={() => setEndingSheet(null)} data-testid="ending-sheet">
            <div className="sheet ending-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="ending-card" data-testid="ending-card">
                <div className="ec-emoji" style={{ filter: `drop-shadow(0 0 18px ${em.color}88)` }}>{em.emoji}</div>
                <div className="ec-kicker">{endingSheet.unlocked ? '🎉 새로운 엔딩 달성!' : '🏆 엔딩 기록 카드'}</div>
                <div className="ec-title" style={{ color: em.color }} data-testid="ending-label">{endingSheet.ending.endingLabel}</div>
                <p className="ec-summary">{em.description}</p>
                <div className="ec-path">
                  {endingSheet.ending.chapterPath.map((p) => (
                    <span key={`${p.chapter}-${p.choiceId}`} className="ec-path-step">
                      {p.chapter}장 · {p.label}
                    </span>
                  ))}
                </div>
                <div className="ec-collection" data-testid="ending-collection">
                  {story?.endingCollection.items.map((it) => (
                    <div
                      key={it.key}
                      className={cx('ec-item', it.achieved && 'achieved')}
                      data-testid={`ending-item-${it.key}`}
                      style={it.achieved ? { borderColor: it.color, color: it.color } : undefined}
                    >
                      <span className="ec-item-emoji">{it.achieved ? it.emoji : '🔒'}</span>
                      <b>{it.label}</b>
                      <small>{it.achieved ? '달성' : it.conditionHint}</small>
                    </div>
                  ))}
                </div>
                <div className="modal-actions">
                  <button className="btn btn-secondary" onClick={() => setEndingSheet(null)} data-testid="ending-close">
                    닫기
                  </button>
                  <button className="btn btn-primary" onClick={() => void restartStory()} disabled={storyBusy} data-testid="ending-restart">
                    🔄 다시 도전 (다른 엔딩 모으기)
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {summarySheet && (
        <div className="sheet-backdrop" onClick={() => setSummarySheet(null)} data-testid="summary-sheet">
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="sheet-head">
              <div>
                <div className="sheet-title">
                  <IconMemory size={19} style={{ color: '#c4b5fd' }} /> 대화 요약 → 장기 기억 저장
                </div>
                <p className="sheet-sub">
                  {summarySheet.messageCount}개 메시지 · 핵심 사건·약속·관계 변화를 압축해 기억으로 저장했어요.
                </p>
              </div>
              <button className="btn-icon" onClick={() => setSummarySheet(null)} aria-label="닫기" data-testid="summary-close">
                <IconClose size={17} />
              </button>
            </div>
            <div className="summary-box" data-testid="summary-content">
              {summarySheet.content}
            </div>
            <div className="summary-highlights">
              {summarySheet.highlights.events.length > 0 && (
                <div>
                  <strong>⚡ 사건</strong>
                  <ul>
                    {summarySheet.highlights.events.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {summarySheet.highlights.promises.length > 0 && (
                <div>
                  <strong>🤝 약속</strong>
                  <ul>
                    {summarySheet.highlights.promises.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {summarySheet.highlights.relationChanges.length > 0 && (
                <div>
                  <strong>💞 관계 변화</strong>
                  <ul>
                    {summarySheet.highlights.relationChanges.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {summarySheet.highlights.keyFacts.length > 0 && (
                <div>
                  <strong>📌 핵심 사실</strong>
                  <ul>
                    {summarySheet.highlights.keyFacts.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setSummarySheet(null);
                  onOpenMemory(character.id);
                }}
                data-testid="summary-open-memory"
              >
                <IconMemory size={16} /> 기억 타임라인에서 보기
              </button>
            </div>
          </div>
        </div>
      )}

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
              <strong>6단계 하이브리드 기억 검색 가중치</strong>
              키워드 겹침 {Math.round(MEMORY_HYBRID_WEIGHTS.keyword * 100)}% · BM25 {Math.round(MEMORY_HYBRID_WEIGHTS.bm25 * 100)}% · 로컬
              임베딩 {Math.round(MEMORY_HYBRID_WEIGHTS.embedding * 100)}% · 중요도 {Math.round(MEMORY_HYBRID_WEIGHTS.importance * 100)}% ·
              최근성(14일 반감) {Math.round(MEMORY_HYBRID_WEIGHTS.recency * 100)}% · 접근 빈도{' '}
              {Math.round(MEMORY_HYBRID_WEIGHTS.frequency * 100)}% · 고정 {Math.round(MEMORY_HYBRID_WEIGHTS.pinned * 100)}%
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
