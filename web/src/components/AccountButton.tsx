import { useAuth } from '../auth';
import { cx } from '../utils';

interface Props {
  onClick: () => void;
  variant?: 'pill' | 'side';
}

/** 헤더/사이드바 계정 버튼 — 게스트면 로그인 모달, 로그인 상태면 내 계정으로 이동 */
export function AccountButton({ onClick, variant = 'pill' }: Props) {
  const { user, isGuest, loading } = useAuth();
  const name = user?.displayName ?? '…';
  const initial = name.slice(0, 1).toUpperCase();

  if (variant === 'side') {
    return (
      <button className={cx('side-account', isGuest && 'guest')} onClick={onClick} data-testid="side-account">
        <span className="acct-avatar">{isGuest ? '👤' : initial}</span>
        <span className="acct-side-body">
          <b>{loading ? '계정 확인 중…' : name}</b>
          <span>{isGuest ? '로컬 게스트 · 로그인' : `@${user?.username ?? ''}`}</span>
        </span>
      </button>
    );
  }

  return (
    <button className={cx('account-pill', isGuest && 'guest')} onClick={onClick} data-testid="header-account">
      <span className="acct-avatar">{isGuest ? '👤' : initial}</span>
      <span className="acct-pill-body">
        <b>{loading ? '…' : isGuest ? '게스트' : name}</b>
        <small>{isGuest ? '로그인' : '내 계정'}</small>
      </span>
      {!isGuest && <span className="acct-dot" aria-hidden />}
    </button>
  );
}
