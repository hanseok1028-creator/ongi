import { useEffect, useMemo, useRef, useState } from 'react';
import type { AIMeta, Character, World } from '@ai-roleplay/shared';
import { api } from '../api';
import { CharacterCard } from '../components/CharacterCard';
import { AccountButton } from '../components/AccountButton';
import { Portrait } from '../components/Avatar';
import { OfflineBanner } from '../components/OfflineBanner';
import { IconClose, IconHeart, IconSearch, IconSparkle } from '../components/icons';
import { cx } from '../utils';

interface Props {
  aiMeta: AIMeta | null;
  worlds: World[];
  onOpenCharacter: (id: string) => void;
  onAccountClick: () => void;
  /** 14단계: 엔진 배지 탭 → Gemini 무료 AI 연결 모달 */
  onOpenGeminiSettings?: () => void;
}

type SortKey = 'recommend' | 'popular' | 'recent';

export function HomeView({ aiMeta, worlds, onOpenCharacter, onAccountClick, onOpenGeminiSettings }: Props) {
  const [world, setWorld] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('recommend');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reqSeq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 260);
    return () => clearTimeout(t);
  }, [query]);

  const load = async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.characters({
        world: world === 'all' ? undefined : world,
        q: debouncedQuery || undefined,
        sort,
        favorite: favoriteOnly || undefined,
        scope: 'public',
      });
      if (seq === reqSeq.current) setCharacters(res.characters);
    } catch (e) {
      if (seq === reqSeq.current) setError((e as Error).message);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, debouncedQuery, sort, favoriteOnly]);

  const toggleFavorite = async (id: string) => {
    const prev = characters;
    setCharacters((list) => list.map((c) => (c.id === id ? { ...c, isFavorite: !c.isFavorite } : c)));
    try {
      const updated = await api.toggleFavorite(id);
      setCharacters((list) =>
        list.map((c) =>
          c.id === id ? { ...c, isFavorite: updated.isFavorite } : c,
        ),
      );
      if (favoriteOnly && !updated.isFavorite) {
        setCharacters((list) => list.filter((c) => c.id !== id));
      }
    } catch {
      setCharacters(prev);
    }
  };

  const showFeatured = !debouncedQuery && !favoriteOnly;
  const featured = useMemo(() => {
    if (!showFeatured) return [];
    const list = characters.slice().sort((a, b) => b.recommendScore - a.recommendScore);
    return list.filter((c) => c.recommendScore >= 88).slice(0, 3);
  }, [characters, showFeatured]);

  const chips = [{ slug: 'all', name: '전체', emoji: '✨' }, ...worlds];

  return (
    <div className="page page-with-nav" data-testid="home-view">
      <header className="home-top home-view-top">
        <div className="logo">
          <div className="logo-mark">온</div>
          <div className="logo-text">
            <span className="logo-name">온기</span>
            <span className="logo-sub">AI 캐릭터 · 자유 역할극</span>
          </div>
        </div>
        <div className="home-top-right">
          <AccountButton onClick={onAccountClick} />
          <button
            type="button"
            className={cx('engine-pill', aiMeta?.externalConnected && 'external', aiMeta?.externalConnected && __STANDALONE__ && 'gemini')}
            data-testid="engine-pill"
            data-engine={aiMeta?.engine ?? 'loading'}
            onClick={() => onOpenGeminiSettings?.()}
            title={__STANDALONE__ ? '엔진 설정 — Gemini 무료 AI 연결' : '현재 AI 엔진'}
          >
            <span className="dot" />
            {aiMeta
              ? aiMeta.externalConnected
                ? __STANDALONE__
                  ? `🟢 ${aiMeta.engineLabel}`
                  : aiMeta.engineLabel
                : __STANDALONE__
                  ? '온기 단독 엔진'
                  : '로컬 메모리 엔진'
              : '연결 확인 중'}
          </button>
        </div>
      </header>

      <OfflineBanner />

      <div className="searchbar">
        <IconSearch size={18} />
        <input
          type="search"
          placeholder="캐릭터 이름, 세계관, 성격으로 검색"
          value={query}
          data-testid="home-search"
          onChange={(e) => setQuery(e.target.value)}
          aria-label="캐릭터 검색"
        />
        {query && (
          <button className="clear-btn" aria-label="검색어 지우기" onClick={() => setQuery('')}>
            <IconClose size={14} />
          </button>
        )}
      </div>

      <div className="chip-row no-scrollbar" role="tablist" aria-label="세계관 필터" data-testid="world-chips">
        {chips.map((w) => (
          <button
            key={w.slug}
            role="tab"
            aria-selected={world === w.slug}
            className={cx('chip', world === w.slug && 'active')}
            data-testid={`world-chip-${w.slug}`}
            onClick={() => setWorld(w.slug)}
          >
            <span>{w.emoji}</span>
            {w.name}
          </button>
        ))}
      </div>

      {error && <div className="error-banner">캐릭터를 불러오지 못했어요: {error}</div>}

      {showFeatured && featured.length > 0 && (
        <section aria-label="추천 캐릭터">
          <div className="section-head">
            <h2 className="section-title">
              <IconSparkle size={17} style={{ color: '#e9b8ff' }} /> 오늘의 추천 캐릭터
            </h2>
            <span className="section-link">지금 가장 뜨거운</span>
          </div>
          <div className="hero-scroll no-scrollbar" data-testid="featured-row">
            {featured.map((c) => (
              <button key={c.id} className="hero-card" onClick={() => onOpenCharacter(c.id)} data-testid={`hero-${c.id}`}>
                <Portrait name={c.name} imageUrl={c.imageUrl} color={c.color} className="hero-img" emoji={c.world?.emoji} />
                <span className="badge badge-world hero-badge">
                  {c.world?.emoji} {c.world?.name} · 독립 세계관
                </span>
                <div className="hero-info">
                  <div className="hero-label">✦ 추천 만족도 {c.recommendScore}%</div>
                  <h3>
                    {c.name} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>{c.age}</span>
                  </h3>
                  <p>{c.tagline}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="sort-row">
        <div className="sort-tabs" role="tablist" aria-label="정렬">
          {(
            [
              ['recommend', '추천순'],
              ['popular', '인기순'],
              ['recent', '최신순'],
            ] as [SortKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              className={cx(sort === key && 'active')}
              onClick={() => setSort(key)}
              data-testid={`sort-${key}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className={cx('fav-filter', favoriteOnly && 'active')}
          onClick={() => setFavoriteOnly((v) => !v)}
          data-testid="fav-filter"
        >
          <IconHeart size={13} filled={favoriteOnly} /> 즐겨찾기
        </button>
      </div>

      <div className="section-head" style={{ marginTop: 16 }}>
        <h2 className="section-title">
          {debouncedQuery ? `'${debouncedQuery}' 검색 결과` : world === 'all' ? '지금 인기 있는 캐릭터' : `${chips.find((c) => c.slug === world)?.name ?? ''} 캐릭터`}
          <span className="count">{characters.length}</span>
        </h2>
      </div>

      {loading ? (
        <div className="char-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: '3 / 4.15' }} />
          ))}
        </div>
      ) : characters.length === 0 ? (
        <div className="empty-state">
          <span className="emoji">🌌</span>
          <p>
            {debouncedQuery || favoriteOnly
              ? '조건에 맞는 캐릭터가 없어요. 검색어나 필터를 바꿔 보세요.'
              : '이 세계관에는 아직 캐릭터가 없어요. 제작 탭에서 첫 캐릭터를 만들어 보세요!'}
          </p>
        </div>
      ) : (
        <div className="char-grid" data-testid="char-grid">
          {characters.map((c) => (
            <CharacterCard key={c.id} character={c} onOpen={onOpenCharacter} onToggleFavorite={toggleFavorite} />
          ))}
        </div>
      )}

      <div style={{ marginTop: 26, textAlign: 'center', fontSize: 11, color: 'var(--faint)', lineHeight: 1.6 }}>
        세계관마다 기억이 독립적으로 저장됩니다 · 모든 캐릭터는 AI 캐릭터이며 실제 인물이 아닙니다
        <br />
        {__STANDALONE__ && (
          <>
            <span data-testid="standalone-badge">온기 단독 엔진 · 기기 내 저장</span>
            <br />
          </>
        )}
        현재 엔진: {aiMeta?.notice ?? '로컬 메모리 엔진'}
      </div>
    </div>
  );
}
