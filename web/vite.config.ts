import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webRoot, '..');
const shim = (name: string) => path.resolve(webRoot, 'src/standalone/shims', name);

/**
 * 단독(Standalone) 빌드 전용 가상 모듈.
 * server/dist 의 실제 Express 라우터·시드·마이그레이션 코드를 그대로 가져와 브라우저에서 실행한다.
 * (node:sqlite → sql.js 셰임, express → 미니 라우터 셰임으로 alias 된다)
 */
function standaloneServerPlugin(): Plugin {
  const virtualId = 'virtual:ongi-standalone-server';
  const resolvedId = `\0${virtualId}`;
  const serverDist = path.resolve(repoRoot, 'server/dist');
  const apiPath = path.join(serverDist, 'routes/api.js');
  const dbPath = path.join(serverDist, 'db.js');
  const seedPath = path.join(serverDist, 'seed.js');
  return {
    name: 'ongi-standalone-server',
    enforce: 'pre',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      return `
import { api, ensureLocalUser } from ${JSON.stringify(apiPath)};
import { migrate } from ${JSON.stringify(dbPath)};
import { seedIfEmpty } from ${JSON.stringify(seedPath)};

export function bootServer() {
  migrate();
  ensureLocalUser();
  const seeded = seedIfEmpty();
  return { seeded };
}

export function getApiRouter() {
  return api;
}
`;
    },
  };
}

export default defineConfig(() => {
  const standalone = process.env.VITE_STANDALONE === '1';
  const base = process.env.VITE_BASE || (standalone ? './' : '/');
  return {
    base,
    plugins: [react(), ...(standalone ? [standaloneServerPlugin()] : [])],
    define: {
      __STANDALONE__: JSON.stringify(standalone),
    },
    resolve: standalone
      ? {
          alias: [
            { find: /^node:sqlite$/, replacement: shim('sqlite.ts') },
            { find: /^node:crypto$/, replacement: shim('crypto.ts') },
            { find: /^node:fs$/, replacement: shim('fs.ts') },
            { find: /^node:path$/, replacement: shim('path.ts') },
            { find: /^node:url$/, replacement: shim('url.ts') },
            { find: /^express$/, replacement: shim('express.ts') },
            { find: /^dotenv$/, replacement: shim('dotenv.ts') },
          ],
        }
      : undefined,
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      chunkSizeWarningLimit: 1500,
    },
  };
});
