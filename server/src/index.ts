import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { PORT, WEB_DIST, DB_PATH, UPLOADS_DIR } from './config.js';
import { migrate } from './db.js';
import { seedIfEmpty } from './seed.js';
import { api, apiErrorHandler, ensureLocalUser } from './routes/api.js';
import { getAIMeta } from './ai/provider.js';

migrate();
ensureLocalUser();
const seeded = seedIfEmpty();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '12mb' }));

app.use('/api', api);
app.use('/api', apiErrorHandler);

/* 사용자 업로드 이미지 (server/uploads — 용량 제한·매직바이트 검증 후 저장) */
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    maxAge: '7d',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }),
);

/* 빌드된 프론트(web/dist)가 있으면 같은 서버에서 정적으로 서빙 (프로덕션 단일 실행) */
if (fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
  app.use(express.static(WEB_DIST, { maxAge: '1h', index: false }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.sendFile(path.join(WEB_DIST, 'index.html'));
    }
    return next();
  });
} else {
  app.get('/', (_req, res) => {
    res.type('text/plain').send('온기(Ongi) API 서버 실행 중. 프론트엔드는 web/ 에서 npm run dev 로 실행하세요.');
  });
}

app.use((_req, res) => {
  res.status(404).json({ error: '요청한 경로를 찾을 수 없습니다.' });
});

const meta = getAIMeta();
app.listen(PORT, () => {
  console.log('──────────────────────────────────────────────');
  console.log(' 온기(Ongi) — AI 캐릭터 · 자유 역할극 플랫폼 서버');
  console.log(` • 주소: http://localhost:${PORT}`);
  console.log(` • DB: ${DB_PATH}`);
  console.log(` • 시드: ${seeded ? '새로 생성됨' : '기존 데이터 사용'}`);
  console.log(` • AI 엔진: ${meta.engineLabel} (${meta.externalConnected ? meta.model : '로컬 규칙 기반'})`);
  console.log('──────────────────────────────────────────────');
});
