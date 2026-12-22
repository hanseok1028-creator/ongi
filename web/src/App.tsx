import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AIMeta, AuthMeResponse, World } from '@ai-roleplay/shared';
import { api, onAuthChanged, setToken } from './api';
import { AuthContext, type AuthContextValue, type OpenAuthOptions } from './auth';
import { AuthModal } from './components/AuthModal';
import { AccountButton } from './components/AccountButton';
import { IconChat, IconHome, IconMemory, IconMore, IconPlus } from './components/icons';
import { HomeView } from './views/HomeView';
import { CharacterDetailView } from './views/CharacterDetailView';
import { ConversationsView } from './views/ConversationsView';
import { ChatView } from './views/ChatView';
import { GroupChatView } from './views/GroupChatView';
import { MemoryView } from './views/MemoryView';
import { CreateView } from './views/CreateView';
import { MoreView } from './views/MoreView';
import { cx } from './utils';

type TabKey = 'home' | 'chats' | 'memories' | 'create' | 'more';

type Screen =
  | { kind: 'home' }
  | { kind: 'chats' }
  | { kind: 'chat'; conversationId: string; focusMessageId?: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'detail'; characterId: string }
  | { kind: 'memories'; characterId?: string }
  | { kind: 'create' }
  | { kind: 'more' };

