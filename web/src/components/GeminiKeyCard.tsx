import { useCallback, useEffect, useState } from 'react';
import { IconClose } from './icons';
import { cx } from '../utils';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_KEY_URL,
  GEMINI_MODELS,
  GEMINI_KEY_STORAGE,
  clearGeminiSettings,
  maskGeminiKey,
  notifyGeminiChanged,
  readGeminiSettings,
  saveGeminiSettings,
  subscribeGeminiChanged,
  testGeminiConnection,
} from '../gemini';

interface PanelProps {
  /** 연결 상태가 바뀔 때(저장 성공/삭제) 호출 — 상위에서 엔진 배지·대시보드를 새로고침 */
  onChanged?: (connected: boolean) => void;
  /** 성공/실패 결과를 토스트로도 띄워 줄 콜백 */
  onToast?: (message: string) => void;
}

type StatusKind = 'idle' | 'info' | 'ok' | 'error';
interface StatusState {
  kind: StatusKind;
  message: string;
}

function initialStatus(): StatusState {
  const s = readGeminiSettings();
  if (s.apiKey) return { kind: 'ok', message: `✅ Gemini 연결됨 (${s.model})` };
  return {
    kind: 'idle',
    message: '아직 연결되지 않았어요 — 무료 키를 넣으면 진짜 AI 대화로 바뀝니다.',
  };
}

/**
 * 14단계: 🔑 Gemini 무료 AI 연결 카드 (더보기 대시보드 최상단 + 엔진 배지 탭 모달 공용)
 * · 키는 이 기기 localStorage('ongi_gemini_api_key')에만 저장된다. (로그·백업·GitHub 미포함)
 * · 저장 전에 실제 Gemini API 로 연결 테스트를 한 번 호출하고, 성공했을 때만 저장한다.
 */
