/**
 * 12단계: PWA(홈 화면 앱 설치) 지원 헬퍼
 * · 서비스 워커 등록(프로덕션 빌드) + beforeinstallprompt 캡처 + 설치 안내 상태를 구독 가능하게 노출.
 */

export interface PWAState {
  supported: boolean;
  standalone: boolean;
  swRegistered: boolean;
  swActive: boolean;
  promptAvailable: boolean;
  manifestHref: string | null;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let state: PWAState = {
  supported: false,
  standalone: false,
  swRegistered: false,
  swActive: false,
  promptAvailable: false,
  manifestHref: null,
};
const listeners = new Set<() => void>();
let initialized = false;

function emit(): void {
  for (const fn of listeners) fn();
}

function setState(patch: Partial<PWAState>): void {
  state = { ...state, ...patch };
  emit();
}

function readManifestHref(): string | null {
  if (typeof document === 'undefined') return null;
  const link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  return link?.getAttribute('href') ?? null;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mq || iosStandalone;
}

/** 배포 경로(BASE_URL)를 반영한 서비스 워커 URL — 하위 경로(/ongi/)·Capacitor 에서도 깨지지 않는다 */
function serviceWorkerUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}sw.js`, window.location.href).href;
}

function serviceWorkerScope(): string {
  return new URL(import.meta.env.BASE_URL, window.location.href).href;
}

export function getPWAState(): PWAState {
  return state;
}

export function subscribePWA(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 현재 브라우저 상태를 다시 읽어 스냅샷을 갱신한다. */
export async function refreshPWAState(): Promise<PWAState> {
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  let swRegistered = false;
  let swActive = false;
  if (supported) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      swRegistered = regs.length > 0;
      swActive = regs.some((r) => !!r.active);
    } catch {
      /* ignore */
    }
  }
  setState({
    supported,
    standalone: isStandalone(),
    swRegistered,
    swActive,
    promptAvailable: !!deferredPrompt,
    manifestHref: readManifestHref(),
  });
  return state;
}

/** 앱 시작 시 1회 호출 — beforeinstallprompt 캡처 + 서비스 워커 등록 */
export function initPWA(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  void refreshPWAState();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    setState({ promptAvailable: true });
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    setState({ promptAvailable: false, standalone: true });
  });

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      void refreshPWAState();
    });
    const registerSW = () => {
      navigator.serviceWorker
        .register(serviceWorkerUrl(), { scope: serviceWorkerScope() })
        .then(() => refreshPWAState())
        .catch(() => {
          /* SW 등록 실패 시에도 앱은 정상 동작 */
        });
    };
    window.addEventListener('load', registerSW);
    /* 혹시 load 이벤트가 이미 지났으면 즉시 등록 */
    if (document.readyState === 'complete') registerSW();
    navigator.serviceWorker.ready.then(() => refreshPWAState()).catch(() => {});
  }
}

/** 설치 프롬프트 호출 — 사용 가능하면 실행하고 결과를 돌려준다. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  try {
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    deferredPrompt = null;
    setState({ promptAvailable: false });
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
}
