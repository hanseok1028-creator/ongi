import { useEffect, useState } from 'react';
import type { CharacterDetailResponse, StoryStateView } from '@ai-roleplay/shared';
import { EMOTION_META, MEMORY_TYPE_META, MEMORY_TYPES, REPORT_REASONS, SEASON_KEYS, SEASON_LABEL, VOICE_PRESETS } from '@ai-roleplay/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { Portrait } from '../components/Avatar';
import {
  IconBack,
  IconChat,
  IconClock,
  IconEdit,
  IconHeart,
  IconMask,
  IconMemory,
  IconSpeaker,
  IconSparkle,
  IconUsers,
} from '../components/icons';
import { cx, emotionBars, formatWorldTime, speakText, topEmotionsOf } from '../utils';

interface Props {
  characterId: string;
  onBack: () => void;
  onOpenChat: (conversationId: string) => void;
  onOpenMemory: (characterId: string) => void;
  onEditCharacter?: (characterId: string) => void;
}

export function CharacterDetailView({ characterId, onBack, onOpenChat, onOpenMemory, onEditCharacter }: Props) {
  const { user, openAuth } = useAuth();
  const [detail, setDetail] = useState<CharacterDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  /* 11단계: 신고/차단 모달 · 9단계: 스토리 진행/엔딩 상태 */
  const [modal, setModal] = useState<'report' | 'block' | null>(null);
  const [reportReason, setReportReason] = useState('other');
  const [reportDetail, setReportDetail] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [storyState, setStoryState] = useState<StoryStateView | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await api.character(characterId);
      setDetail(d);
      if (d.stories.length > 0) {
        try {
          setStoryState(await api.characterStory(characterId));
        } catch {
          setStoryState(null);
        }
      } else {
        setStoryState(null);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };   

  /* 9단계: 스토리 모드 대화 세션을 새로 시작 */
  const startStoryChat = async () => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      const conv = await api.createConversation(detail.character.id, { fresh: true, mode: 'story' });
      onOpenChat(conv.id);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /* 11단계: 캐릭터 신고 접수 */
  const submitReport = async () => {
    if (!detail || actionBusy) return;
    setActionBusy(true);
    try {
      await api.reportCharacter(detail.character.id, { reason: reportReason, detail: reportDetail.trim() });
      setModal(null);
      setReportDetail('');
      flash('🚩 신고를 접수했어요. 더보기의 안전 점검에서 확인할 수 있어요.');
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  /* 11단계: 캐릭터 차단 — 홈 탐색에서 즉시 숨김 */
  const confirmBlock = async () => {
    if (!detail || actionBusy) return;
    setActionBusy(true);
    try {
      await api.blockCharacter(detail.character.id);
      setModal(null);
      onBack();
    } catch (e) {
      flash((e as Error).message);
      setActionBusy(false);
    }
  };   

  useEffect(() => {
    void load();
    window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterId]);

  const toggleFavorite = async () => {
    if (!detail) return;
    try {
      const updated = await api.toggleFavorite(detail.character.id);
      setDetail({ ...detail, character: { ...detail.character, isFavorite: updated.isFavorite } });
      flash(updated.isFavorite ? '즐겨찾기에 추가했어요' : '즐겨찾기에서 뺐어요');
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const startChat = async () => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      const conv = await api.createConversation(detail.character.id);
      onOpenChat(conv.id);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const playVoice = () => {
    if (!detail) return;
    const c = detail.character;
    const vs = c.voiceSettings;
    const preset = VOICE_PRESETS.find((p) => p.id === vs?.preset);
    const text = vs?.sampleLine || c.greeting.replace(/\*[^*]+\*/g, '') || c.name;
    const ok = speakText(text, {
      rate: typeof vs?.rate === 'number' ? vs.rate : vs?.speed === '빠름' ? 1.15 : vs?.speed === '느림' ? 0.88 : 1,
      pitch: preset ? preset.pitchValue : vs?.pitch === '높음' ? 1.15 : vs?.pitch === '낮음' ? 0.85 : 1,
      voiceName: vs?.voiceName || undefined,
    });
    flash(ok ? '기기 음성으로 목소리를 재생했어요 (웹 음성 합성)' : '이 기기에서는 음성 합성을 지원하지 않아요');
  };

  const copyShareLink = async (code: string) => {
    const link = `${window.location.origin}/?c=${code}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        flash('공유 링크를 복사했어요');
        return;
      }
      throw new Error('no clipboard');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = link;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        flash(document.execCommand('copy') ? '공유 링크를 복사했어요' : `공유 링크: ${link}`);
      } catch {
        flash(`공유 링크: ${link}`);
      }
      ta.remove();
    }
  };

  if (loading) {
    return (
      <div className="page page-with-nav">
        <div className="loading-block">
          <div className="spinner" />
          캐릭터 프로필을 불러오는 중…
        </div>
      </div>
    );
  }
  if (error || !detail) {
    return (
      <div className="page page-with-nav">
        <div className="back-row">
          <button className="back-btn" onClick={onBack} aria-label="뒤로">
            <IconBack size={20} />
          </button>
        </div>
        <div className="error-banner">{error ?? '캐릭터를 찾을 수 없어요.'}</div>
      </div>
    );
  }

  const c = detail.character;
  const bars = emotionBars(detail.emotions);
  const top = topEmotionsOf(detail.emotions, 3);
  const world = detail.world;
  const clock = formatWorldTime(detail.clock.currentTime);
  const isOwner = !!c.ownerId && c.ownerId === user?.id;
  const meta = c.appearanceMeta;
  const canShare = !!c.shareCode && (c.isPublic || isOwner);

  return (
    <div className="page page-with-nav" data-testid="detail-view">
      {toast && <div className="toast">{toast}</div>}

      <div className="detail-layout">
        <div className="detail-side">
          <div className="detail-hero">
            <Portrait name={c.name} imageUrl={c.imageUrl} color={c.color} className="hero-img" emoji={world.emoji} />
            <div className="hero-actions">
              <button className="btn-icon" onClick={onBack} aria-label="뒤로" data-testid="detail-back">
                <IconBack size={20} />
              </button>
              <button
                className={cx('btn-icon', c.isFavorite && 'active')}
                onClick={toggleFavorite}
                aria-label="즐겨찾기"
                data-testid="detail-fav"
              >
                <IconHeart size={19} filled={c.isFavorite} />
              </button>
            </div>
            <div className="hero-body">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-world">
                  {world.emoji} {world.name}
                </span>
                <span className="badge badge-accent">독립 세계관 · 기억 격리</span>
                {isOwner && (
                  <span className={cx('badge', c.isPublic ? 'badge-new' : 'badge-soft')} data-testid="detail-visibility">
                    {c.isPublic ? '🌐 공개 캐릭터' : '🔒 비공개 (나만 보기)'}
                  </span>
                )}
              </div>
              <h1>{c.name}</h1>
              <div className="hero-meta">
                <span>{c.age}</span>
                <span className="sep">·</span>
                <span>{c.gender}</span>
                <span className="sep">·</span>
                <span>{c.occupation}</span>
              </div>
              <div className="hero-tagline">{c.tagline}</div>
              <div className="hero-tags">
                {c.tags.map((t) => (
                  <span key={t} className="badge badge-soft">
                    #{t}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="detail-cta">
            <button className="btn btn-primary" onClick={startChat} disabled={busy} data-testid="start-chat">
              <IconChat size={19} />
              {busy ? '대화 준비 중…' : '대화 시작하기'}
            </button>
            <button className="btn btn-secondary" onClick={() => onOpenMemory(c.id)} data-testid="open-memory">
              <IconMemory size={18} />
              기억 관리
            </button>
          </div>
          {/* 11단계: 신고/차단 */}
          <div className="detail-safety-actions" data-testid="detail-safety-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setModal('report')} data-testid="detail-report-btn">
              🚩 신고
            </button>
            <button className="btn btn-ghost btn-sm danger" onClick={() => setModal('block')} data-testid="detail-block-btn">
              🚫 차단
            </button>
          </div>
          {isOwner && onEditCharacter && (
            <button className="btn btn-ghost btn-block btn-sm" style={{ marginTop: 8 }} onClick={() => onEditCharacter(c.id)} data-testid="detail-edit">
              <IconEdit size={15} /> 내 캐릭터 수정하기
            </button>
          )}
          {canShare && c.shareCode && (
            <div className="share-box" style={{ marginTop: 10 }} data-testid="detail-share-box">
              <div className="share-head">
                🔗 공유 링크 <span className="badge badge-soft">코드 {c.shareCode}</span>
              </div>
              <div className="share-row">
                <input className="input" readOnly value={`${window.location.origin}/?c=${c.shareCode}`} onFocus={(e) => e.target.select()} data-testid="detail-share-link" />
                <button className="btn btn-secondary btn-sm" onClick={() => void copyShareLink(c.shareCode!)} data-testid="detail-copy-share">
                  복사
                </button>
              </div>
            </div>
          )}

          <div className="card" style={{ marginTop: 12, padding: '13px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, color: 'var(--text-2)' }}>
                <IconClock size={15} style={{ color: 'var(--violet-2)' }} />
                {world.name} 세계 시각
              </div>
              <span className="badge badge-soft">
                {clock.date} {clock.weekday} {clock.time}
              </span>
            </div>
          </div>
        </div>

        <div>
          <div className="card">
            <div className="section-head" style={{ margin: '0 0 6px' }}>
              <h2 className="section-title">
                <IconMask size={17} style={{ color: '#f0abfc' }} /> 프로필
              </h2>
              <span className="badge badge-soft">14필드 직접 제작 지원</span>
            </div>
            <dl className="info-list">
              <div className="info-row">
                <dt>외모</dt>
                <dd>{c.appearance || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>성격</dt>
                <dd>{c.personality || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>말투</dt>
                <dd className="quote">{c.speechStyle || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>목소리</dt>
                <dd style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span>{c.voice || '—'}</span>
                  <button className="mem-icon-btn" onClick={playVoice} data-testid="voice-sample">
                    <IconSpeaker size={13} /> 미리듣기
                  </button>
                </dd>
              </div>
              <div className="info-row">
                <dt>직업</dt>
                <dd>{c.occupation || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>가족관계</dt>
                <dd>{c.family || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>배경</dt>
                <dd>{c.background || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>취미</dt>
                <dd>{c.hobbies || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>호불호</dt>
                <dd>{c.likesDislikes || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>세계관</dt>
                <dd>{c.worldSetting || world.description}</dd>
              </div>
              <div className="info-row">
                <dt>플레이어 관계</dt>
                <dd>{c.playerRelation || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>첫 인사</dt>
                <dd className="quote">{c.greeting || '—'}</dd>
              </div>
            </dl>
          </div>

          {/* 외형 · 이미지 일관성 메타 슬롯 */}
          <div className="card" style={{ marginTop: 12 }} data-testid="appearance-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                <IconSparkle size={17} style={{ color: '#f0abfc' }} /> 외형 슬롯 <span className="count">일관성 메타</span>
              </h2>
              <span className="badge badge-soft">{c.expressions.length} 표정 · {c.outfits.length} 복장</span>
            </div>
            <dl className="info-list">
              <div className="info-row">
                <dt>헤어</dt>
                <dd>{meta?.hair || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>배경</dt>
                <dd>{meta?.background || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>자세</dt>
                <dd>{meta?.pose || '—'}</dd>
              </div>
              <div className="info-row">
                <dt>계절 의상</dt>
                <dd>
                  {SEASON_KEYS.some((k) => meta?.seasonalOutfits?.[k]) ? (
                    <div className="season-view">
                      {SEASON_KEYS.map((k) => (
                        <span key={k} className="badge badge-soft">
                          {SEASON_LABEL[k]}: {meta?.seasonalOutfits?.[k] || '—'}
                        </span>
                      ))}
                    </div>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="info-row">
                <dt>표정 슬롯</dt>
                <dd>
                  {c.expressions.length > 0 ? (
                    <div className="season-view">
                      {c.expressions.map((e) => (
                        <span key={e.name + e.label} className="badge badge-soft">
                          {e.label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="info-row">
                <dt>복장 슬롯</dt>
                <dd>
                  {c.outfits.length > 0 ? (
                    <div className="season-view">
                      {c.outfits.map((o) => (
                        <span key={o.name} className="badge badge-soft">
                          {o.name}
                          {o.season ? ` · ${o.season}` : ''}
                        </span>
                      ))}
                    </div>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="info-row">
                <dt>음성 설정</dt>
                <dd>
                  {VOICE_PRESETS.find((p) => p.id === c.voiceSettings?.preset)?.label ?? '직접 설정'} · {typeof c.voiceSettings?.rate === 'number' ? c.voiceSettings.rate.toFixed(2) : '1.00'}x · 감정별
                  음성 변화 {c.voiceSettings?.emotionVoice === false ? 'OFF' : 'ON'}
                  {c.voiceSettings?.voiceName ? ` · ${c.voiceSettings.voiceName}` : ''}
                </dd>
              </div>
              {meta?.imagePrompt && (
                <div className="info-row">
                  <dt>이미지 프롬프트</dt>
                  <dd className="quote">{meta.imagePrompt}</dd>
                </div>
              )}
            </dl>
            <p className="field-hint" style={{ marginTop: 8 }}>
              외부 이미지 생성 API(ImageProvider) 연결 시 이 슬롯·프롬프트로 표정·복장·계절별 변형 이미지를 생성합니다. 현재는 메타데이터
              저장·표시까지 동작해요.
            </p>
          </div>

          <div className="card" style={{ marginTop: 12 }} data-testid="emotion-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                💞 감정 상태 <span className="count">18종 · 0~100 누적</span>
              </h2>
              <span className="badge badge-soft">대화할수록 변화</span>
            </div>
            <div className="emotion-summary">
              {top.map((e) => (
                <span key={e.key} className="emotion-top-pill" style={{ color: e.color }}>
                  {e.emoji} {e.label} <b style={{ color: 'var(--text)' }}>{e.value}</b>
                </span>
              ))}
              {detail.emotions.lastTrigger && (
                <span className="badge badge-soft">최근 자극: {detail.emotions.lastTrigger}</span>
              )}
            </div>
            <div className="emotion-grid">
              {bars.map((e) => (
                <div className="emotion-item" key={e.key} data-testid={`emotion-${e.key}`}>
                  <div className="ei-head">
                    <span className="ei-name">
                      <span>{e.emoji}</span> {e.label}
                    </span>
                    <span className="ei-val">{e.value}</span>
                  </div>
                  <div className="emotion-bar">
                    <span style={{ width: `${Math.max(2, e.value)}%`, background: e.color, color: e.color }} />
                  </div>
                </div>
              ))}
            </div>
            <p className="field-hint" style={{ marginTop: 12 }}>
              감정은 대화의 말투·행동에 따라 규칙 렉시콘과 외부 LLM(연결 시)이 함께 누적하며, 베이스라인으로 천천히 회귀합니다.
            </p>
          </div>

          <div className="card" style={{ marginTop: 12 }} data-testid="relation-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                <IconUsers size={17} style={{ color: '#fda4af' }} /> 관계 <span className="count">{detail.relations.length}</span>
              </h2>
              <span className="badge badge-soft">{world.name} 내 독립 관계</span>
            </div>
            {detail.relations.length === 0 ? (
              <p className="field-hint">
                아직 등록된 관계가 없어요. 같은 세계관에 캐릭터가 더 생기면 친구·라이벌·가족 같은 독립 관계가 이어집니다.
              </p>
            ) : (
              <div className="relation-list">
                {detail.relations.map((r) => (
                  <div className="relation-card" key={r.id}>
                    <div className="relation-top">
                      <div className="relation-names">
                        <span>{r.fromName ?? '?'}</span>
                        <span style={{ color: 'var(--faint)' }}>→</span>
                        <span>{r.toName ?? '?'}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="relation-type">{r.relationType}</span>
                        {r.badge && (
                          <span
                            className="badge"
                            data-testid={`detail-relation-badge-${r.id}`}
                            style={{ background: `${r.badge.color}22`, color: r.badge.color, border: `1px solid ${r.badge.color}55` }}
                          >
                            {r.badge.emoji} {r.badge.label}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="relation-summary">{r.summary}</p>
                    <div className="relation-meters">
                      <div className="rm">
                        친밀도 <b>{r.intimacy}</b>
                        <div className="emotion-bar">
                          <span style={{ width: `${r.intimacy}%`, background: '#f472b6', color: '#f472b6' }} />
                        </div>
                      </div>
                      <div className="rm">
                        신뢰 <b>{r.trust}</b>
                        <div className="emotion-bar">
                          <span style={{ width: `${r.trust}%`, background: '#34d399', color: '#34d399' }} />
                        </div>
                      </div>
                      <div className="rm">
                        갈등 <b>{r.conflict}</b>
                        <div className="emotion-bar">
                          <span style={{ width: `${r.conflict}%`, background: '#f43f5e', color: '#f43f5e' }} />
                        </div>
                      </div>
                    </div>
                    {r.recentEvent && <div className="relation-recent">최근 공동 사건: {r.recentEvent}</div>}
                    {(r.recentEvents ?? []).slice(0, 2).map((ev) => (
                      <div className="relation-recent" key={ev.id}>
                        {ev.summary} · 친밀도 {ev.deltaIntimacy >= 0 ? '+' : ''}{ev.deltaIntimacy} · 신뢰 {ev.deltaTrust >= 0 ? '+' : ''}{ev.deltaTrust} · 갈등 {ev.deltaConflict >= 0 ? '+' : ''}{ev.deltaConflict}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ marginTop: 12 }} data-testid="memory-summary-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                <IconMemory size={17} style={{ color: '#c4b5fd' }} /> 기억 <span className="count">{detail.memoryCounts.total}</span>
              </h2>
              <button className="section-link" onClick={() => onOpenMemory(c.id)} data-testid="detail-memory-link">
                기억 관리 →
              </button>
            </div>
            <div className="mem-summary-grid">
              {MEMORY_TYPES.map((t) => {
                const meta = MEMORY_TYPE_META[t];
                return (
                  <button
                    key={t}
                    className="mem-summary-chip"
                    style={{ borderColor: detail.memoryCounts[t] > 0 ? `${meta.color}55` : undefined }}
                    onClick={() => onOpenMemory(c.id)}
                    data-testid={`mem-summary-${t}`}
                  >
                    <span className="emoji">{meta.emoji}</span>
                    <span className="label">{meta.label}</span>
                    <span className="num" style={{ color: meta.color }}>
                      {detail.memoryCounts[t] ?? 0}
                    </span>
                  </button>
                );
              })}
              <div className="mem-summary-chip" style={{ background: 'var(--grad-soft)' }}>
                <span className="emoji">🧠</span>
                <span className="label">잠금/고정</span>
                <span className="num">
                  {detail.memories.filter((m) => m.locked).length}/{detail.memories.filter((m) => m.pinned).length}
                </span>
              </div>
            </div>
          </div>

          {detail.stories.length > 0 && (
            <div className="card" style={{ marginTop: 12 }} data-testid="story-card">
              <div className="section-head" style={{ margin: '0 0 10px' }}>
                <h2 className="section-title">📖 스토리 아크</h2>
                <span className="badge badge-soft">선택 분기 · 결말 상태</span>
              </div>
              {/* 9단계: 스토리 모드 시작 · 이 계정의 엔딩 수집 현황 */}
              <div className="story-mode-cta">
                <button className="btn btn-secondary btn-sm" onClick={() => void startStoryChat()} disabled={busy} data-testid="start-story-chat">
                  📖 스토리 모드로 시작
                </button>
                <span className="badge badge-accent" data-testid="detail-ending-count">
                  엔딩 {storyState?.endingCollection.achieved ?? 0}/{storyState?.endingCollection.total ?? 4}
                  {(storyState?.endingCollection.achieved ?? 0) > 0
                    ? ` · ${storyState?.endingCollection.items.filter((i) => i.achieved).map((i) => i.emoji).join('')}`
                    : ''}
                </span>
              </div>
              {storyState && storyState.progress.status === 'active' && storyState.progress.currentChapter > 1 && (
                <p className="field-hint" style={{ marginBottom: 8 }} data-testid="detail-story-progress">
                  진행 중: {storyState.progress.currentChapter}장 / {storyState.progress.totalChapters}장 · 진행률 {storyState.chapterProgress}%
                </p>
              )}
              {detail.stories.map((s) => (
                <div className="story-card" key={s.id}>
                  <div className="story-head">
                    <div className="story-title">{s.title}</div>
                    <span className={cx('badge', s.status === 'completed' ? 'badge-soft' : 'badge-accent')}>
                      {s.status === 'completed' ? '완결' : s.status === 'paused' ? '휴식' : `진행 중 · ${s.currentChapter}장`}
                    </span>
                  </div>
                  <p className="story-premise">{s.premise}</p>
                  <div className="story-branches">
                    {s.branches.map((b) => (
                      <div key={b.chapter} className={cx('story-branch', (b.taken || b.chapter <= s.currentChapter) && 'taken')}>
                        <b>{b.chapter}장</b>
                        <span>
                          <strong style={{ color: 'var(--text)' }}>{b.label}</strong> — {b.description}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {detail.schedules.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="section-head" style={{ margin: '0 0 10px' }}>
                <h2 className="section-title">
                  <IconClock size={17} style={{ color: '#7dd3fc' }} /> 캐릭터 일정
                </h2>
                <span className="badge badge-soft">오프라인 사건 로그와 연동</span>
              </div>
              <div className="schedule-list">
                {detail.schedules.map((s) => (
                  <div className="schedule-item" key={s.id}>
                    <span className="sch-time">
                      {s.timeStart} – {s.timeEnd}
                    </span>
                    <span className="sch-act">{s.activity}</span>
                    <span className="sch-loc">
                      {s.location} · {s.days}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p style={{ fontSize: 11, color: 'var(--faint)', textAlign: 'center', marginTop: 18, lineHeight: 1.6 }}>
            {c.name} · {EMOTION_META[top[0]?.key ?? 'joy'].label} 우세 · 엔진: {detail.character.voiceSettings?.timbre || '기본 음색'}
          </p>
        </div>
      </div>

      {/* 11단계: 신고 / 차단 확인 모달 */}
      {modal && (
        <div className="sheet-backdrop" onClick={() => !actionBusy && setModal(null)} data-testid="detail-safety-modal">
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            {modal === 'report' ? (
              <div className="safety-modal" data-testid="report-modal">
                <div className="sheet-title">🚩 {c.name} 신고</div>
                <p className="sheet-sub">신고 내용은 내 계정의 안전 점검 기록에 남고 운영 확인에 사용됩니다.</p>
                <label className="field-label" htmlFor="report-reason">
                  신고 사유
                </label>
                <select
                  id="report-reason"
                  className="input"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  data-testid="report-reason"
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.emoji} {r.label}
                    </option>
                  ))}
                </select>
                <label className="field-label" htmlFor="report-detail" style={{ marginTop: 8, display: 'block' }}>
                  자세한 내용 (선택)
                </label>
                <textarea
                  id="report-detail"
                  className="input"
                  rows={3}
                  value={reportDetail}
                  onChange={(e) => setReportDetail(e.target.value)}
                  maxLength={500}
                  placeholder="어떤 부분이 불편했는지 적어 주세요"
                  data-testid="report-detail"
                />
                <div className="modal-actions">
                  <button className="btn btn-secondary" onClick={() => setModal(null)} disabled={actionBusy}>
                    취소
                  </button>
                  <button className="btn btn-primary" onClick={() => void submitReport()} disabled={actionBusy} data-testid="report-submit">
                    {actionBusy ? '접수 중…' : '신고 접수'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="safety-modal" data-testid="block-modal">
                <div className="sheet-title">🚫 {c.name} 차단</div>
                <p className="sheet-sub">
                  차단하면 홈 탐색과 내 목록에서 이 캐릭터가 즉시 숨겨집니다. 더보기의 차단 목록에서 언제든 해제할 수 있어요.
                </p>
                <div className="modal-actions">
                  <button className="btn btn-secondary" onClick={() => setModal(null)} disabled={actionBusy}>
                    취소
                  </button>
                  <button className="btn btn-primary" onClick={() => void confirmBlock()} disabled={actionBusy} data-testid="block-confirm">
                    {actionBusy ? '처리 중…' : '차단하기'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
