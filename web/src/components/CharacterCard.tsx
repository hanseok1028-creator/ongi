import type { Character } from '@ai-roleplay/shared';
import { cx } from '../utils';
import { Portrait } from './Avatar';
import { IconHeart } from './icons';

interface Props {
  character: Character;
  onOpen: (id: string) => void;
  onToggleFavorite: (id: string) => void;
}

export function CharacterCard({ character: c, onOpen, onToggleFavorite }: Props) {
  return (
    <div
      className="char-card"
      role="button"
      tabIndex={0}
      data-testid={`char-card-${c.id}`}
      onClick={() => onOpen(c.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onOpen(c.id);
      }}
    >
      <Portrait name={c.name} imageUrl={c.imageUrl} color={c.color} className="portrait" emoji={c.world?.emoji} />
      <div className="cc-top">
        <span className="badge badge-world">
          {c.world?.emoji} {c.world?.name ?? c.worldSetting}
        </span>
        <button
          className={cx('cc-fav', c.isFavorite && 'on')}
          aria-label={c.isFavorite ? '즐겨찾기 해제' : '즐겨찾기'}
          data-testid={`fav-${c.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(c.id);
          }}
        >
          <IconHeart size={16} filled={c.isFavorite} />
        </button>
      </div>
      <div className="cc-info">
        <div className="cc-name">
          {c.name}
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>{c.age}</span>
        </div>
        <div className="cc-meta">{c.occupation || c.tagline}</div>
        <div className="cc-tagline">{c.tagline}</div>
        <div className="cc-stats">
          <span className="heat">🔥 {c.popularity >= 1000 ? `${(c.popularity / 1000).toFixed(1)}k` : c.popularity}</span>
          <span>🧠 기억 {c.memoryCounts?.total ?? 0}</span>
        </div>
      </div>
    </div>
  );
}
