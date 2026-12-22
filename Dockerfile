# syntax=docker/dockerfile:1
# ══════════════════════════════════════════════════════════════════
# 온기(Ongi) — AI 캐릭터 · 자유 역할극 플랫폼 (멀티스테이지 Dockerfile)
#   1) build  : shared/server/web 의존성 설치 + TypeScript/Vite 프로덕션 빌드
#   2) runtime: 프로덕션 의존성만 담은 경량 이미지 (web/dist 정적 서빙 + API + SQLite)
# · SQLite DB·업로드 파일은 /data 볼륨에 저장해야 재배포에도 보존됩니다.
# · 외부 AI API 키는 이미지에 굽지 않고 런타임 환경변수(.env)로만 주입합니다.
# ══════════════════════════════════════════════════════════════════

# ── Stage 1: build ───────────────────────────────────────────────
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NODE_ENV=development

# 워크스페이스 매니페스트 먼저 복사 → 의존성 레이어 캐시
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci

# 소스 복사 후 전체 빌드 (shared → server → web)
COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run build

# ── Stage 2: runtime ─────────────────────────────────────────────
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    DB_PATH=/data/roleplay.db \
    UPLOADS_DIR=/data/uploads

# 프로덕션 의존성만 설치 (워크스페이스 링크 유지)
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --omit=dev && npm cache clean --force

# 빌드 산출물만 복사 (소스/개발도구 없음)
COPY --from=build /app/shared/dist ./shared/dist
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist
# 런타임에 seed.ts 가 참조하는 샘플 이미지 등은 web/dist 에 이미 포함됨

RUN mkdir -p /data/uploads && chown -R node:node /data /app
USER node

EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/health').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"

CMD ["node", "--experimental-sqlite", "server/dist/index.js"]