export function GeminiKeyPanel({ onChanged, onToast }: PanelProps) {
  const [saved, setSaved] = useState(() => readGeminiSettings());
  const [keyDraft, setKeyDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState(() => readGeminiSettings().model || DEFAULT_GEMINI_MODEL);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<StatusState>(initialStatus);

  useEffect(() => {
    /* 다른 곳(모달/카드)에서 바뀐 값이 있으면 다시 읽어 맞춘다 */
    const s = readGeminiSettings();
    setSaved(s);
    setModel(s.model);
    return subscribeGeminiChanged((connected) => {
      const next = readGeminiSettings();
      setSaved(next);
      setModel(next.model);
      if (!connected) setStatus({ kind: 'idle', message: 'Gemini 키가 삭제되어 온기 단독 엔진으로 돌아갔어요.' });
      else if (next.apiKey) setStatus({ kind: 'ok', message: `✅ Gemini 연결됨 (${next.model})` });
    });
  }, []);

  const refreshSaved = useCallback(() => {
    const s = readGeminiSettings();
    setSaved(s);
    return s;
  }, []);

  const saveAndTest = async () => {
    if (busy) return;
    const key = (keyDraft.trim() || saved.apiKey).trim();
    if (!key) {
      setStatus({ kind: 'error', message: '❌ API 키를 입력해 주세요.' });
      return;
    }
    setBusy(true);
    setStatus({ kind: 'info', message: `⏳ ${model} 연결을 확인하는 중…` });
    const result = await testGeminiConnection(key, model);
    if (result.ok) {
      const next = saveGeminiSettings(key, model);
      setSaved(next);
      setKeyDraft('');
      setShowKey(false);
      setStatus({ kind: 'ok', message: `✅ Gemini 연결됨 (${next.model})` });
      notifyGeminiChanged(true);
      onToast?.(`✅ Gemini 연결됨 (${next.model}) — 이제 대화가 진짜 AI로 생성됩니다`);
      onChanged?.(true);
    } else {
      setStatus({ kind: 'error', message: `❌ 연결 실패 — ${result.message}` });
      onToast?.('❌ Gemini 연결에 실패했어요 — 아래 오류 사유를 확인해 주세요');
      onChanged?.(false);
    }
    setBusy(false);
  };

  const removeKey = () => {
    if (busy) return;
    clearGeminiSettings();
    refreshSaved();
    setKeyDraft('');
    setShowKey(false);
    setStatus({ kind: 'idle', message: 'Gemini 키를 삭제했어요 — 온기 단독 엔진으로 돌아갑니다.' });
    notifyGeminiChanged(false);
    onToast?.('🔓 Gemini 키를 삭제했어요 — 온기 단독 엔진으로 돌아갑니다');
    onChanged?.(false);
  };

  const changeModel = (next: string) => {
    setModel(next);
    const cur = readGeminiSettings();
    if (cur.apiKey) {
      /* 저장된 키가 있으면 모델 선택을 즉시 반영 (대화부터 새 모델 사용) */
      saveGeminiSettings(cur.apiKey, next);
      refreshSaved();
      setStatus({ kind: 'info', message: `모델을 ${next}(으)로 바꿨어요 — '저장 및 연결 테스트'로 연결을 확인해 주세요.` });
      notifyGeminiChanged(true);
      onChanged?.(true);
    }
  };

  return (
    <div className="gemini-key-panel" data-testid="gemini-key-card">
      <div className="gemini-head">
        <div className="gemini-title">
          <span className="gemini-emoji" aria-hidden="true">
            🔑
          </span>
          <div>
            <h3>Gemini 무료 AI 연결</h3>
            <p>Google AI Studio 무료 키(AIza… 또는 신규 AQ. 포맷 모두 OK)를 넣으면 온기 대화가 진짜 Gemini AI로 바뀝니다.</p>
          </div>
        </div>
        <span
          className={cx('badge', saved.apiKey ? 'badge-new' : 'badge-soft')}
          data-testid="gemini-key-badge"
          data-connected={saved.apiKey ? '1' : '0'}
        >
          {saved.apiKey ? '🟢 연결됨' : '미연결'}
        </span>
      </div>

      <div className="gemini-key-row">
        <input
          className="input gemini-key-input"
          type={showKey ? 'text' : 'password'}
          value={keyDraft}
          onChange={(e) => setKeyDraft(e.target.value)}
          placeholder={saved.apiKey ? `저장됨: ${maskGeminiKey(saved.apiKey)} · 바꾸려면 새 키 입력` : 'Gemini API 키 붙여넣기 (AIza… 또는 AQ. 신규 키)'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="Gemini API 키"
          data-testid="gemini-key-input"
        />
        <button
          type="button"
          className="btn btn-ghost btn-sm gemini-show-btn"
          onClick={() => setShowKey((v) => !v)}
          aria-label={showKey ? 'API 키 숨기기' : 'API 키 보기'}
          aria-pressed={showKey}
          data-testid="gemini-key-toggle"
        >
          {showKey ? '🙈 숨기기' : '👁 보기'}
        </button>
      </div>

      <div className="gemini-model-row">
        <label className="field-label" htmlFor="gemini-model-select">
          모델 선택
        </label>
        <select
          id="gemini-model-select"
          className="input gemini-model-select"
          value={model}
          onChange={(e) => changeModel(e.target.value)}
          data-testid="gemini-model-select"
        >
          {GEMINI_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} — {m.note}
            </option>
          ))}
        </select>
      </div>

      <div className="gemini-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void saveAndTest()}
          disabled={busy}
          data-testid="gemini-key-save"
        >
          {busy ? '연결 테스트 중…' : '저장 및 연결 테스트'}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={removeKey}
          disabled={busy || !saved.apiKey}
          data-testid="gemini-key-delete"
        >
          삭제
        </button>
        <a
          className="gemini-key-link"
          href={GEMINI_KEY_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="gemini-key-link"
        >
          🔗 Google AI Studio 무료 키 발급 받기 ↗
        </a>
      </div>

      <div
        className={cx('gemini-status', `status-${status.kind}`)}
        data-testid="gemini-key-status"
        data-status={status.kind}
        role="status"
        aria-live="polite"
      >
        {status.message}
      </div>

      <p className="gemini-note" data-testid="gemini-key-privacy-note">
        🔒 키는 이 기기의 <code>localStorage</code>(<code>{GEMINI_KEY_STORAGE}</code>)에만 저장되며 서버·로그·백업 JSON·GitHub에는 절대 포함되지
        않아요. 키가 없거나 네트워크 오류·한도 초과(429) 때는 짧은 안내와 함께 온기 단독 엔진으로 자동으로 이어갑니다.
      </p>
    </div>
  );
}

interface ModalProps {
  onClose: () => void;
  onChanged?: (connected: boolean) => void;
}

/** 홈/채팅 헤더의 엔진 배지를 탭했을 때 열리는 간단 키 입력 모달 */
export function GeminiKeyModal({ onClose, onChanged }: ModalProps) {
  return (
    <div className="modal-backdrop gemini-backdrop" onClick={onClose} data-testid="gemini-key-modal">
      <div
        className="modal gemini-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Gemini 무료 AI 연결"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="btn-icon auth-close" onClick={onClose} aria-label="닫기" data-testid="gemini-modal-close">
          <IconClose size={16} />
        </button>
        <GeminiKeyPanel onChanged={onChanged} onToast={() => {}} />
      </div>
    </div>
  );
}
