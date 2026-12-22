import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { IconClose, IconShield, IconSparkle } from './icons';
import { cx } from '../utils';

interface Props {
  initialMode?: 'login' | 'register';
  message?: string;
  onClose: () => void;
  onSuccess: (token: string) => void;
}

export function AuthModal({ initialMode = 'login', message, onClose, onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const t = window.setTimeout(() => userRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
  };

  const submit = async () => {
    const u = username.trim().toLowerCase();
    setError(null);
    if (!/^[a-z0-9_]{3,20}$/.test(u)) {
      setError('아이디는 영문 소문자/숫자/밑줄 3~20자로 입력해 주세요.');
      return;
    }
    if (password.length < 6) {
      setError('비밀번호는 6자 이상이어야 합니다.');
      return;
    }
    if (mode === 'register') {
      if (displayName.trim().length > 20) {
        setError('닉네임은 20자 이하로 입력해 주세요.');
        return;
      }
      if (password !== confirm) {
        setError('비밀번호 확인이 일치하지 않습니다.');
        return;
      }
    }
    setBusy(true);
    try {
      const res =
        mode === 'register'
          ? await api.register({ username: u, password, displayName: displayName.trim() || undefined })
          : await api.login({ username: u, password });
      onSuccess(res.token);
    } catch (e) {
      if (e instanceof ApiError) setError(e.message);
      else setError('요청에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop auth-backdrop" onClick={onClose} data-testid="auth-modal">
      <div className="modal auth-modal" role="dialog" aria-modal="true" aria-label="로그인 / 회원가입" onClick={(e) => e.stopPropagation()}>
        <button className="btn-icon auth-close" onClick={onClose} aria-label="닫기" data-testid="auth-close">
          <IconClose size={16} />
        </button>

        <div className="auth-hero">
          <div className="logo-mark auth-logo">Z</div>
          <div>
            <h2 className="auth-title">{mode === 'login' ? '다시 오신 걸 환영해요' : 'ZETA 계정 만들기'}</h2>
            <p className="auth-sub">계정별로 대화·기억·즐겨찾기·비공개 캐릭터가 안전하게 분리 저장됩니다.</p>
          </div>
        </div>

        {message && (
          <div className="auth-message" data-testid="auth-message">
            🔒 {message}
          </div>
        )}

        <div className="auth-tabs" role="tablist" aria-label="인증 방식">
          <button
            role="tab"
            aria-selected={mode === 'login'}
            className={cx('auth-tab', mode === 'login' && 'active')}
            onClick={() => switchMode('login')}
            data-testid="auth-tab-login"
          >
            로그인
          </button>
          <button
            role="tab"
            aria-selected={mode === 'register'}
            className={cx('auth-tab', mode === 'register' && 'active')}
            onClick={() => switchMode('register')}
            data-testid="auth-tab-register"
          >
            회원가입
          </button>
        </div>

        {error && (
          <div className="error-banner" style={{ marginBottom: 12 }} data-testid="auth-error">
            {error}
          </div>
        )}

        <div className="form-grid">
          <div className="field">
            <label className="field-label" htmlFor="auth-username">
              아이디 <small>영문 소문자/숫자/밑줄 3~20자</small>
            </label>
            <input
              id="auth-username"
              ref={userRef}
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="예: hanseok_play"
              autoComplete="username"
              maxLength={20}
              data-testid="auth-username"
            />
          </div>

          {mode === 'register' && (
            <div className="field">
              <label className="field-label" htmlFor="auth-displayname">
                닉네임 <small>선택 · 비워 두면 아이디로 표시 · 20자 이하</small>
              </label>
              <input
                id="auth-displayname"
                className="input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="앱에 표시할 이름"
                maxLength={20}
                data-testid="auth-displayname"
              />
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="auth-password">
              비밀번호 <small>6자 이상</small>
            </label>
            <input
              id="auth-password"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              maxLength={100}
              data-testid="auth-password"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && mode === 'login') void submit();
              }}
            />
          </div>

          {mode === 'register' && (
            <div className="field">
              <label className="field-label" htmlFor="auth-confirm">
                비밀번호 확인
              </label>
              <input
                id="auth-confirm"
                className="input"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="비밀번호를 한 번 더 입력"
                autoComplete="new-password"
                maxLength={100}
                data-testid="auth-confirm"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
              />
            </div>
          )}
        </div>

        <button
          className="btn btn-primary btn-block"
          style={{ marginTop: 14 }}
          onClick={() => void submit()}
          disabled={busy}
          data-testid="auth-submit"
        >
          {busy ? (
            <>
              <span className="spinner" style={{ width: 15, height: 15, borderWidth: 2 }} />{' '}
              {mode === 'login' ? '로그인 중…' : '계정 만드는 중…'}
            </>
          ) : mode === 'login' ? (
            '로그인'
          ) : (
            <>
              <IconSparkle size={16} /> 회원가입하고 시작하기
            </>
          )}
        </button>

        <div className="auth-features">
          <div>
            <IconShield size={14} /> 내 대화·메시지·기억·감정은 계정별로 완전히 분리
          </div>
          <div>
            <IconShield size={14} /> 즐겨찾기·커스텀 세계관·비공개 캐릭터는 내 계정에만
          </div>
          <div>
            <IconShield size={14} /> scrypt 해시 + 30일 만료 세션 토큰으로 보호
          </div>
        </div>

        <div className="auth-divider">
          <span>또는</span>
        </div>

        <button className="btn btn-secondary btn-block" onClick={onClose} data-testid="auth-guest-close">
          게스트로 바로 시작 (로컬 기본 계정)
        </button>
        <p className="auth-note">
          게스트 데이터는 이 기기의 로컬 계정에만 저장돼요. 나중에 로그인해도 게스트 데이터와 섞이지 않아요.
        </p>
      </div>
    </div>
  );
}
