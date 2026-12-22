import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CharacterRelation,
  CharacterSecretsResponse,
  WorldRelationsResponse,
} from '@ai-roleplay/shared';
import { api } from '../api';
import { cx, relativeTime } from '../utils';

interface Props {
  slug: string;
  worldName: string;
  onToast: (msg: string) => void;
  refreshKey?: number;
  onOpenCharacter?: (id: string) => void;
}

interface Draft {
  intimacy: number;
  trust: number;
  conflict: number;
  relationType: string;
  summary: string;
}

function draftOf(r: CharacterRelation): Draft {
  return {
    intimacy: r.intimacy,
    trust: r.trust,
    conflict: r.conflict,
    relationType: r.relationType,
    summary: r.summary,
  };
}

function deltaText(di: number, dt: number, dc: number): string {
  const parts: string[] = [];
  if (di !== 0) parts.push(`친밀도 ${di > 0 ? '+' : ''}${di}`);
  if (dt !== 0) parts.push(`신뢰 ${dt > 0 ? '+' : ''}${dt}`);
  if (dc !== 0) parts.push(`갈등 ${dc > 0 ? '+' : ''}${dc}`);
  return parts.length ? parts.join(' · ') : '변화 없음';
}

/**
 * 7단계: 관계 그래프 + 관계 카드 직접 편집(시드 기본값 보호 + 사용자별 오버라이드)
 *        + 비밀 접근 제어(Secret Gate) 패널 + 비밀 공개 로그.
 */
