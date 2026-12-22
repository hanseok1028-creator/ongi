/** 빌드 시점 상수: VITE_STANDALONE=1 단독 빌드 여부 (vite.config.ts 의 define) */
declare const __STANDALONE__: boolean;

/** 단독 빌드 전용 가상 모듈 — vite.config.ts 플러그인이 server/dist 를 브라우저용으로 묶어 제공한다 */
declare module 'virtual:ongi-standalone-server' {
  export interface StandaloneApiRouter {
    handle(
      method: string,
      urlWithQuery: string,
      headers: Record<string, string>,
      bodyText: string | null,
    ): Promise<Response>;
  }
  /** server 의 migrate() · ensureLocalUser() · seedIfEmpty() 를 실행한다 */
  export function bootServer(): { seeded: boolean };
  export function getApiRouter(): StandaloneApiRouter;
}
