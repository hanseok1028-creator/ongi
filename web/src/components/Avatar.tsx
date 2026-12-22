import { useState } from 'react';
import { assetUrl, cx } from '../utils';

interface AvatarProps {
  name: string;
  imageUrl?: string | null;
  color?: string;
  size?: number;
  className?: string;
}

export function Avatar({ name, imageUrl, color = '#8b5cf6', size = 42, className }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const showImg = !!imageUrl && !broken;
  return (
    <div
      className={cx('avatar', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        background: showImg ? undefined : `linear-gradient(135deg, ${color}, #ec4899)`,
      }}
    >
      {showImg ? <img src={assetUrl(imageUrl)!} alt={name} onError={() => setBroken(true)} /> : <span>{name.slice(0, 1)}</span>}
    </div>
  );
}

interface PortraitProps {
  name: string;
  imageUrl?: string | null;
  color?: string;
  className?: string;
  emoji?: string;
}

/** 카드/히어로용 큰 세로 포트레이트. 이미지가 없거나 깨지면 그라디언트 + 이니셜 플레이스홀더. */
export function Portrait({ name, imageUrl, color = '#8b5cf6', className, emoji }: PortraitProps) {
  const [broken, setBroken] = useState(false);
  if (imageUrl && !broken) {
    return <img className={className} src={assetUrl(imageUrl)!} alt={name} loading="lazy" onError={() => setBroken(true)} />;
  }
  return (
    <div
      className={cx(className, className?.includes('hero') ? 'hero-ph' : 'portrait-ph')}
      style={{
        background: `linear-gradient(160deg, ${color} 0%, ${color}88 34%, #1a1230 74%, #0b0b14 100%)`,
      }}
    >
      <span style={{ position: 'relative', zIndex: 1 }}>{name.slice(0, 1)}</span>
      {emoji && (
        <span style={{ position: 'absolute', bottom: '28%', right: '18%', fontSize: '0.32em', opacity: 0.8 }}>{emoji}</span>
      )}
    </div>
  );
}
