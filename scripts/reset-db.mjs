#!/usr/bin/env node
/** 개발용: SQLite 파일을 지워 다음 서버 시작 시 시드가 다시 생성되게 한다. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'server', 'data');
let removed = 0;
if (fs.existsSync(dataDir)) {
  for (const f of fs.readdirSync(dataDir)) {
    if (/^roleplay\.db(-wal|-shm)?$/.test(f)) {
      fs.rmSync(path.join(dataDir, f));
      removed += 1;
    }
  }
}
console.log(`DB 초기화 완료 (${removed}개 파일 삭제). 다음 서버 시작 시 시드 데이터가 다시 생성됩니다.`);
