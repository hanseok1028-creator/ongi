/**
 * 휴대폰 하드웨어 뒤로가기 처리 지원.
 * - 화면 안에 열린 모달·시트 같은 '뒤로가기 레이어'를 스택으로 등록하면 가장 최근 것부터 닫는다.
 * - 화면 전환(하위 화면 → 이전 단계 → 홈)은 App.tsx 가 담당한다.
 * - Android Capacitor APK: @capacitor/app 의 backButton 이벤트가 window.__ONGI_HANDLE_BACK__() 을 부른다.
 * - PWA/브라우저: history 센티널(pushState/popstate)로 뒤로가기를 가로챈다.
 */

interface BackLayer {
  id: number;
  close: () => void;
}

const layers: BackLayer[] = [];
let seq = 0;

/** 모달·시트가 열려 있는 동안 등록한다. 반환된 함수로 해제. */
export function registerBackLayer(close: () => void): () => void {
  seq += 1;
  const layer: BackLayer = { id: seq, close };
  layers.push(layer);
  return () => {
    const idx = layers.findIndex((l) => l.id === layer.id);
    if (idx >= 0) layers.splice(idx, 1);
  };
}

/** 가장 최근에 열린 레이어 하나를 닫는다. 닫을 레이어가 없으면 false. */
export function closeTopBackLayer(): boolean {
  const top = layers[layers.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

export const EXIT_TOAST_TEXT = '뒤로가기를 한 번 더 누르면 종료됩니다';
export const EXIT_WINDOW_MS = 2000;
export const BACK_TRAP_KEY = '__ongiBackTrap';