export function RelationsPanel({ slug, worldName, onToast, refreshKey = 0, onOpenCharacter }: Props) {
  const [data, setData] = useState<WorldRelationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [secretOwner, setSecretOwner] = useState<string>('');
  const [secretViewer, setSecretViewer] = useState<string>('');
  const [secretData, setSecretData] = useState<CharacterSecretsResponse | null>(null);
  const [secretLoading, setSecretLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.worldRelations(slug);
      setData(res);
      setSecretOwner((prev) => (prev && res.nodes.some((n) => n.id === prev) ? prev : res.nodes[0]?.id ?? ''));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const loadSecrets = useCallback(async () => {
    if (!secretOwner) {
      setSecretData(null);
      return;
    }
    setSecretLoading(true);
    try {
      const res = await api.characterSecrets(secretOwner, secretViewer || undefined);
      setSecretData(res);
    } catch (e) {
      onToast((e as Error).message);
      setSecretData(null);
    } finally {
      setSecretLoading(false);
    }
  }, [secretOwner, secretViewer, onToast]);

  useEffect(() => {
    void loadSecrets();
  }, [loadSecrets, refreshKey]);

  /* 그래프 좌표: 원형 배치 */
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const nodes = data?.nodes ?? [];
    const cx0 = 170;
    const cy0 = 120;
    if (nodes.length === 1) map.set(nodes[0].id, { x: cx0, y: cy0 });
    else if (nodes.length === 2) {
      map.set(nodes[0].id, { x: 74, y: cy0 });
      map.set(nodes[1].id, { x: 266, y: cy0 });
    } else {
      const rx = 118;
      const ry = 82;
      nodes.forEach((n, i) => {
        const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / nodes.length;
        map.set(n.id, { x: cx0 + Math.cos(angle) * rx, y: cy0 + Math.sin(angle) * ry });
      });
    }
    return map;
  }, [data?.nodes]);

  const startEdit = (r: CharacterRelation) => {
    setEditingId(r.id);
    setDraft(draftOf(r));
  };

  const saveEdit = async (r: CharacterRelation) => {
    if (!draft) return;
    setBusyId(r.id);
    try {
      const res = await api.patchRelation(r.id, draft);
      onToast(`💞 관계를 저장했어요 · ${res.relation.fromName} → ${res.relation.toName} (${res.relation.badge?.label ?? ''})`);
      setEditingId(null);
      setDraft(null);
      await load();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const resetEdit = async (r: CharacterRelation) => {
    setBusyId(r.id);
    try {
      const res = await api.resetRelation(r.id);
      onToast(`↩ 시드 기본값으로 되돌렸어요 · ${res.relation.fromName} → ${res.relation.toName}`);
      setEditingId(null);
      await load();
      void loadSecrets();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const toggleShare = async (memoryId: string, targetId: string, current: string[]) => {
    const next = current.includes(targetId) ? current.filter((x) => x !== targetId) : [...current, targetId];
    setBusyId(memoryId);
    try {
      await api.shareMemory(memoryId, next);
      onToast(next.includes(targetId) ? '🔓 비밀을 해당 캐릭터에게 명시 공유했어요' : '🔒 비밀 공유를 해제했어요');
      await load();
      await loadSecrets();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="card" style={{ marginTop: 12 }} data-testid="relations-panel">
        <div className="loading-block">
          <div className="spinner" /> 관계·비밀 금고 불러오는 중…
        </div>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="card" style={{ marginTop: 12 }} data-testid="relations-panel">
        <div className="error-banner">관계 정보를 불러오지 못했어요: {error}</div>
      </div>
    );
  }

  const nodes = data.nodes;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const pairs = new Set(data.relations.map((r) => `${r.fromCharacterId}>${r.toCharacterId}`));

  return (
    <div className="card relations-panel" style={{ marginTop: 12 }} data-testid="relations-panel">
      <div className="section-head" style={{ margin: '0 0 10px' }}>
        <h2 className="section-title">
          💞 관계 그래프 &amp; 비밀 금고 <span className="count">{worldName}</span>
        </h2>
        <span className="badge badge-accent" data-testid="relations-isolation-badge">
          user_id별 분리 · 시드 보호
        </span>
      </div>

      {/* ── 관계 그래프 ── */}
      <div className="relation-graph-wrap">
        <svg viewBox="0 0 340 240" className="relation-graph" data-testid="relation-graph" role="img" aria-label={`${worldName} 캐릭터 관계 그래프`}>
          <defs>
            <marker id="rel-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(255,255,255,0.55)" />
            </marker>
          </defs>
          {data.relations.map((r) => {
            const a = positions.get(r.fromCharacterId);
            const b = positions.get(r.toCharacterId);
            if (!a || !b) return null;
            const reverse = pairs.has(`${r.toCharacterId}>${r.fromCharacterId}`);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.max(1, Math.hypot(dx, dy));
            const nx = -dy / len;
            const ny = dx / len;
            /* 양방향 관계는 살짝 휘어 겹치지 않게 */
            const curve = reverse ? (r.fromCharacterId < r.toCharacterId ? 1 : -1) * 18 : 0;
            const mx = (a.x + b.x) / 2 + nx * curve;
            const my = (a.y + b.y) / 2 + ny * curve;
            const color = r.badge?.color ?? '#A78BFA';
            const width = 1.2 + Math.max(0, r.intimacy) / 45;
            return (
              <g key={r.id} data-testid={`graph-edge-${r.id}`}>
                <path
                  d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={width}
                  strokeOpacity={0.82}
                  strokeDasharray={r.conflict >= 50 ? '5 4' : undefined}
                  markerEnd="url(#rel-arrow)"
                />
                <text x={mx} y={my - 4} textAnchor="middle" className="graph-edge-label" fill={color}>
                  {r.badge?.emoji ?? '🙂'} {r.badge?.label ?? '지인'}
                </text>
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = positions.get(n.id) ?? { x: 170, y: 120 };
            return (
              <g
                key={n.id}
                className="graph-node"
                data-testid={`graph-node-${n.id}`}
                onClick={() => onOpenCharacter?.(n.id)}
                style={{ cursor: onOpenCharacter ? 'pointer' : 'default' }}
              >
                <circle cx={p.x} cy={p.y} r={26} fill={`${n.color}33`} stroke={n.color} strokeWidth={2} />
                <text x={p.x} y={p.y + 4} textAnchor="middle" className="graph-node-initial" fill={n.color}>
                  {n.name.slice(0, 1)}
                </text>
                <text x={p.x} y={p.y + 41} textAnchor="middle" className="graph-node-name">
                  {n.name}
                </text>
                <text x={p.x} y={p.y + 54} textAnchor="middle" className="graph-node-secret">
                  🔒 비밀 {n.secretCount}
                </text>
              </g>
            );
          })}
        </svg>
        <p className="field-hint" style={{ marginTop: 4 }}>
          선 굵기 = 친밀도 · 선 색/배지 = 관계 상태 · 점선 = 갈등 50 이상 · 노드를 누르면 캐릭터 상세로 이동
        </p>
      </div>

      {/* ── 관계 카드 목록 ── */}
      <div className="relation-list" data-testid="relation-list">
        {data.relations.length === 0 && (
          <p className="field-hint">이 세계관에는 아직 캐릭터 간 관계가 없어요. 같은 세계관 캐릭터가 2명 이상이면 관계가 생성됩니다.</p>
        )}
        {data.relations.map((r) => {
          const isEditing = editingId === r.id;
          const badge = r.badge;
          return (
            <div className={cx('relation-card rel-panel-card', r.isOverride && 'overridden')} key={r.id} data-testid={`relation-item-${r.id}`}>
              <div className="relation-top">
                <div className="relation-names">
                  <span>{r.fromName ?? '?'}</span>
                  <span style={{ color: 'var(--faint)' }}>→</span>
                  <span>{r.toName ?? '?'}</span>
                </div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                  {badge && (
                    <span
                      className="badge"
                      data-testid={`relation-badge-${r.id}`}
                      style={{ background: `${badge.color}22`, color: badge.color, border: `1px solid ${badge.color}55` }}
                      title={badge.description}
                    >
                      {badge.emoji} {badge.label}
                    </span>
                  )}
                  {r.isOverride && <span className="badge badge-warn">내 오버라이드</span>}
                </div>
              </div>
              {!isEditing ? (
                <>
                  <div className="relation-type" style={{ marginTop: 4 }}>{r.relationType}</div>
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
                  {(r.recentEvents ?? []).length > 0 && (
                    <div className="relation-event-log">
                      {r.recentEvents!.map((ev) => (
                        <div className="relation-event-item" key={ev.id}>
                          <span className="re-delta">{deltaText(ev.deltaIntimacy, ev.deltaTrust, ev.deltaConflict)}</span>
                          <span className="re-summary">{ev.summary}</span>
                          <span className="re-time">{relativeTime(ev.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    <button className="mem-icon-btn" onClick={() => startEdit(r)} data-testid={`relation-edit-${r.id}`}>
                      ✏️ 관계 직접 편집
                    </button>
                    {r.isOverride && (
                      <button
                        className="mem-icon-btn"
                        onClick={() => void resetEdit(r)}
                        disabled={busyId === r.id}
                        data-testid={`relation-reset-${r.id}`}
                      >
                        ↩ 시드 기본값 복원
                      </button>
                    )}
                    {r.base && (
                      <span className="field-hint" style={{ alignSelf: 'center' }}>
                        시드 기본: 친밀도 {r.base.intimacy} · 신뢰 {r.base.trust} · 갈등 {r.base.conflict}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="relation-edit-form" data-testid={`relation-edit-form-${r.id}`}>
                  <div className="rel-edit-grid">
                    {(
                      [
                        ['intimacy', '친밀도', draft?.intimacy ?? r.intimacy],
                        ['trust', '신뢰', draft?.trust ?? r.trust],
                        ['conflict', '갈등', draft?.conflict ?? r.conflict],
                      ] as [keyof Draft & ('intimacy' | 'trust' | 'conflict'), string, number][]
                    ).map(([key, label, val]) => (
                      <label key={key} className="rel-edit-field">
                        <span>{label}</span>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          max={100}
                          value={val}
                          data-testid={`relation-input-${key}-${r.id}`}
                          onChange={(e) => setDraft((d) => ({ ...(d ?? draftOf(r)), [key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))}
                        />
                      </label>
                    ))}
                  </div>
                  <input
                    className="input"
                    value={draft?.relationType ?? r.relationType}
                    placeholder="관계 유형 (예: 절친 · 라이벌 · 연인 후보)"
                    data-testid={`relation-input-type-${r.id}`}
                    onChange={(e) => setDraft((d) => ({ ...(d ?? draftOf(r)), relationType: e.target.value }))}
                  />
                  <textarea
                    className="input"
                    rows={2}
                    value={draft?.summary ?? r.summary}
                    placeholder="관계 설명"
                    data-testid={`relation-input-summary-${r.id}`}
                    onChange={(e) => setDraft((d) => ({ ...(d ?? draftOf(r)), summary: e.target.value }))}
                  />
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => void saveEdit(r)}
                      disabled={busyId === r.id}
                      data-testid={`relation-save-${r.id}`}
                    >
                      {busyId === r.id ? '저장 중…' : '저장 (내 오버라이드)'}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setEditingId(null);
                        setDraft(null);
                      }}
                      data-testid={`relation-cancel-${r.id}`}
                    >
                      취소
                    </button>
                  </div>
                  <p className="field-hint" style={{ marginTop: 6 }}>
                    시드 기본값은 수정되지 않고 이 계정의 오버라이드로만 저장돼요. 다른 계정 관계와 섞이지 않습니다.
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ── 비밀 접근 제어 (Secret Gate) ── */}
      <div className="secret-gate-section" data-testid="secret-gate-panel">
        <div className="section-head" style={{ margin: '14px 0 8px' }}>
          <h3 className="section-title" style={{ fontSize: 14 }}>
            🔒 비밀 접근 제어 (Secret Gate)
          </h3>
          <span className="badge badge-danger" data-testid="secret-gate-summary">
            비밀 {data.secretGate.totalSecrets}건 · 차단 {data.secretGate.blockedBetweenCharacters}쌍
          </span>
        </div>
        <div className="secret-gate-chars">
          {data.secretGate.characters.map((c) => (
            <div className="sg-char" key={c.characterId} data-testid={`secret-gate-char-${c.characterId}`}>
              <b>{c.characterName}</b>
              <span>비밀 {c.secretCount}</span>
              <span className="sg-locked">🔒 잠김 {c.lockedCount}</span>
              <span>공유 {c.sharedCount}</span>
              <span>플레이어 공개 {c.revealedCount}</span>
            </div>
          ))}
        </div>

        <div className="secret-viewer-row">
          <label className="rel-edit-field">
            <span>비밀 소유 캐릭터</span>
            <select
              className="input"
              value={secretOwner}
              onChange={(e) => {
                setSecretOwner(e.target.value);
                setSecretViewer('');
              }}
              data-testid="secret-owner-select"
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
          <label className="rel-edit-field">
            <span>보는 시점 (다른 캐릭터 차단 확인)</span>
            <select
              className="input"
              value={secretViewer}
              onChange={(e) => setSecretViewer(e.target.value)}
              data-testid="secret-viewer-select"
            >
              <option value="">본인 (계정 관리자)</option>
              {nodes
                .filter((n) => n.id !== secretOwner)
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} 시점 (다른 캐릭터)
                  </option>
                ))}
            </select>
          </label>
        </div>

        {secretLoading ? (
          <div className="field-hint">비밀 목록 확인 중…</div>
        ) : secretData ? (
          <div className="secret-list" data-testid="secret-list">
            {secretData.secrets.length === 0 && <p className="field-hint">이 캐릭터가 보관한 비밀 기억이 없어요.</p>}
            {secretData.secrets.map((s) => (
              <div
                key={s.id}
                className={cx('secret-item', s.redacted && 'redacted')}
                data-testid={s.redacted ? 'secret-item-redacted' : `secret-item-${s.id}`}
              >
                <div className="si-top">
                  <span className="badge badge-danger">{s.label}</span>
                  {!secretData.isSelf && s.redacted && (
                    <span className="badge badge-soft" data-testid="secret-blocked-badge">
                      🔒 API·프롬프트 차단됨
                    </span>
                  )}
                  {!s.redacted && s.revealedToPlayer && (
                    <span className="badge badge-new">플레이어에게 공개됨</span>
                  )}
                  {s.sharedWith.length > 0 && (
                    <span className="badge badge-accent">
                      shared_with: {s.sharedWith.map((id) => nodeById.get(id)?.name ?? id).join(', ')}
                    </span>
                  )}
                </div>
                <div className="si-content" data-testid={s.redacted ? 'secret-redacted-content' : 'secret-content'}>
                  {s.redacted ? '🔒 비밀 (다른 캐릭터에게 차단됨) — 내용은 API 응답에서도 마스킹됩니다.' : s.content}
                </div>
                {secretData.isSelf && !s.redacted && (
                  <div className="secret-share-row">
                    <span className="field-hint">명시적 공유 허용(shared_with):</span>
                    {nodes
                      .filter((n) => n.id !== secretData.characterId)
                      .map((n) => {
                        const on = s.sharedWith.includes(n.id);
                        return (
                          <button
                            key={n.id}
                            className={cx('chip', on && 'active')}
                            onClick={() => void toggleShare(s.id, n.id, s.sharedWith)}
                            disabled={busyId === s.id}
                            data-testid={`secret-share-${s.id}-${n.id}`}
                          >
                            {on ? '🔓' : '🔒'} {n.name}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="field-hint">캐릭터를 선택하면 비밀 접근 상태를 확인할 수 있어요.</p>
        )}

        <div className="secret-reveal-log" data-testid="secret-reveal-log">
          <div className="section-head" style={{ margin: '12px 0 6px' }}>
            <h4 style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-2)' }}>🔓 비밀 공개 로그</h4>
            <span className="count">{data.secretGate.reveals.length}</span>
          </div>
          {data.secretGate.reveals.length === 0 ? (
            <p className="field-hint">
              아직 공개된 비밀이 없어요. 1:1 대화에서 신뢰도를 쌓고 "비밀 있어?"처럼 직접 물어보거나 키워드가 맞으면 "비밀이
              드러났어요!"와 함께 기록됩니다.
            </p>
          ) : (
            data.secretGate.reveals.map((r) => (
              <div className="secret-reveal-item" key={r.id} data-testid={`secret-reveal-item-${r.id}`}>
                <div className="sr-top">
                  <span className="badge badge-danger">비밀이 드러났어요!</span>
                  <span className="sr-who">
                    {r.ownerName ?? '?'} → {r.revealedToName ?? '플레이어'}
                  </span>
                  <span className="re-time">{relativeTime(r.createdAt)}</span>
                </div>
                <div className="sr-detail">{r.conditionDetail}</div>
                {r.memoryContent && <div className="sr-excerpt">“{r.memoryContent}”</div>}
              </div>
            ))
          )}
        </div>
        <p className="field-hint" style={{ marginTop: 8 }}>
          🔐 비밀 기억은 API 응답과 프롬프트 양쪽에서 차단되며, <b>shared_with</b> 허용 목록 또는 명시적 공개 이벤트로만 같은 세계관
          캐릭터에게 공유됩니다. 1:1 공개 조건: 직접 질문 + 신뢰도 45 이상 / 키워드 일치 + 신뢰도 50 이상.
        </p>
      </div>
    </div>
  );
}
