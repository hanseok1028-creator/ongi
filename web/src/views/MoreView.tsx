import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIEngineKind,
  AIMeta,
  BackupPayload,
  EngineSimulationResponse,
  EngineStatusResponse,
  SafetySensitivity,
  SafetySummaryResponse,
  UsageResponse,
  World,
  WorldDetailResponse,
  WorldEvent,
} from '@ai-roleplay/shared';
import { SAFETY_CATEGORY_META, SAFETY_SENSITIVITY_META } from '@ai-roleplay/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { getPWAState, promptInstall, refreshPWAState, subscribePWA, type PWAState } from '../pwa';
import {
  IconCheck,
  IconClock,
  IconDownload,
  IconGlobe,
  IconPlus,
  IconRefresh,
  IconShield,
  IconUpload,
} from '../components/icons';
import { cx, formatDateTime, formatWorldTime, relativeTime, worldClockModeLabel } from '../utils';
import { RelationsPanel } from '../components/RelationsPanel';
import { GeminiKeyPanel } from '../components/GeminiKeyCard';

interface Props {
  worlds: World[];
  aiMeta: AIMeta | null;
  refreshWorlds: () => Promise<void>;
  onOpenCharacter: (id: string) => void;
  /** 14단계: Gemini 무료 키 연결/삭제 시 홈·채팅 엔진 배지도 갱신 */
  onGeminiChanged?: () => void;
}

const EVENT_META: Record<WorldEvent['type'], { emoji: string; label: string; cls: string }> = {
  proactive_message: { emoji: '💌', label: '선제 연락', cls: 'badge-new' },
  offline_event: { emoji: '🌙', label: '오프라인 사건', cls: 'badge-accent' },
  world_event: { emoji: '🌍', label: '세계 사건', cls: 'badge-soft' },
  schedule: { emoji: '📅', label: '일정', cls: 'badge-soft' },
  story: { emoji: '📖', label: '스토리', cls: 'badge-accent' },
  autonomous_event: { emoji: '✨', label: '자율 사건', cls: 'badge-accent' },
  secret_reveal: { emoji: '🔓', label: '비밀 공개', cls: 'badge-danger' },
};

