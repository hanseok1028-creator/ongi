#!/usr/bin/env node
/** server(8787) + web vite(5173) 를 한 번에 실행한다. Node 경로가 PATH 에 없어도 동작하도록 node 실행 파일을 직접 사용. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeBin = process.execPath;
const npmCli = path.resolve(path.dirname(nodeBin), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');

function run(name, args, extraEnv = {}) {
  const child = spawn(nodeBin, args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) console.error(`[${name}] exited with ${code}`);
  });
  return child;
}

const server = run('server', [npmCli, 'run', 'dev', '-w', 'server'], { NODE_OPTIONS: '--experimental-sqlite' });
const web = run('web', [npmCli, 'run', 'dev', '-w', 'web']);

function shutdown() {
  server.kill('SIGTERM');
  web.kill('SIGTERM');
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