const NAV: { key: TabKey; label: string; icon: typeof IconHome }[] = [
  { key: 'home', label: '홈', icon: IconHome },
  { key: 'chats', label: '대화', icon: IconChat },
  { key: 'memories', label: '기억', icon: IconMemory },
  { key: 'create', label: '제작', icon: IconPlus },
  { key: 'more', label: '더보기', icon: IconMore },
];

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'home' });
  const [stack, setStack] = useState<Screen[]>([]);
  const [aiMeta, setAiMeta] = useState<AIMeta | null>(null);
  const [worlds, setWorlds] = useState<World[]>([]);
  const [unreadTotal, setUnreadTotal] = useState(0);

  /* ── 인증 상태 (3단계) ── */
  const [user, setUser] = useState<AuthMeResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [authModal, setAuthModal] = useState<{ mode: 'login' | 'register'; message?: string } | null>(null);
  const pendingSuccess = useRef<(() => void) | null>(null);
  const [editCharacterId, setEditCharacterId] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 3000);
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      /* 만료 토큰은 api.ts 에서 삭제됨 → 게스트로 재조회 */
      try {
        setUser(await api.me());
      } catch {
        setUser(null);
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
    return onAuthChanged((reason) => {
      if (reason === 'expired') {
        flash('세션이 만료되어 게스트 모드로 전환했어요. 다시 로그인해 주세요.');
        void refreshAuth();
        setEpoch((e) => e + 1);
      }
    });
  }, [refreshAuth, flash]);

  const refreshWorlds = useCallback(async () => {
    try {
      const res = await api.worlds();
      setWorlds(res.worlds);
    } catch {
      /* 세계관 목록 실패 시에도 나머지 화면은 동작 */
    }
  }, []);

  const refreshBadge = useCallback(async () => {
    try {
      const res = await api.conversations();
      setUnreadTotal(res.unreadTotal);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const meta = await api.meta();
        setAiMeta(meta.engine);
      } catch {
        /* 서버 미기동 시 null 유지 */
      }
    })();
  }, []);

  /* 계정(epoch)이 바뀌면 세계관·배지·하위 화면 캐시를 즉시 다시 불러온다 */
  useEffect(() => {
    void refreshWorlds();
    void refreshBadge();
  }, [epoch, refreshWorlds, refreshBadge]);

  /* 공유 링크(?c=CODE 또는 /c/CODE)로 진입 시 해당 캐릭터 상세 열기 */
  useEffect(() => {
    if (authLoading) return;
    const params = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/c\/([A-Za-z0-9]{4,16})\/?$/);
    const code = params.get('c') ?? pathMatch?.[1];
    if (!code) return;
    (async () => {
      try {
        const res = await api.characterByShare(code);
        window.history.replaceState(null, '', '/');
        setStack([{ kind: 'home' }]);
        setScreen({ kind: 'detail', characterId: res.characterId });
      } catch (e) {
        window.history.replaceState(null, '', '/');
        flash(`공유 링크를 열 수 없어요: ${(e as Error).message}`);
      }
    })();
  }, [authLoading, epoch, flash]);

  const openAuth = useCallback((opts?: OpenAuthOptions) => {
    pendingSuccess.current = opts?.onSuccess ?? null;
    setAuthModal({ mode: opts?.mode ?? 'login', message: opts?.message });
  }, []);

  const closeAuth = useCallback(() => {
    setAuthModal(null);
    pendingSuccess.current = null;
  }, []);

  const handleAuthed = useCallback(
    async (token: string) => {
      setToken(token);
      setAuthModal(null);
      await refreshAuth();
      setEpoch((e) => e + 1);
      const cb = pendingSuccess.current;
      pendingSuccess.current = null;
      cb?.();
    },
    [refreshAuth],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* 서버 세션이 이미 없어도 로컬 토큰은 지운다 */
    }
    setToken(null);
    setAuthModal(null);
    setStack([]);
    setEditCharacterId(undefined);
    setScreen({ kind: 'home' });
    await refreshAuth();
    setEpoch((e) => e + 1);
    flash('로그아웃했어요. 게스트 모드로 전환됩니다.');
  }, [refreshAuth, flash]);

  const navigate = useCallback(
    (next: Screen) => {
      setStack((prev) => [...prev, screen]);
      setScreen(next);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [screen],
  );

  const goBack = useCallback(() => {
    setStack((prev) => {
      if (prev.length === 0) {
        setScreen({ kind: 'home' });
        return prev;
      }
      const last = prev[prev.length - 1];
      setScreen(last);
      return prev.slice(0, -1);
    });
    window.setTimeout(() => void refreshBadge(), 50);
  }, [refreshBadge]);

  const switchTab = useCallback(
    (tab: TabKey) => {
      setStack([]);
      if (tab === 'create') setEditCharacterId(undefined);
      setScreen({ kind: tab });
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (tab === 'home' || tab === 'chats' || tab === 'more') void refreshBadge();
    },
    [refreshBadge],
  );

  const activeTab: TabKey = useMemo(() => {
    switch (screen.kind) {
      case 'home':
      case 'detail':
        return 'home';
      case 'chats':
      case 'chat':
      case 'group':
        return 'chats';
      case 'memories':
        return 'memories';
      case 'create':
        return 'create';
      case 'more':
        return 'more';
    }
  }, [screen]);

  const hideNav = screen.kind === 'chat' || screen.kind === 'group';

  const openCharacter = useCallback(
    (id: string) => navigate({ kind: 'detail', characterId: id }),
    [navigate],
  );
  const openMemory = useCallback(
    (characterId?: string) => {
      if (screen.kind === 'memories') {
        return;
      }
      navigate({ kind: 'memories', characterId });
    },
    [navigate, screen.kind],
  );
  const openChat = useCallback(
    (conversationId: string, focusMessageId?: string) => navigate({ kind: 'chat', conversationId, focusMessageId }),
    [navigate],
  );
  const openGroup = useCallback(
    (groupId: string) => navigate({ kind: 'group', groupId }),
    [navigate],
  );
  const switchConversation = useCallback(
    (conversationId: string) => {
      setStack((prev) => [...prev, screen]);
      setScreen({ kind: 'chat', conversationId });
    },
    [screen],
  );
  const openEdit = useCallback(
    (characterId: string) => {
      setEditCharacterId(characterId);
      setStack((prev) => [...prev, screen]);
      setScreen({ kind: 'create' });
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [screen],
  );
  const openAccount = useCallback(() => {
    if (!user || user.isGuest) {
      openAuth({ mode: 'login' });
    } else {
      switchTab('more');
    }
  }, [user, openAuth, switchTab]);

  const authValue: AuthContextValue = useMemo(
    () => ({
      user,
      isGuest: !user || user.isGuest,
      loading: authLoading,
      epoch,
      openAuth,
      closeAuth,
      logout,
      refresh: refreshAuth,
    }),
    [user, authLoading, epoch, openAuth, closeAuth, logout, refreshAuth],
  );

  const renderScreen = () => {
    switch (screen.kind) {
      case 'home':
        return <HomeView aiMeta={aiMeta} worlds={worlds} onOpenCharacter={openCharacter} onAccountClick={openAccount} />;
      case 'chats':
        return (
          <ConversationsView
            onOpenChat={openChat}
            onGoExplore={() => switchTab('home')}
            worlds={worlds}
            onOpenGroup={openGroup}
          />
        );
      case 'group':
        return <GroupChatView key={screen.groupId} groupId={screen.groupId} onBack={goBack} />;
      case 'chat':
        return (
          <ChatView
            key={`${screen.conversationId}-${screen.focusMessageId ?? ''}`}
            conversationId={screen.conversationId}
            focusMessageId={screen.focusMessageId}
            aiMeta={aiMeta}
            onBack={goBack}
            onOpenMemory={(characterId) => navigate({ kind: 'memories', characterId })}
            onSwitchConversation={switchConversation}
          />
        );
      case 'detail':
        return (
          <CharacterDetailView
            key={screen.characterId}
            characterId={screen.characterId}
            onBack={goBack}
            onOpenChat={openChat}
            onOpenMemory={(characterId) => navigate({ kind: 'memories', characterId })}
            onEditCharacter={openEdit}
          />
        );
      case 'memories':
        return (
          <MemoryView
            initialCharacterId={screen.characterId}
            onBack={goBack}
            onOpenCharacter={openCharacter}
            onOpenChat={(conversationId, messageId) => openChat(conversationId, messageId)}
          />
        );
      case 'create':
        return (
          <CreateView
            key={`create-${editCharacterId ?? 'new'}`}
            worlds={worlds}
            aiMeta={aiMeta}
            editCharacterId={editCharacterId}
            onOpenCharacter={(id) => {
              setStack([{ kind: 'create' }]);
              setEditCharacterId(undefined);
              setScreen({ kind: 'detail', characterId: id });
              window.scrollTo({ top: 0, behavior: 'auto' });
            }}
          />
        );
      case 'more':
        return (
          <MoreView worlds={worlds} aiMeta={aiMeta} refreshWorlds={refreshWorlds} onOpenCharacter={openCharacter} />
        );
    }
  };

  return (
    <AuthContext.Provider value={authValue}>
      <div className="app">
        <aside className="sidebar">
          <div className="side-logo">
            <div className="logo">
              <div className="logo-mark">Z</div>
              <div className="logo-text">
                <span className="logo-name">ZETA</span>
                <span className="logo-sub">AI 캐릭터 · 자유 역할극</span>
              </div>
            </div>
          </div>
          <nav className="side-nav" aria-label="주요 메뉴">
            {NAV.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  className={cx(activeTab === item.key && 'active')}
                  onClick={() => switchTab(item.key)}
                  data-testid={`side-nav-${item.key}`}
                >
                  <Icon size={19} />
                  {item.label}
                  {item.key === 'chats' && unreadTotal > 0 && <span className="side-badge">{unreadTotal}</span>}
                </button>
              );
            })}
          </nav>
          <div className="side-footer">
            <AccountButton variant="side" onClick={openAccount} />
            <div className="side-engine">
              <strong>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: aiMeta?.externalConnected ? '#a78bfa' : '#34d399', display: 'inline-block', boxShadow: `0 0 8px ${aiMeta?.externalConnected ? '#a78bfa' : '#34d399'}` }} />
                {aiMeta?.engineLabel ?? '엔진 확인 중'}
              </strong>
              {aiMeta?.externalConnected ? `모델: ${aiMeta.model}` : '외부 AI API 미연결 · 규칙 기반 로컬 메모리 엔진으로 즉시 동작'}
              <br />
              <span style={{ opacity: 0.75 }}>SQLite 영구 저장 · 키는 서버 .env 전용</span>
            </div>
          </div>
        </aside>

        <div className="app-main" key={epoch}>
          {renderScreen()}
        </div>

        {!hideNav && (
          <nav className="bottom-nav" aria-label="하단 메뉴" data-testid="bottom-nav">
            {NAV.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  className={cx(activeTab === item.key && 'active')}
                  onClick={() => switchTab(item.key)}
                  data-testid={`nav-${item.key}`}
                  aria-label={item.label}
                >
                  <Icon size={21} />
                  {item.label}
                  {item.key === 'chats' && unreadTotal > 0 && <span className="nav-badge">{unreadTotal}</span>}
                </button>
              );
            })}
          </nav>
        )}

        {authModal && (
          <AuthModal
            initialMode={authModal.mode}
            message={authModal.message}
            onClose={closeAuth}
            onSuccess={(token) => void handleAuthed(token)}
          />
        )}
        {notice && (
          <div className="toast" data-testid="app-toast">
            {notice}
          </div>
        )}
      </div>
    </AuthContext.Provider>
  );
}
