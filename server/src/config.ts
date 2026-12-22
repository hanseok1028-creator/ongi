import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** server/src (dev, tsx) 와 server/dist (build) 모두에서 프로젝트 루트를 찾는다. */
function findProjectRoot(): string {
  const candidates = [
    path.resolve(__dirname, '../..'), // server/
    path.resolve(__dirname, '../../..'), // repo root
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'web')) || fs.existsSync(path.join(c, 'package.json'))) {
      // server/package.json 이 있는 후보는 server 디렉터리이므로 한 단계 더 올린다.
      if (fs.existsSync(path.join(c, 'web')) || fs.existsSync(path.join(c, 'shared'))) return c;
    }
  }
  return path.resolve(__dirname, '../../..');
}

export const PROJECT_ROOT = findProjectRoot();
export const SERVER_ROOT = path.resolve(PROJECT_ROOT, 'server');
export const WEB_DIST = path.resolve(PROJECT_ROOT, 'web', 'dist');

/* .env 는 서버 프로세스에서만 읽는다. 프론트엔드 번들에는 어떤 키도 주입하지 않는다. */
dotenv.config({ path: path.resolve(PROJECT_ROOT, '.env'), quiet: true });
dotenv.config({ path: path.resolve(SERVER_ROOT, '.env'), quiet: true });

export const PORT = Number(process.env.PORT || 8787);
export const DB_PATH = process.env.DB_PATH || path.resolve(SERVER_ROOT, 'data', 'roleplay.db');
export const UPLOADS_DIR = process.env.UPLOADS_DIR || path.resolve(SERVER_ROOT, 'uploads');
export const LOCAL_USER_ID = 'local-user';
export const SESSION_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS || 30);
export const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;

export function aiConfig() {
  const apiKey = (process.env.AI_API_KEY || '').trim();
  const provider = (process.env.AI_PROVIDER || 'openai').trim().toLowerCase() as
    | 'openai'
    | 'anthropic'
    | 'gemini';
  const model =
    (process.env.AI_MODEL || '').trim() ||
    (provider === 'anthropic'
      ? 'claude-sonnet-4-5'
      : provider === 'gemini'
        ? 'gemini-2.5-flash'
        : 'gpt-4.1-mini');
  return { apiKey, provider, model };
}
