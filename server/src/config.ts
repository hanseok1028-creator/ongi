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

/**
 * 단독(Standalone) 실행 여부 — 브라우저 번들(VITE_STANDALONE=1)에서 실행되면 true.
 * Node 서버 프로세스에는 window/document 가 없으므로 항상 false 이다.
 */
export const IS_STANDALONE = typeof window !== 'undefined' && typeof document !== 'undefined';

export type ExternalProviderId = 'openai' | 'anthropic' | 'gemini';

/** 공급자별 .env 키 이름 — 값은 절대 밖으로 내보내지 않고 boolean 설정 여부만 노출한다. */
export const PROVIDER_KEY_ENV: Record<ExternalProviderId, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

function rawEnv(name: string): string {
  return (process.env[name] || '').trim();
}

/** 해당 공급자의 키가 서버 .env 에 설정되어 있는지 (AI_API_KEY 공통 또는 공급자 전용 키) */
export function providerKeyConfigured(provider: ExternalProviderId): boolean {
  return !!(rawEnv('AI_API_KEY') || rawEnv(PROVIDER_KEY_ENV[provider]));
}

/** 키 설정 "여부"만 boolean 으로 반환한다 — 실제 키 값은 어떤 응답에도 포함하지 않는다. */
export function envKeyStatus(): Record<string, boolean> {
  return {
    AI_API_KEY: !!rawEnv('AI_API_KEY'),
    AI_PROVIDER: !!rawEnv('AI_PROVIDER'),
    AI_MODEL: !!rawEnv('AI_MODEL'),
    OPENAI_API_KEY: !!rawEnv('OPENAI_API_KEY'),
    ANTHROPIC_API_KEY: !!rawEnv('ANTHROPIC_API_KEY'),
    GEMINI_API_KEY: !!rawEnv('GEMINI_API_KEY'),
  };
}

export function aiConfig() {
  const providerRaw = (rawEnv('AI_PROVIDER') || 'openai').toLowerCase();
  const provider = (['openai', 'anthropic', 'gemini'].includes(providerRaw) ? providerRaw : providerRaw) as
    | ExternalProviderId
    | string;
  const specific = PROVIDER_KEY_ENV[provider as ExternalProviderId]
    ? rawEnv(PROVIDER_KEY_ENV[provider as ExternalProviderId])
    : '';
  const apiKey = rawEnv('AI_API_KEY') || specific;
  const model =
    rawEnv('AI_MODEL') ||
    (provider === 'anthropic'
      ? 'claude-sonnet-4-5'
      : provider === 'gemini'
        ? 'gemini-2.5-flash'
        : 'gpt-4.1-mini');
  return { apiKey, provider, model };
}
