import { useEffect, useMemo, useRef, useState } from 'react';
import type { Character, Memory, MemoryAccessScope, MemoryType } from '@ai-roleplay/shared';
import { MEMORY_ACCESS_LABEL, MEMORY_SEARCH_WEIGHTS, MEMORY_TYPE_META, MEMORY_TYPES } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import {
  IconBack,
  IconCheck,
  IconClose,
  IconEdit,
  IconLock,
  IconPin,
  IconPlus,
  IconSearch,
  IconSparkle,
  IconTrash,
} from '../components/icons';
import { cx, formatDateShort, memoryMeta } from '../utils';

interface Props {
  initialCharacterId?: string;
  onBack: () => void;
  onOpenCharacter: (id: string) => void;
}

type Counts = Record<MemoryType, number> & { total: number };

interface EditorState {
  mode: 'create' | 'edit';
  memory?: Memory;
}

export function MemoryView({ initialCharacterId, onBack, onOpenCharacter }: Props) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [charId, setCharId] = useState<string | undefined>(initialCharacterId);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [allMemories, setAllMemories] = useState<Memory[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | MemoryType>('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<string[]>([]);
  const reqSeq = useRef(0);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400);
  };

  useEffect(() => {
    (async () => {
      try {
        const res = await api.characters({ sort: 'recommend' });
        setCharacters(res.characters);
        setCharId((cur) => cur ?? initialCharacterId ?? res.characters[0]?.id);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialCharacterId) setCharId(initialCharacterId);
  }, [initialCharacterId]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 240);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!charId) return;
    setTypeFilter('all');
    setQuery('');
    setDebouncedQuery('');
  }, [charId]);

  const load = async () => {
    if (!charId) return;
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    try {
      const [filtered, all] = await Promise.all([
        api.memories(charId, {
          type: typeFilter === 'all' ? undefined : typeFilter,
          q: debouncedQuery || undefined,
        }),
        api.memories(charId),
      ]);
      if (seq !== reqSeq.current) return;
      setMemories(filtered.memories);
      setCounts(filtered.counts);
      setAllMemories(all.memories);
      if (debouncedQuery) {
        try {
          const search = await api.searchMemories(charId, debouncedQuery);
          if (seq === reqSeq.current) setPipeline(search.pipeline.steps);
        } catch {
          /* 파이프라인 설명은 참고용 */
        }
      } else {
        setPipeline([]);
      }
    } catch (e) {
      if (seq === reqSeq.current) setError((e as Error).message);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [charId, typeFilter, debouncedQuery]);

  const stats = useMemo(() => {
    return {
      total: allMemories.length,
      pinned: allMemories.filter((m) => m.pinned).length,
      locked: allMemories.filter((m) => m.locked).length,
      conflict: allMemories.filter((m) => m.conflictFlag).length,
    };
  }, [allMemories]);

  const character = characters.find((c) => c.id === charId);

  const quickPatch = async (m: Memory, patch: Record<string, unknown>, msg: string) => {
    try {
      const updated = await api.updateMemory(m.id, patch);
      setMemories((list) => list.map((x) => (x.id === m.id ? { ...x, ...updated } : x)));
      setAllMemories((list) => list.map((x) => (x.id === m.id ? { ...x, ...updated } : x)));
      flash(msg);
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const handleDelete = async (m: Memory) => {
    if (m.locked) {
      flash('잠긴 기억은 삭제할 수 없어요. 먼저 잠금을 해제해 주세요.');
      return;
    }
    try {
      await api.deleteMemory(m.id);
      setMemories((list) => list.filter((x) => x.id !== m.id));
      setAllMemories((list) => list.filter((x) => x.id !== m.id));
      setPendingDelete(null);
      flash('기억을 삭제했어요');
      if (counts) setCounts({ ...counts, [m.type]: Math.max(0, (counts[m.type] ?? 1) - 1), total: Math.max(0, counts.total - 1) });
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const handleSaved = async (saved: Memory, isNew: boolean) => {
    setEditor(null);
    flash(isNew ? '새 기억을 저장했어요' : '기억을 수정했어요');
    await load();
    return saved;
  };

  return (
    <div className="page page-with-nav" data-testid="memory-view">
      <div className="back-row">
        <button className="back-btn" onClick={onBack} aria-label="뒤로">
          <IconBack size={20} />
        </button>
        <div style={{ flex: 1 }}>
          <h1 className="page-title" style={{ fontSize: 22 }}>
            기억 관리
          </h1>
          <p className="page-sub" style={{ marginTop: 2 }}>
            7종 기억 · 세계관·캐릭터별 격리 저장 · 고정/잠금/직접 수정
          </p>
        </div>
        {character && (
          <button className="btn-sm btn btn-ghost" onClick={() => onOpenCharacter(character.id)}>
            프로필 보기
          </button>
        )}
      </div>

      <div className="character-switch no-scrollbar" data-testid="memory-char-switch">
        {characters.map((c) => (
          <button
            key={c.id}
            className={cx('char-pill', c.id === charId && 'active')}
            onClick={() => setCharId(c.id)}
            data-testid={`memchar-${c.id}`}
          >
            <Avatar name={c.name} imageUrl={c.imageUrl} color={c.color} size={26} />
            {c.name}
          </button>
        ))}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {character && (
        <div className="card" style={{ padding: '14px 15px', marginBottom: 13 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <Avatar name={character.name} imageUrl={character.imageUrl} color={character.color} size={44} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14.5, fontWeight: 850, display: 'flex', alignItems: 'center', gap: 6 }}>
                {character.name}
                <span className="conv-world">
                  {character.world?.emoji} {character.world?.name}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
                {character.tagline}
              </div>
            </div>
          </div>
          <div className="mem-stats" style={{ marginTop: 12, marginBottom: 0 }}>
            <div className="mem-stat">
              <b>{stats.total}</b>
              <span>전체 기억</span>
            </div>
            <div className="mem-stat">
              <b style={{ color: '#c4b5fd' }}>{stats.pinned}</b>
              <span>고정</span>
            </div>
            <div className="mem-stat">
              <b style={{ color: '#fcd77a' }}>{stats.locked}</b>
              <span>잠금</span>
            </div>
            <div className="mem-stat">
              <b style={{ color: stats.conflict > 0 ? '#ff9aaa' : undefined }}>{stats.conflict}</b>
              <span>충돌 의심</span>
            </div>
          </div>
        </div>
      )}

      <div className="mem-toolbar">
        <div className="searchbar">
          <IconSearch size={17} />
          <input
            type="search"
            placeholder="기억 내용·키워드 검색"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="memory-search"
            aria-label="기억 검색"
          />
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setEditor({ mode: 'create' })} data-testid="memory-add">
          <IconPlus size={15} /> 새 기억
        </button>
      </div>

      <div className="type-chips" data-testid="memory-type-chips">
        <button
          className={cx('type-chip', typeFilter === 'all' && 'active')}
          style={{ ['--tc' as string]: '#a78bfa' }}
          onClick={() => setTypeFilter('all')}
          data-testid="memtype-all"
        >
          <span className="emoji">🧠</span> 전체 <span className="n">{counts?.total ?? 0}</span>
        </button>
        {MEMORY_TYPES.map((t) => {
          const meta = MEMORY_TYPE_META[t];
          return (
            <button
              key={t}
              className={cx('type-chip', typeFilter === t && 'active')}
              style={{ ['--tc' as string]: meta.color, ['--tc-bg' as string]: `${meta.color}26` }}
              onClick={() => setTypeFilter(t)}
              data-testid={`memtype-${t}`}
              title={meta.description}
            >
              <span className="emoji">{meta.emoji}</span> {meta.label} <span className="n">{counts?.[t] ?? 0}</span>
            </button>
          );
        })}
      </div>

      {debouncedQuery && pipeline.length > 0 && (
        <div className="pipeline-box" style={{ marginTop: 0, marginBottom: 13 }} data-testid="pipeline-box">
          <strong>🔍 검색 파이프라인 — "{debouncedQuery}"</strong>
          <ol>
            {pipeline.map((s, i) => (
              <li key={i}>{s.replace(/^\d+\.\s*/, '')}</li>
            ))}
          </ol>
          <div style={{ marginTop: 5, opacity: 0.85 }}>
            가중치: 키워드 {Math.round(MEMORY_SEARCH_WEIGHTS.keyword * 100)}% · 중요도 {Math.round(MEMORY_SEARCH_WEIGHTS.importance * 100)}% · 최근성{' '}
            {Math.round(MEMORY_SEARCH_WEIGHTS.recency * 100)}% · 빈도 {Math.round(MEMORY_SEARCH_WEIGHTS.frequency * 100)}% · 고정{' '}
            {Math.round(MEMORY_SEARCH_WEIGHTS.pinned * 100)}%
          </div>
        </div>
      )}

      {loading ? (
        <div className="mem-list">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 130 }} />
          ))}
        </div>
      ) : memories.length === 0 ? (
        <div className="empty-state">
          <span className="emoji">🧠</span>
          <p>
            {debouncedQuery
              ? '검색어와 일치하는 기억이 없어요. 다른 키워드로 찾아보세요.'
              : typeFilter !== 'all'
                ? `아직 ${MEMORY_TYPE_META[typeFilter].label}이(가) 없어요. 대화하거나 새 기억을 추가해 보세요.`
                : '아직 저장된 기억이 없어요. 대화를 시작하거나 새 기억을 추가해 보세요.'}
          </p>
          <button className="btn btn-primary btn-sm" onClick={() => setEditor({ mode: 'create' })}>
            <IconPlus size={15} /> 새 기억 추가
          </button>
        </div>
      ) : (
        <div className="mem-list" data-testid="memory-list">
          {memories.map((m) => {
            const meta = memoryMeta(m.type);
            return (
              <article
                key={m.id}
                className={cx('mem-card', m.pinned && 'pinned', m.conflictFlag && 'conflict')}
                style={{ ['--mt-color' as string]: meta.color }}
                data-testid={`memory-card-${m.id}`}
                data-mem-type={m.type}
              >
                <div className="mem-head">
                  <span className="mem-type">
                    {meta.emoji} {meta.label}
                  </span>
                  <span className="mem-scope">{MEMORY_ACCESS_LABEL[m.accessScope]}</span>
                  {m.sourceMessageId && <span className="badge badge-soft">대화에서 자동 추출</span>}
                  {m.conflictFlag && <span className="badge badge-warn">⚠ 충돌 감지</span>}
                  {typeof m.score === 'number' && <span className="badge badge-accent">관련도 {m.score.toFixed(2)}</span>}
                  <span className="mem-importance">중요도 {m.importance}</span>
                </div>
                <p className="mem-content">{m.content}</p>
                {m.keywords.length > 0 && (
                  <div className="mem-keywords">
                    {m.keywords.map((k) => (
                      <span className="kw" key={k}>
                        #{k}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mem-importance-bar">
                  <span style={{ width: `${Math.max(3, m.importance)}%` }} />
                </div>
                <div className="mem-footer">
                  <span className="mem-date">
                    {formatDateShort(m.createdAt)} 생성 · 접근 {m.accessCount}회
                    {m.lastAccessedAt ? ` · 최근 ${formatDateShort(m.lastAccessedAt)}` : ''}
                  </span>
                  <button
                    className={cx('mem-icon-btn', m.pinned && 'on')}
                    onClick={() => void quickPatch(m, { pinned: !m.pinned }, m.pinned ? '고정을 해제했어요' : '중요 기억으로 고정했어요')}
                    data-testid={`pin-${m.id}`}
                    title="중요 기억 고정 (검색 가중치 +5%, 우선 표시)"
                  >
                    <IconPin size={13} filled={m.pinned} /> 고정
                  </button>
                  <button
                    className={cx('mem-icon-btn', m.locked && 'on-lock')}
                    onClick={() => void quickPatch(m, { locked: !m.locked }, m.locked ? '잠금을 해제했어요' : '잠갔어요 (자동 수정·삭제 방지)')}
                    data-testid={`lock-${m.id}`}
                    title="잠금 (자동 추출·승격으로 덮어쓰기 방지, 삭제 차단)"
                  >
                    <IconLock size={13} open={!m.locked} /> {m.locked ? '잠김' : '잠금'}
                  </button>
                  <button className="mem-icon-btn" onClick={() => setEditor({ mode: 'edit', memory: m })} data-testid={`edit-${m.id}`}>
                    <IconEdit size={13} /> 수정
                  </button>
                  {pendingDelete === m.id ? (
                    <>
                      <button className="mem-icon-btn danger" onClick={() => void handleDelete(m)} data-testid={`confirm-delete-${m.id}`}>
                        <IconCheck size={13} /> 삭제 확인
                      </button>
                      <button className="mem-icon-btn" onClick={() => setPendingDelete(null)}>
                        <IconClose size={13} /> 취소
                      </button>
                    </>
                  ) : (
                    <button
                      className="mem-icon-btn danger"
                      onClick={() => (m.locked ? void handleDelete(m) : setPendingDelete(m.id))}
                      data-testid={`delete-${m.id}`}
                      title={m.locked ? '잠긴 기억은 삭제할 수 없습니다' : '기억 삭제'}
                    >
                      <IconTrash size={13} /> 삭제
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}

      {editor && charId && (
        <MemoryEditorModal
          characterId={charId}
          characterName={character?.name ?? ''}
          editor={editor}
          onClose={() => setEditor(null)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}

/* ── 기억 추가/수정 모달 ─────────────────────────────────── */
function MemoryEditorModal({
  characterId,
  characterName,
  editor,
  onClose,
  onSaved,
}: {
  characterId: string;
  characterName: string;
  editor: EditorState;
  onClose: () => void;
  onSaved: (m: Memory, isNew: boolean) => void;
}) {
  const m = editor.memory;
  const isNew = editor.mode === 'create';
  const [type, setType] = useState<MemoryType>(m?.type ?? 'short_term');
  const [content, setContent] = useState(m?.content ?? '');
  const [keywords, setKeywords] = useState((m?.keywords ?? []).join(', '));
  const [importance, setImportance] = useState(m?.importance ?? MEMORY_TYPE_META.short_term.defaultImportance);
  const [pinned, setPinned] = useState(m?.pinned ?? false);
  const [locked, setLocked] = useState(m?.locked ?? false);
  const [scope, setScope] = useState<MemoryAccessScope>(m?.accessScope ?? 'character');
  const [conflictFlag, setConflictFlag] = useState(m?.conflictFlag ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onTypeChange = (t: MemoryType) => {
    setType(t);
    if (isNew) {
      setImportance(MEMORY_TYPE_META[t].defaultImportance);
      setScope(t === 'secret' ? 'secret' : MEMORY_TYPE_META[t].defaultScope);
    }
  };

  const save = async () => {
    if (!content.trim()) {
      setError('기억 내용을 입력해 주세요.');
      return;
    }
    setSaving(true);
    setError(null);
    const kw = keywords
      .split(/[,\n#]/)
      .map((k) => k.trim())
      .filter(Boolean);
    try {
      let saved: Memory;
      if (isNew) {
        saved = await api.createMemory(characterId, {
          type,
          content: content.trim(),
          keywords: kw,
          importance,
          pinned,
          locked,
          accessScope: scope,
        });
      } else if (m) {
        saved = await api.updateMemory(m.id, {
          type,
          content: content.trim(),
          keywords: kw,
          importance,
          pinned,
          locked,
          accessScope: scope,
          conflictFlag,
        });
      } else {
        throw new Error('편집할 기억이 없습니다.');
      }
      onSaved(saved, isNew);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} data-testid="memory-modal">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">
            <IconSparkle size={18} style={{ color: '#e9b8ff' }} />
            {isNew ? '새 기억 추가' : '기억 수정'}
            <span className="badge badge-soft">{characterName}</span>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="닫기">
            <IconClose size={16} />
          </button>
        </div>
        <div className="form-grid">
          {error && <div className="error-banner" style={{ margin: 0 }}>{error}</div>}
          <div className="field">
            <label className="field-label" htmlFor="mem-type">
              기억 종류 <small>7종 중 하나</small>
            </label>
            <select id="mem-type" className="select" value={type} onChange={(e) => onTypeChange(e.target.value as MemoryType)} data-testid="memory-type-select">
              {MEMORY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {MEMORY_TYPE_META[t].emoji} {MEMORY_TYPE_META[t].label} — {MEMORY_TYPE_META[t].description}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mem-content">
              기억 내용 <small>3인칭 요약 문장을 권장</small>
            </label>
            <textarea
              id="mem-content"
              className="textarea"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="예: 플레이어는 딸기우유를 좋아한다."
              data-testid="memory-content-input"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mem-kw">
              키워드 <small>쉼표로 구분 · 검색 정확도에 사용</small>
            </label>
            <input
              id="mem-kw"
              className="input"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="딸기우유, 취향, 좋아함"
              data-testid="memory-keywords-input"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mem-imp">
              중요도 <small>0~100 · 검색 가중치 30%</small>
            </label>
            <div className="range-row">
              <input
                id="mem-imp"
                type="range"
                min={0}
                max={100}
                value={importance}
                onChange={(e) => setImportance(Number(e.target.value))}
                data-testid="memory-importance-input"
              />
              <b>{importance}</b>
            </div>
          </div>
          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="mem-scope">
                접근 범위
              </label>
              <select id="mem-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value as MemoryAccessScope)} data-testid="memory-scope-select">
                <option value="character">캐릭터 전용</option>
                <option value="shared">세계관 공유</option>
                <option value="secret">비밀 (강한 키워드 일치 시만)</option>
              </select>
            </div>
            <div className="field">
              <span className="field-label">상태</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <button type="button" className="switch-row" onClick={() => setPinned((v) => !v)} data-testid="memory-pinned-toggle">
                  <span>📌 고정</span>
                  <span className={cx('switch', pinned && 'on')} />
                </button>
                <button type="button" className="switch-row" onClick={() => setLocked((v) => !v)} data-testid="memory-locked-toggle">
                  <span>🔒 잠금</span>
                  <span className={cx('switch', locked && 'on')} />
                </button>
              </div>
            </div>
          </div>
          {!isNew && (
            <button type="button" className="switch-row" onClick={() => setConflictFlag((v) => !v)}>
              <span>⚠ 충돌 의심 표시</span>
              <span className={cx('switch', conflictFlag && 'on')} />
            </button>
          )}
        </div>
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>
            취소
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={saving} data-testid="memory-save">
            {saving ? '저장 중…' : isNew ? '기억 저장' : '수정 저장'}
          </button>
        </div>
      </div>
    </div>
  );
}
