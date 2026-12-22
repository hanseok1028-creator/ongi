import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 20, ...props }: P) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    ...props,
  };
}

export const IconHome = (p: P) => (
  <svg {...base(p)}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5.5 9.5V20h13V9.5" />
    <path d="M9.5 20v-5.5h5V20" />
  </svg>
);
export const IconChat = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 5.5h16v11H9l-4.5 3.5v-3.5H4z" />
    <path d="M8 9.5h8M8 12.5h5" />
  </svg>
);
export const IconMemory = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3a4 4 0 0 0-4 4 3.2 3.2 0 0 0-2 5.8A3.6 3.6 0 0 0 8.5 19 3.5 3.5 0 0 0 12 21z" />
    <path d="M12 3a4 4 0 0 1 4 4 3.2 3.2 0 0 1 2 5.8A3.6 3.6 0 0 1 15.5 19 3.5 3.5 0 0 1 12 21z" />
    <path d="M12 3v18M9 9.5c1 0 1.6.8 1.6 1.8M15 13.5c-1 0-1.6-.8-1.6-1.8" />
  </svg>
);
export const IconPlus = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconMore = (p: P) => (
  <svg {...base(p)}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
  </svg>
);
export const IconSearch = (p: P) => (
  <svg {...base(p)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);
export const IconHeart = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p)} fill={filled ? 'currentColor' : 'none'}>
    <path d="M12 20.5S4 15.3 4 9.6A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.6c0 5.7-8 10.9-8 10.9z" />
  </svg>
);
export const IconBack = (p: P) => (
  <svg {...base(p)}>
    <path d="M15 4.5 7.5 12l7.5 7.5" />
  </svg>
);
export const IconSend = (p: P) => (
  <svg {...base(p)}>
    <path d="M4.5 11.5 20 4l-6 16-3.2-6.3z" />
    <path d="m10.8 13.7 4.7-4.7" />
  </svg>
);
export const IconSpeaker = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </svg>
);
export const IconPin = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p)} fill={filled ? 'currentColor' : 'none'}>
    <path d="M9 3.5h6l-1 5.5 3.5 3v2H6.5v-2L10 9z" />
    <path d="M12 14v6.5" />
  </svg>
);
export const IconLock = ({ open, ...p }: P & { open?: boolean }) => (
  <svg {...base(p)}>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
    {open ? <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.7-1.4" /> : <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />}
  </svg>
);
export const IconEdit = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
    <path d="m13.5 6.5 4 4" />
  </svg>
);
export const IconTrash = (p: P) => (
  <svg {...base(p)}>
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
    <path d="M10.5 11v5M13.5 11v5" />
  </svg>
);
export const IconClose = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconCheck = (p: P) => (
  <svg {...base(p)}>
    <path d="m4.5 12.5 5 5 10-11" />
  </svg>
);
export const IconSparkle = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M18.5 16.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
  </svg>
);
export const IconGlobe = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.6 2.5 3.8 5.4 3.8 8.5s-1.2 6-3.8 8.5c-2.6-2.5-3.8-5.4-3.8-8.5S9.4 6 12 3.5z" />
  </svg>
);
export const IconClock = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const IconShield = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3.5 19 6v6c0 4.2-2.8 7.3-7 8.5-4.2-1.2-7-4.3-7-8.5V6z" />
    <path d="m9 12 2 2 4-4.5" />
  </svg>
);
export const IconDownload = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14" />
  </svg>
);
export const IconUpload = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 20h14" />
  </svg>
);
export const IconChevron = (p: P) => (
  <svg {...base(p)}>
    <path d="m9 5 7 7-7 7" />
  </svg>
);
export const IconMask = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 5.5c2.5-1.2 5-1.2 8 0 3-1.2 5.5-1.2 8 0 0 6-1.7 9.5-4.5 11.5-1.2.8-2.4.8-3.5 0-1.1.8-2.3.8-3.5 0C5.7 15 4 11.5 4 5.5z" />
    <path d="M8 10.5c.8-.8 1.7-.8 2.5 0M13.5 10.5c.8-.8 1.7-.8 2.5 0" />
  </svg>
);
export const IconUsers = (p: P) => (
  <svg {...base(p)}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19.5c.6-3 2.7-4.7 5.5-4.7s4.9 1.7 5.5 4.7" />
    <circle cx="16.5" cy="9.5" r="2.5" />
    <path d="M15.5 14.9c2.6-.3 4.4 1.2 5 4.1" />
  </svg>
);
export const IconBook = (p: P) => (
  <svg {...base(p)}>
    <path d="M4.5 5A2.5 2.5 0 0 1 7 2.5h12.5V19H7A2.5 2.5 0 0 0 4.5 21.5z" />
    <path d="M4.5 5v16.5M8.5 7h7M8.5 10.5h5" />
  </svg>
);
export const IconRefresh = (p: P) => (
  <svg {...base(p)}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4v4.5H15" />
  </svg>
);
