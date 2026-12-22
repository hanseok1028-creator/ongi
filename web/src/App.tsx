import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AIMeta, World } from '@ai-roleplay/shared';
import { api } from './api';
import { IconChat, IconHome, IconMemory, IconMore, IconPlus } from './components/icons';
import { HomeView } from './views/HomeView';
import { CharacterDetailView } from './views/CharacterDetailView';
import { ConversationsView } from './views/ConversationsView';
import { ChatView } from './views/ChatView';
import { MemoryView } from './views/MemoryView';
import { CreateView } from './views/CreateView';
import { MoreView } from './views/MoreView';
import { cx } from './utils';

type TabKey = 'home' | 'chats' | 'memories' | 'create' | 'more';

type Screen =
  | { kind: 'home' }
  | { kind: 'chats' }
  | { kind: 'chat'; conversationId: string }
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
    void refreshWorlds();
    void refreshBadge();
  }, [refreshWorlds, refreshBadge]);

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
      setScreen({ kind: tab });
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (tab === 'home' || tab === 'chats') void refreshBadge();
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
        return 'chats';
      case 'memories':
        return 'memories';
      case 'create':
        return 'create';
      case 'more':
        return 'more';
    }
  }, [screen]);

  const hideNav = screen.kind === 'chat';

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
    (conversationId: string) => navigate({ kind: 'chat', conversationId }),
    [navigate],
  );

  const renderScreen = () => {
    switch (screen.kind) {
      case 'home':
        return <HomeView aiMeta={aiMeta} worlds={worlds} onOpenCharacter={openCharacter} />;
      case 'chats':
        return (
          <ConversationsView
            onOpenChat={openChat}
            onGoExplore={() => switchTab('home')}
          />
        );
      case 'chat':
        return (
          <ChatView
            key={screen.conversationId}
            conversationId={screen.conversationId}
            aiMeta={aiMeta}
            onBack={goBack}
            onOpenMemory={(characterId) => navigate({ kind: 'memories', characterId })}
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
          />
        );
      case 'memories':
        return <MemoryView initialCharacterId={screen.characterId} onBack={goBack} onOpenCharacter={openCharacter} />;
      case 'create':
        return (
          <CreateView
            worlds={worlds}
            aiMeta={aiMeta}
            onOpenCharacter={(id) => {
              setStack([{ kind: 'create' }]);
              setScreen({ kind: 'detail', characterId: id });
              window.scrollTo({ top: 0, behavior: 'auto' });
            }}
            onEditHandled={() => setScreen({ kind: 'create' })}
          />
        );
      case 'more':
        return (
          <MoreView worlds={worlds} aiMeta={aiMeta} refreshWorlds={refreshWorlds} onOpenCharacter={openCharacter} />
        );
    }
  };

  return (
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

      <div className="app-main">{renderScreen()}</div>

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
    </div>
  );
}