export function MoreView({ worlds, aiMeta, refreshWorlds, onOpenCharacter, onGeminiChanged }: Props) {
  const { user, isGuest, openAuth, logout, refresh } = useAuth();
  const [slug, setSlug] = useState('academy');
  const [detail, setDetail] = useState<WorldDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [clockBusy, setClockBusy] = useState(false);
  const [relationsRefresh, setRelationsRefresh] = useState(0);

  const [newWorldName, setNewWorldName] = useState('');
  const [newWorldEmoji, setNewWorldEmoji] = useState('✨');
  const [creatingWorld, setCreatingWorld] = useState(false);

  const [backup, setBackup] = useState<{ payload: BackupPayload; summary: string } | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /* 10~12단계: AI 엔진/토큰 대시보드 · 안전 점검 · PWA 설치 상태 */
  const [engineStatus, setEngineStatus] = useState<EngineStatusResponse | null>(null);
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [safety, setSafety] = useState<SafetySummaryResponse | null>(null);
  const [dashLoading, setDashLoading] = useState(true);
  const [simResult, setSimResult] = useState<EngineSimulationResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [pwa, setPwa] = useState<PWAState>(getPWAState());
  const [pwaHelp, setPwaHelp] = useState(false);

  /* 계정 카드 상태 */
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  useEffect(() => {
    if (user) setNameDraft(user.displayName);
  }, [user]);

  /* 더보기 탭 진입 시 계정 통계(캐릭터·대화·기억·즐겨찾기)를 최신으로 갱신 */
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveDisplayName = async () => {
    const v = nameDraft.trim();
    setAccountError(null);
    if (v.length < 1) {
      setAccountError('닉네임을 입력해 주세요.');
      return;
    }
    if (v.length > 20) {
      setAccountError('닉네임은 20자 이하로 입력해 주세요.');
      return;
    }
    setSavingName(true);
    try {
      await api.updateMe({ displayName: v });
      await refresh();
      flash('닉네임을 저장했어요');
    } catch (e) {
      setAccountError((e as Error).message);
    } finally {
      setSavingName(false);
    }
  };

  const changePassword = async () => {
    setAccountError(null);
    if (curPw.length < 1 || newPw.length < 6) {
      setAccountError('새 비밀번호는 6자 이상이어야 합니다.');
      return;
    }
    setPwBusy(true);
    try {
      await api.changePassword({ currentPassword: curPw, newPassword: newPw });
      setCurPw('');
      setNewPw('');
      setPwOpen(false);
      flash('비밀번호를 변경했어요 (다른 기기 세션은 로그아웃됨)');
    } catch (e) {
      setAccountError((e as Error).message);
    } finally {
      setPwBusy(false);
    }
  };

  const downloadBackup = async () => {
    try {
      const blob = await api.downloadBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ongi-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      flash('내 계정 데이터 백업을 내려받았어요');
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
  };

  const loadDashboard = async () => {
    try {
      const [es, us, ss] = await Promise.all([api.engineStatus(), api.usage(), api.safetySummary()]);
      setEngineStatus(es);
      setUsage(us);
      setSafety(ss);
    } catch {
      /* 대시보드 조회 실패 시에도 나머지 화면은 동작 */
    } finally {
      setDashLoading(false);
    }
  };

  /* 더보기 진입 시 대시보드 + PWA 상태 갱신 */
  useEffect(() => {
    void loadDashboard();
    void refreshPWAState();
    const unsub = subscribePWA(() => setPwa(getPWAState()));
    const first = window.setTimeout(() => void refreshPWAState(), 900);
    const second = window.setTimeout(() => void refreshPWAState(), 2500);
    return () => {
      unsub();
      window.clearTimeout(first);
      window.clearTimeout(second);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const simulateEngine = async (engine: AIEngineKind) => {
    if (simBusy) return;
    setSimBusy(true);
    try {
      const res = await api.simulateEngine(engine);
      setSimResult(res);
      await loadDashboard();
      flash(res.message);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setSimBusy(false);
    }
  };

  const patchSafety = async (patch: { filterEnabled?: boolean; sensitivity?: SafetySensitivity }) => {
    if (safetyBusy) return;
    setSafetyBusy(true);
    try {
      await api.updateSafetySettings(patch);
      await loadDashboard();
      if (patch.filterEnabled !== undefined) flash(`안전 필터 ${patch.filterEnabled ? 'ON · 위험 입력을 차단합니다' : 'OFF · 필터를 잠시 껐습니다'}`);
      else if (patch.sensitivity) flash(`안전 필터 민감도: ${SAFETY_SENSITIVITY_META[patch.sensitivity].label}`);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setSafetyBusy(false);
    }
  };

  const unblock = async (id: string, name: string) => {
    try {
      await api.unblockCharacter(id);
      await loadDashboard();
      flash(`차단을 해제했어요: ${name}`);
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const installPWA = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') {
      flash('📱 홈 화면에 온기 앱을 설치했어요');
      void refreshPWAState();
    } else if (outcome === 'dismissed') {
      flash('앱 설치를 취소했어요. 언제든 다시 설치할 수 있어요.');
    } else {
      setPwaHelp(true);
      flash('브라우저 메뉴에서 "앱 설치" 또는 "홈 화면에 추가"를 선택하세요');
    }
  };

  useEffect(() => {
    if (worlds.length > 0 && !worlds.some((w) => w.slug === slug)) {
      setSlug(worlds.find((w) => w.slug === 'academy')?.slug ?? worlds[0].slug);
    }
  }, [worlds, slug]);

  const loadDetail = async (target: string) => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api.worldDetail(target));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail(slug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const changeClock = async (patch: { mode?: 'realtime' | 'fast' | 'paused' }) => {
    if (!detail) return;
    setClockBusy(true);
    try {
      const clock = await api.setClock(slug, patch);
      setDetail({ ...detail, clock });
      flash(`세계 시간 설정: ${worldClockModeLabel(clock)}`);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setClockBusy(false);
    }
  };

  const advance = async (hours: number) => {
    if (!detail) return;
    setClockBusy(true);
    try {
      /* 8단계: 사용자별 시계 진행 + 미접속 자율 사건·관계 변화·선제 연락 생성 */
      const res = await api.simulateOffline(slug, hours);
      await loadDetail(slug);
      setRelationsRefresh((n) => n + 1);
      flash(
        `세계 시간 +${hours}시간 · 자율 사건 ${res.generatedEvents}건 · 기억 ${res.generatedMemories}개 · 선제 연락 ${res.generatedProactive}건` +
          (res.relationUpdates.length > 0 ? ` · 관계 변화 ${res.relationUpdates.length}건` : ''),
      );
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setClockBusy(false);
    }
  };

  const ackEvent = async (ev: WorldEvent) => {
    try {
      const updated = await api.ackEvent(ev.id);
      setDetail((d) => (d ? { ...d, events: d.events.map((e) => (e.id === ev.id ? updated : e)) } : d));
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const createWorld = async () => {
    const name = newWorldName.trim();
    if (!name) {
      flash('세계관 이름을 입력해 주세요');
      return;
    }
    setCreatingWorld(true);
    try {
      const w = await api.createWorld({ name, emoji: newWorldEmoji || '✨' });
      await refreshWorlds();
      setSlug(w.slug);
      setNewWorldName('');
      flash(`새 세계관 '${w.name}'을(를) 만들었어요`);
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setCreatingWorld(false);
    }
  };

  const onPickBackup = async (file: File | null) => {
    setBackupError(null);
    setRestoreResult(null);
    setBackup(null);
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BackupPayload>;
      if (parsed.format !== 'ai-roleplay-backup' || !parsed.data) {
        throw new Error('온기 백업 JSON 파일이 아닙니다. (format: ai-roleplay-backup 필요)');
      }
      const d = parsed.data as unknown as Record<string, unknown[]>;
      const summary = Object.entries(d)
        .filter(([, v]) => Array.isArray(v))
        .map(([k, v]) => `${k} ${v.length}`)
        .join(' · ');
      setBackup({ payload: parsed as BackupPayload, summary });
    } catch (e) {
      setBackupError((e as Error).message);
    }
  };

  const runRestore = async () => {
    if (!backup) return;
    if (isGuest) {
      openAuth({ mode: 'login', message: '백업 복원은 로그인 후 이용할 수 있어요.' });
      return;
    }
    setRestoring(true);
    try {
      const res = await api.restoreBackup(backup.payload);
      setRestoreResult(
        `복원 완료 — ${Object.entries(res.restored)
          .filter(([, n]) => n > 0)
          .map(([k, n]) => `${k} ${n}개`)
          .join(', ')}`,
      );
      setBackup(null);
      if (fileRef.current) fileRef.current.value = '';
      await refreshWorlds();
      await loadDetail(slug);
      flash('백업을 복원했어요');
    } catch (e) {
      setBackupError((e as Error).message);
    } finally {
      setRestoring(false);
    }
  };

  const clockView = useMemo(() => (detail ? formatWorldTime(detail.clock.currentTime) : null), [detail]);
  const selectedWorld = worlds.find((w) => w.slug === slug);

  return (
    <div className="page page-with-nav" data-testid="more-view">
      <header className="home-top" style={{ paddingBottom: 14 }}>
        <div>
          <h1 className="page-title">세계관 &amp; 더보기</h1>
          <p className="page-sub">계정, 세계관, 혼합형 세계 시계, 백업을 관리하세요.</p>
        </div>
        <span className="engine-pill" data-testid="more-storage-pill">
          <span className="dot" />{' '}
          {__STANDALONE__ ? (aiMeta?.externalConnected ? '🟢 Gemini 연결됨 · 기기 내 저장' : '온기 단독 엔진 · 기기 내 저장') : 'SQLite 영구 저장'}
        </span>
      </header>

      {/* ── 내 계정 카드 (3단계) ── */}
      <div className="card account-card" data-testid="account-card">
        <div className="account-head">
          <div className={cx('account-avatar', isGuest && 'guest')}>{isGuest ? '👤' : (user?.displayName ?? '?').slice(0, 1).toUpperCase()}</div>
          <div className="account-id">
            <div className="account-name">
              {user?.displayName ?? '계정 확인 중…'}
              <span className={cx('badge', isGuest ? 'badge-soft' : 'badge-new')} data-testid="account-status">
                {isGuest ? '로컬 게스트' : '로그인됨'}
              </span>
            </div>
            <div className="account-handle">
              {isGuest ? '@local-user · 이 기기의 로컬 기본 계정' : `@${user?.username} · 30일 세션 토큰 유지`}
            </div>
          </div>
        </div>

        {user && (
          <div className="account-stats" data-testid="account-stats">
            {([
              ['내 캐릭터', user.stats.characters, 'characters'],
              ['공개 캐릭터', user.stats.publicCharacters, 'public'],
              ['대화', user.stats.conversations, 'conversations'],
              ['기억', user.stats.memories, 'memories'],
              ['즐겨찾기', user.stats.favorites, 'favorites'],
              ['커스텀 세계관', user.stats.worlds, 'worlds'],
            ] as [string, number, string][]).map(([label, value, key]) => (
              <div className="account-stat" key={key} data-testid={`acct-stat-${key}`}>
                <b>{value}</b>
                <span>{label}</span>
              </div>
            ))}
          </div>
        )}

        <div className="isolation-note" data-testid="isolation-note">
          🔐{' '}
          {isGuest
            ? '게스트 데이터는 로컬 계정(local-user)에만 저장되며, 회원가입·로그인한 다른 계정과 섞이지 않아요.'
            : '이 계정의 대화·메시지·기억·감정·즐겨찾기·비공개 캐릭터·커스텀 세계관은 다른 계정에 보이지 않아요.'}
        </div>

        {accountError && (
          <div className="error-banner" style={{ marginTop: 10, marginBottom: 0 }} data-testid="account-error">
            {accountError}
          </div>
        )}

        {isGuest ? (
          <div className="account-actions">
            <button className="btn btn-primary btn-sm" onClick={() => openAuth({ mode: 'register' })} data-testid="account-register-btn">
              회원가입
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => openAuth({ mode: 'login' })} data-testid="account-login-btn">
              로그인
            </button>
          </div>
        ) : (
          <div className="account-tools">
            <div className="account-row">
              <label className="field-label" htmlFor="account-displayname">
                닉네임
              </label>
              <div className="mini-form" style={{ marginBottom: 0 }}>
                <input
                  id="account-displayname"
                  className="input"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  maxLength={20}
                  data-testid="account-displayname-input"
                />
                <button className="btn btn-secondary btn-sm" onClick={() => void saveDisplayName()} disabled={savingName} data-testid="account-save-name">
                  {savingName ? '저장 중…' : '닉네임 저장'}
                </button>
              </div>
            </div>
            <button className="section-link" style={{ marginTop: 6 }} onClick={() => setPwOpen((v) => !v)} data-testid="account-pw-toggle">
              {pwOpen ? '비밀번호 변경 닫기' : '비밀번호 변경'}
            </button>
            {pwOpen && (
              <div className="account-pw-box">
                <input
                  className="input"
                  type="password"
                  placeholder="현재 비밀번호"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  autoComplete="current-password"
                  data-testid="account-cur-pw"
                />
                <input
                  className="input"
                  type="password"
                  placeholder="새 비밀번호 (6자 이상)"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  autoComplete="new-password"
                  data-testid="account-new-pw"
                />
                <button className="btn btn-primary btn-sm" onClick={() => void changePassword()} disabled={pwBusy} data-testid="account-change-pw">
                  {pwBusy ? '변경 중…' : '비밀번호 변경'}
                </button>
              </div>
            )}
            <div className="account-actions">
              <button className="btn btn-secondary btn-sm" onClick={() => void logout()} data-testid="account-logout">
                로그아웃
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void logout();
                  openAuth({ mode: 'login', message: '다른 계정으로 로그인해 주세요.' });
                }}
                data-testid="account-switch"
              >
                계정 전환
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="section-head" style={{ marginTop: 4 }}>
        <h2 className="section-title">
          <IconGlobe size={17} style={{ color: '#93c5fd' }} /> 세계관 선택 <span className="count">{worlds.length}</span>
        </h2>
        <span className="section-link">기억 섞임 방지 world_id 격리</span>
      </div>
      <div className="world-grid" data-testid="world-grid">
        {worlds.map((w) => (
          <button
            key={w.slug}
            className={cx('world-tile', w.slug === slug && 'active')}
            style={{ ['--wa' as string]: w.accent }}
            onClick={() => setSlug(w.slug)}
            data-testid={`world-tile-${w.slug}`}
          >
            <span className="wt-emoji">{w.emoji}</span>
            <span className="wt-name">{w.name}</span>
            <span className="wt-tag">{w.tagline}</span>
            <span className="wt-count">캐릭터 {w.characterCount ?? 0}명</span>
          </button>
        ))}
      </div>

      <div className="mini-form" style={{ marginBottom: 18 }}>
        <input
          className="input"
          value={newWorldEmoji}
          onChange={(e) => setNewWorldEmoji(e.target.value.slice(0, 2))}
          style={{ flex: '0 0 54px', textAlign: 'center', padding: 10 }}
          aria-label="새 세계관 이모지"
        />
        <input
          className="input"
          value={newWorldName}
          onChange={(e) => setNewWorldName(e.target.value)}
          placeholder="새 세계관 이름 (예: 마법학교)"
          data-testid="new-world-name"
        />
        <button className="btn btn-secondary btn-sm" onClick={() => void createWorld()} disabled={creatingWorld} data-testid="create-world">
          <IconPlus size={14} /> 세계관 추가
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {loading || !detail || !selectedWorld ? (
        <div className="loading-block">
          <div className="spinner" /> 세계관 불러오는 중…
        </div>
      ) : (
        <>
          <div className="card" style={{ ['--wa' as string]: selectedWorld.accent }}>
            <div className="world-panel-head">
              <div className="wp-emoji">{selectedWorld.emoji}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2>{selectedWorld.name}</h2>
                <p>
                  {selectedWorld.tagline} — {selectedWorld.description}
                </p>
              </div>
            </div>
            <div className="chip-row no-scrollbar" style={{ paddingTop: 4 }}>
              {detail.characters.map((c) => (
                <button key={c.id} className="chip" onClick={() => onOpenCharacter(c.id)}>
                  {c.name} · {c.memoryCounts?.total ?? 0} 기억
                </button>
              ))}
              {detail.characters.length === 0 && <span className="field-hint">이 세계관에는 아직 캐릭터가 없어요.</span>}
            </div>
          </div>

          <div className="card" style={{ marginTop: 12 }} data-testid="clock-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                <IconClock size={17} style={{ color: '#7dd3fc' }} /> 혼합형 세계 시계
              </h2>
              <span className="badge badge-accent">{worldClockModeLabel(detail.clock)}</span>
            </div>
            <div className="clock-display">
              <span className="clock-time">{clockView?.time}</span>
              <span className="clock-date">
                {clockView?.date} {clockView?.weekday}
              </span>
            </div>
            <div className="clock-mode-row">
              <div className="segmented" role="tablist" aria-label="시간 모드">
                {(
                  [
                    ['realtime', '실시간 ×1'],
                    ['fast', '가속 ×60'],
                    ['paused', '정지'],
                  ] as ['realtime' | 'fast' | 'paused', string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    className={cx(detail.clock.mode === mode && 'active')}
                    onClick={() => void changeClock({ mode })}
                    disabled={clockBusy}
                    data-testid={`clock-mode-${mode}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="advance-btns">
                <button className="mem-icon-btn" onClick={() => void advance(1)} disabled={clockBusy} data-testid="advance-1h">
                  +1시간
                </button>
                <button className="mem-icon-btn" onClick={() => void advance(6)} disabled={clockBusy} data-testid="advance-6h">
                  +6시간
                </button>
                <button className="mem-icon-btn" onClick={() => void advance(24)} disabled={clockBusy} data-testid="advance-24h">
                  +하루 시뮬레이션
                </button>
              </div>
            </div>
            <p className="field-hint" style={{ marginTop: 10 }}>
              실시간은 실제 시간과 1:1, 가속 ×60은 실제 1분이 세계 1시간으로 흐릅니다. 정지 상태에서는 선제 연락이 발생하지 않아요.
              <b> 이 시계는 내 계정(user_id) 전용으로 격리</b>되어 다른 사용자의 시간·사건과 섞이지 않습니다. +시간 버튼을 누르면 일정·장소·기분과
              선제 연락, 자율 사건이 함께 바뀝니다.
              <br />
              마지막으로 확인한 시각: {formatDateTime(detail.clock.lastTickAt)}
            </p>
          </div>

          <div className="card" style={{ marginTop: 12 }} data-testid="events-card">
            <div className="section-head" style={{ margin: '0 0 10px' }}>
              <h2 className="section-title">
                🌙 오프라인 사건 로그 <span className="count">{detail.events.length}</span>
              </h2>
              <button className="section-link" onClick={() => void loadDetail(slug)}>
                <IconRefresh size={12} style={{ verticalAlign: -1 }} /> 새로고침
              </button>
            </div>
            {detail.events.length === 0 ? (
              <p className="field-hint">아직 기록된 사건이 없어요. 시간을 진행해 보세요.</p>
            ) : (
              <div className="event-list">
                {detail.events.map((ev) => {
                  const meta = EVENT_META[ev.type] ?? EVENT_META.world_event;
                  const ch = detail.characters.find((c) => c.id === ev.characterId);
                  return (
                    <div key={ev.id} className={cx('event-item', !ev.acknowledged && 'unack')}>
                      <div className="event-icon">{meta.emoji}</div>
                      <div className="event-body">
                        <div className="event-top">
                          <span className={cx('badge', meta.cls)}>{meta.label}</span>
                          {ch && (
                            <span className="badge badge-soft" style={{ color: ch.color }}>
                              {ch.name}
                            </span>
                          )}
                          <span className="event-title">{ev.title}</span>
                          <span className="event-time" title={formatDateTime(ev.occurredAt)}>
                            {relativeTime(ev.occurredAt)}
                          </span>
                        </div>
                        {ev.description && <div className="event-desc">{ev.description}</div>}
                        {!ev.acknowledged && (
                          <button className="mem-icon-btn" style={{ marginTop: 7 }} onClick={() => void ackEvent(ev)}>
                            <IconCheck size={12} /> 확인
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 7단계: 관계 그래프 · 직접 편집(시드 보호 + 사용자 오버라이드) · 비밀 접근 제어(Secret Gate) */}
          <RelationsPanel
            slug={slug}
            worldName={selectedWorld.name}
            onToast={flash}
            refreshKey={relationsRefresh}
            onOpenCharacter={onOpenCharacter}
          />

          {detail.schedules.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="section-head" style={{ margin: '0 0 10px' }}>
                <h2 className="section-title">
                  📅 캐릭터 일정 <span className="count">{detail.schedules.length}</span>
                </h2>
              </div>
              <div className="schedule-list">
                {detail.schedules.slice(0, 14).map((s) => (
                  <div className="schedule-item" key={s.id}>
                    <span className="sch-time">
                      {s.timeStart} – {s.timeEnd}
                    </span>
                    <span className="sch-who">{s.characterName}</span>
                    <span className="sch-act">{s.activity}</span>
                    <span className="sch-loc">{s.location}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail.stories.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="section-head" style={{ margin: '0 0 10px' }}>
                <h2 className="section-title">
                  📖 스토리 아크 <span className="count">{detail.stories.length}</span>
                </h2>
              </div>
              <div style={{ display: 'grid', gap: 10 }}>
                {detail.stories.map((s) => (
                  <div className="story-card" key={s.id}>
                    <div className="story-head">
                      <div className="story-title">
                        {s.title} <span style={{ color: 'var(--muted)', fontWeight: 600, fontSize: 12 }}>· {s.characterName}</span>
                      </div>
                      <span className="badge badge-accent">
                        {s.status === 'completed' ? '완결' : `진행 ${s.currentChapter}장`}
                      </span>
                    </div>
                    <p className="story-premise">{s.premise}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="card" style={{ marginTop: 20 }} data-testid="backup-card">
        <div className="section-head" style={{ margin: '0 0 10px' }}>
          <h2 className="section-title">
            <IconShield size={17} style={{ color: '#86efac' }} /> 데이터 백업 / 복원
          </h2>
          <span className="badge badge-soft">JSON · 내 계정 데이터만</span>
        </div>
        <p className="field-hint" style={{ marginBottom: 12 }}>
          현재 계정이 소유한 캐릭터·기억·감정·대화·즐겨찾기·커스텀 세계관만 내려받고, 복원 시에도 이 계정의 데이터만 교체합니다. 다른 계정의
          데이터는 건드리지 않아요. (복원은 로그인 후 이용 가능)
        </p>
        <div className="backup-row">
          <button className="btn btn-secondary" onClick={() => void downloadBackup()} data-testid="backup-download">
            <IconDownload size={16} /> JSON 백업 내려받기
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => {
              if (isGuest) {
                openAuth({ mode: 'login', message: '백업 복원은 로그인 후 이용할 수 있어요.' });
                return;
              }
              fileRef.current?.click();
            }}
            data-testid="backup-pick"
          >
            <IconUpload size={16} /> 백업 파일 선택…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            data-testid="backup-file"
            onChange={(e) => void onPickBackup(e.target.files?.[0] ?? null)}
          />
        </div>
        {backupError && (
          <div className="error-banner" style={{ marginTop: 10, marginBottom: 0 }}>
            {backupError}
          </div>
        )}
        {backup && (
          <div className="backup-preview">
            <strong>복원 대기 중</strong> — {formatDateTime(backup.payload.exportedAt)} 백업
            <div style={{ marginTop: 4, fontSize: 11.5 }}>{backup.summary}</div>
            <div style={{ marginTop: 4, fontSize: 11.5, color: '#fcd77a' }}>
              ⚠ 복원을 실행하면 현재 데이터가 이 백업 내용으로 교체됩니다.
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="btn btn-primary btn-sm" onClick={() => void runRestore()} disabled={restoring} data-testid="backup-restore-run">
                {restoring ? '복원 중…' : '복원 실행'}
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setBackup(null);
                  if (fileRef.current) fileRef.current.value = '';
                }}
              >
                취소
              </button>
            </div>
          </div>
        )}
        {restoreResult && (
          <div className="backup-preview" data-testid="restore-result">
            ✅ {restoreResult}
          </div>
        )}
      </div>

      {/* ── 10단계: AI 엔진 & 토큰 대시보드 ── */}
      <div className="card" style={{ marginTop: 12 }} data-testid="engine-card">
        <div className="section-head" style={{ margin: '0 0 10px' }}>
          <h2 className="section-title">⚡ AI 엔진 &amp; 토큰 대시보드</h2>
          <button className="section-link" onClick={() => void loadDashboard()} data-testid="dashboard-refresh">
            <IconRefresh size={12} style={{ verticalAlign: -1 }} /> 새로고침
          </button>
        </div>
        <div data-testid="engine-dashboard">
          {/* 14단계: 🔑 Gemini 무료 AI 연결 카드 — AI 엔진 & 토큰 대시보드 최상단 */}
          {__STANDALONE__ && (
            <GeminiKeyPanel
              onChanged={() => {
                void loadDashboard();
                onGeminiChanged?.();
              }}
              onToast={flash}
            />
          )}
          <div className={cx('engine-info', engineStatus?.apiKeyConfigured ? 'external' : undefined)}>
            <div className="ei-icon">⚡</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h4 data-testid="active-engine-label">
                현재 엔진 — {engineStatus?.activeEngineLabel ?? aiMeta?.engineLabel ?? '확인 중'}
              </h4>
              {__STANDALONE__ && (
                <div className="upload-msg" data-testid="standalone-engine-badge" style={{ marginBottom: 6 }}>
                  {aiMeta?.externalConnected
                    ? `🟢 Gemini 연결됨 (${aiMeta.model}) — 이 기기에 저장한 무료 키로 브라우저에서 직접 Gemini API를 호출하며, 실패 시 온기 단독 엔진으로 자동 폴백합니다.`
                    : '✅ 온기 단독 엔진 · 기기 내 저장 — 서버 없이 이 기기에서 바로 동작하며 모든 데이터는 이 기기의 IndexedDB에만 저장됩니다.'}
                </div>
              )}
              <p>{engineStatus?.engine?.notice ?? aiMeta?.notice ?? '서버 상태를 확인하고 있어요.'}</p>
              {engineStatus?.model && (
                <p>
                  사용 모델: <b style={{ color: 'var(--text-2)' }}>{engineStatus.model}</b>
                </p>
              )}
              <p style={{ marginTop: 6 }} data-testid="provider-setting">
                {__STANDALONE__ ? '단독 설정' : '서버 설정'}: <code>{__STANDALONE__ ? 'STANDALONE' : 'AI_PROVIDER'}</code> = <b>{engineStatus?.providerSetting ?? '-'}</b> · API 키 설정 여부:{' '}
                <b data-testid="api-key-configured">{engineStatus?.apiKeyConfigured ? '설정됨' : '미설정'}</b>
              </p>
            </div>
          </div>

          {/* .env 키 설정 상태는 boolean 만 표시 — 실제 값은 절대 응답·화면에 나오지 않는다 */}
          <div className="env-key-chips" data-testid="env-key-status">
            {Object.entries(engineStatus?.envKeys ?? {}).map(([k, v]) => (
              <span key={k} className={cx('env-key-chip', v && 'on')} data-testid={`env-key-${k}`} data-set={v ? '1' : '0'}>
                {v ? '✅' : '⛔'} {k} {v ? '설정됨' : '미설정'}
              </span>
            ))}
          </div>

          <div className="provider-grid" data-testid="provider-grid">
            {(engineStatus?.providers ?? []).map((p) => (
              <div key={p.id} className={cx('provider-chip', p.active && 'active', p.external && !p.keyConfigured && 'off')} data-testid={`provider-${p.id}`}>
                <div className="pc-head">
                  <b>{p.label}</b>
                  {p.active && <span className="badge badge-new">사용 중</span>}
                  {p.external && (
                    <span className={cx('badge', p.keyConfigured ? 'badge-accent' : 'badge-soft')}>{p.keyConfigured ? '키 설정됨' : '키 미설정'}</span>
                  )}
                </div>
                <div className="pc-note">{p.note}</div>
                {p.external && (
                  <div className="pc-meta">
                    모델 {p.model} · {p.keyEnv}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="usage-summary" data-testid="usage-summary">
            <div className="usage-stat">
              <b data-testid="usage-today-turns">{usage?.today.turns ?? 0}</b>
              <span>오늘 턴</span>
            </div>
            <div className="usage-stat">
              <b data-testid="usage-today-tokens">{(usage?.today.totalTokens ?? 0).toLocaleString()}</b>
              <span>오늘 토큰</span>
            </div>
            <div className="usage-stat">
              <b data-testid="usage-total-tokens">{(usage?.totals.totalTokens ?? 0).toLocaleString()}</b>
              <span>누적 토큰 · {usage?.totals.turns ?? 0}턴</span>
            </div>
            <div className="usage-stat">
              <b data-testid="usage-total-cost">{(usage?.totals.estimatedCostKrw ?? 0).toLocaleString()}원</b>
              <span>누적 추정 비용 (${(usage?.totals.estimatedCostUsd ?? 0).toFixed(4)})</span>
            </div>
          </div>

          {usage && (
            <div className="usage-bars" data-testid="usage-daily">
              {usage.daily.map((d) => {
                const max = Math.max(1, ...usage.daily.map((x) => x.totalTokens));
                return (
                  <div key={d.date} className="usage-bar-col" title={`${d.date} · ${d.turns}턴 · ${d.totalTokens}토큰`}>
                    <div className="usage-bar-track">
                      <div className="usage-bar-fill" style={{ height: `${Math.max(4, Math.round((d.totalTokens / max) * 100))}%` }} />
                    </div>
                    <span>{d.date.slice(8)}</span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="sim-section" data-testid="engine-simulation">
            <div className="sim-title">🔄 로컬 엔진 ↔ 외부 LLM 전환 시뮬레이션</div>
            <div className="sim-btns" role="group" aria-label="전환 시뮬레이션">
              {(
                [
                  ['local', '로컬 엔진'],
                  ['openai', 'OpenAI'],
                  ['anthropic', 'Anthropic'],
                  ['gemini', 'Gemini'],
                ] as [AIEngineKind, string][]
              ).map(([id, label]) => (
                <button key={id} className="seg-btn" onClick={() => void simulateEngine(id)} disabled={simBusy} data-testid={`sim-engine-${id}`}>
                  {label}
                </button>
              ))}
            </div>
            {simResult && (
              <div className="sim-result" data-testid="sim-result" data-applied={simResult.applied ? '1' : '0'}>
                <div className="sim-msg">{simResult.message}</div>
                <div className="sim-compare">
                  {simResult.comparison.map((c) => (
                    <div key={c.engine} className={cx('sim-row', c.engine === simResult.activeEngine && 'active')}>
                      <b>{c.label}</b>
                      <span>{c.engine === 'local' ? '무료 (0원)' : `턴당 약 $${c.estimatedCostPerTurnUsd.toFixed(4)} (${Math.round(c.estimatedCostPerTurnUsd * 1400)}원 추정)`}</span>
                      <small>{c.speedNote} · {c.qualityNote}</small>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <p className="field-hint" style={{ marginTop: 8 }}>
              {engineStatus?.simulation?.configHint ?? '외부 LLM은 서버 .env 에 키를 설정해야 활성화됩니다.'}{' '}
              {__STANDALONE__ ? '' : '키가 없을 때는 안전하게 로컬 메모리 엔진을 유지합니다.'}
            </p>
          </div>

          <div className="usage-logs-head">
            <b>턴별 사용량 로그</b>
            <span className="badge badge-soft" data-testid="usage-log-count">{usage?.logs.length ?? 0}건</span>
          </div>
          <div className="usage-logs" data-testid="usage-logs">
            {usage && usage.logs.length === 0 && <p className="field-hint">아직 기록된 사용량이 없어요. 대화나 스토리 분기를 진행하면 여기에 기록됩니다.</p>}
            {(usage?.logs ?? []).slice(0, 12).map((l) => (
              <div key={l.id} className="usage-log-row" data-testid="usage-log-row" data-engine={l.engine} data-kind={l.kind}>
                <span className="ul-kind">{{
                  reply: '응답',
                  regenerate: '재생성',
                  summary: '요약',
                  proactive: '선제 연락',
                  draft: '초안',
                  group_reply: '단체',
                  story_choice: '스토리',
                }[l.kind] ?? l.kind}</span>
                <span className={cx('ul-engine', l.engine === 'local' ? 'local' : 'external')}>{l.engine === 'local' ? '로컬' : l.engine}</span>
                <span className="ul-tokens">{l.totalTokens.toLocaleString()} tok</span>
                <span className="ul-cost">{l.estimatedCostKrw > 0 ? `${l.estimatedCostKrw}원` : '무료'}</span>
                <span className="ul-time">{relativeTime(l.createdAt)}</span>
              </div>
            ))}
          </div>
          <p className="field-hint" style={{ marginTop: 8 }}>
            🔐 {engineStatus?.keyPolicy ?? '외부 AI API 키는 서버 .env 에만 저장되며 프론트엔드에는 절대 노출되지 않습니다.'} {usage?.pricingNotice ?? ''}
          </p>
        </div>
      </div>

      {/* ── 11단계: 안전 · 신고 · 차단 점검 (내 계정 기준) ── */}
      <div className="card" style={{ marginTop: 12 }} data-testid="safety-card">
        <div className="section-head" style={{ margin: '0 0 10px' }}>
          <h2 className="section-title">🛡️ 안전 · 신고 · 차단 점검</h2>
          <span className="badge badge-soft">내 계정 기준 요약</span>
        </div>
        <div data-testid="safety-panel">
          <div className="safety-toggle-row">
            <div>
              <b>콘텐츠 안전 필터</b>
              <div className="field-hint">위험·자해·폭력·불법 입력을 감지하면 역할극을 멈추고 안전 안내를 보여줍니다.</div>
            </div>
            <button
              className={cx('safety-toggle', safety?.settings.filterEnabled && 'on')}
              onClick={() => void patchSafety({ filterEnabled: !(safety?.settings.filterEnabled ?? true) })}
              disabled={safetyBusy || dashLoading}
              data-testid="safety-filter-toggle"
              aria-pressed={!!safety?.settings.filterEnabled}
            >
              {safety?.settings.filterEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className="sensitivity-row" role="group" aria-label="안전 필터 민감도">
            {(Object.keys(SAFETY_SENSITIVITY_META) as SafetySensitivity[]).map((k) => (
              <button
                key={k}
                className={cx('seg-btn', safety?.settings.sensitivity === k && 'active')}
                onClick={() => void patchSafety({ sensitivity: k })}
                disabled={safetyBusy || dashLoading}
                data-testid={`safety-sens-${k}`}
                title={SAFETY_SENSITIVITY_META[k].description}
              >
                {SAFETY_SENSITIVITY_META[k].label}
              </button>
            ))}
          </div>

          <div className="safety-stats" data-testid="safety-stats">
            <div className="usage-stat">
              <b data-testid="safety-stat-reports">{safety?.reports.total ?? 0}</b>
              <span>내 신고</span>
            </div>
            <div className="usage-stat">
              <b data-testid="safety-stat-blocked">{safety?.blocked.total ?? 0}</b>
              <span>차단한 캐릭터</span>
            </div>
            <div className="usage-stat">
              <b data-testid="safety-stat-logs">{safety?.filterLogs.total ?? 0}</b>
              <span>필터 작동 로그</span>
            </div>
          </div>

          <div className="safety-subhead">필터 작동 로그</div>
          <div className="safety-list" data-testid="safety-logs">
            {safety && safety.filterLogs.recent.length === 0 && (
              <p className="field-hint">아직 필터가 차단한 입력이 없어요.</p>
            )}
            {(safety?.filterLogs.recent ?? []).map((l) => (
              <div key={l.id} className="safety-log-row" data-testid="safety-log-row" data-category={l.category}>
                <span className="sl-cat" style={{ color: '#fda4af' }}>
                  {SAFETY_CATEGORY_META[l.category]?.emoji ?? '⚠️'} {l.categoryLabel}
                </span>
                <span className="badge badge-danger">{l.action === 'blocked' ? '차단' : l.action}</span>
                <span className="sl-kw">키워드: {l.matchedKeyword}</span>
                <span className="sl-excerpt">{l.excerpt}</span>
                <span className="ul-time">{relativeTime(l.createdAt)}</span>
              </div>
            ))}
          </div>

          <div className="safety-subhead">내 신고 내역</div>
          <div className="safety-list" data-testid="my-reports">
            {safety && safety.reports.items.length === 0 && (
              <p className="field-hint">접수한 신고가 없어요. 캐릭터 상세 화면에서 🚩 신고할 수 있습니다.</p>
            )}
            {(safety?.reports.items ?? []).map((r) => (
              <div key={r.id} className="safety-log-row" data-testid="report-row">
                <span className="sl-cat">🚩 {r.characterName ?? r.characterId}</span>
                <span className="badge badge-soft">{r.reasonLabel}</span>
                {r.detail && <span className="sl-excerpt">{r.detail}</span>}
                <span className="ul-time">{relativeTime(r.createdAt)}</span>
              </div>
            ))}
          </div>

          <div className="safety-subhead">차단한 캐릭터</div>
          <div className="safety-list" data-testid="blocked-list">
            {safety && safety.blocked.items.length === 0 && (
              <p className="field-hint">차단한 캐릭터가 없어요. 캐릭터 상세 화면에서 🚫 차단할 수 있습니다.</p>
            )}
            {(safety?.blocked.items ?? []).map((b) => (
              <div key={b.characterId} className="blocked-row" data-testid={`blocked-row-${b.characterId}`}>
                <span className="blocked-name">
                  🚫 <b>{b.name}</b> <small>{b.worldName ?? ''} · {relativeTime(b.blockedAt)} 차단</small>
                </span>
                <button className="btn btn-secondary btn-sm" onClick={() => void unblock(b.characterId, b.name)} data-testid={`unblock-${b.characterId}`}>
                  차단 해제
                </button>
              </div>
            ))}
          </div>

          {safety && safety.settingsHistory.length > 0 && (
            <>
              <div className="safety-subhead">필터 설정 변경 기록</div>
              <div className="safety-history" data-testid="safety-history">
                {safety.settingsHistory.slice(0, 6).map((h) => (
                  <div key={h.id} className="safety-history-row">
                    <span>필터 {h.filterEnabled ? 'ON' : 'OFF'} · 민감도 {SAFETY_SENSITIVITY_META[h.sensitivity]?.label ?? h.sensitivity}</span>
                    <span className="ul-time">{relativeTime(h.changedAt)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── 12단계: PWA 홈 화면 앱 설치 안내 카드 ── */}
      <div className="card pwa-card" style={{ marginTop: 12 }} data-testid="pwa-install-card">
        <div className="section-head" style={{ margin: '0 0 10px' }}>
          <h2 className="section-title">📱 홈 화면 앱 설치 (PWA)</h2>
          <span className={cx('badge', pwa.swRegistered ? 'badge-new' : 'badge-soft')} data-testid="pwa-sw-badge">
            {pwa.swRegistered ? '서비스 워커 등록됨' : '서비스 워커 대기'}
          </span>
        </div>
        <div className="pwa-status" data-testid="pwa-status">
          <span>⚡ 오프라인 앱 셸 캐시 {pwa.swRegistered ? '준비됨' : '준비 중'}</span>
          <span>📄 manifest <code>{pwa.manifestHref ?? '/manifest.webmanifest'}</code></span>
          <span>🖼️ 아이콘 192×192 · 512×512 PNG</span>
          <span>{pwa.standalone ? '📲 앱(standalone)으로 실행 중' : '🌐 브라우저에서 실행 중'}</span>
        </div>
        <div className="pwa-actions">
          <button className="btn btn-primary" onClick={() => void installPWA()} data-testid="pwa-install-btn" disabled={pwa.standalone}>
            {pwa.standalone ? '이미 앱으로 실행 중' : pwa.promptAvailable ? '📲 홈 화면에 앱 설치' : '📲 홈 화면에 추가하는 방법'}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => { setPwaHelp((v) => !v); void refreshPWAState(); }} data-testid="pwa-help-toggle">
            {pwaHelp ? '안내 닫기' : '설치 안내 보기'}
          </button>
        </div>
        {(pwaHelp || !pwa.promptAvailable) && (
          <ol className="pwa-steps" data-testid="pwa-steps">
            <li>
              <b>Android Chrome</b>: 주소창 오른쪽 ⋮ 메뉴 → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>
            </li>
            <li>
              <b>iPhone Safari</b>: 공유 버튼 → <b>홈 화면에 추가</b>
            </li>
            <li>
              설치하면 주소창 없이 전체 화면 앱처럼 열리고, 앱 셸이 오프라인 캐시됩니다.{' '}
              {__STANDALONE__ ? '대화·기억은 이 기기(IndexedDB)에 저장됩니다.' : '대화·기억은 서버 SQLite에 저장됩니다.'}
            </li>
          </ol>
        )}
      </div>

      <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--faint)', marginTop: 22, lineHeight: 1.7 }}>
        온기 v0.4.0 · 9단계 스토리 분기·멀티 엔딩·감정 음성 + 10단계 엔진/토큰 대시보드 + 11단계 안전·신고·차단 + 12단계 PWA·배포 패키지
        {__STANDALONE__ && (
          <>
            {' '}
            · 13단계 폰 단독 앱(APK+PWA)
          </>
        )}
        <br />
        아키텍처 문서: docs/ARCHITECTURE.md · 배포: docs/DEPLOYMENT.md · 데이터: {__STANDALONE__ ? '기기 IndexedDB (SQLite WASM)' : 'server/data/roleplay.db (SQLite)'}
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
