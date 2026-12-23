#!/usr/bin/env node
/**
 * 온기(Ongi) — 대화 이어가기 프롬프트 단위 검증 (서버·단독 빌드 공용 buildSystemPrompt)
 * ─────────────────────────────────────────────────────────────────────────
 * 시나리오: 사용자가 "알겠어" → "응" 같은 1~2자 단답만 보낸 직후, 한서윤이
 * "응, 그럼 수업 끝나고 자리 지키고 있어..." / "그래, 수업 집중해..." 처럼
 * 대화를 닫아 버리던 흐름을 그대로 최근 대화에 넣고 시스템 프롬프트를 생성한다.
 *
 * 검증:
 *   1) '대화 이어가기 — 절대 규칙' 섹션이 존재하고, 혼자 대화를 닫지 말라는 규칙·예외(플레이어가 먼저 헤어질 때)가 들어 있다.
 *   2) 짧은 단답("응","알겠어","그래","ㅇㅇ","음","ㅎㅎ","몰라")별 공 넘기기 훅 지시가 들어 있다.
 *   3) 제자리걸음 금지 + 1~2턴 안에 옆 가지 화제(점심·어제 얘기·주변 소문·방과 후 계획·갑작스러운 부탁)가 들어 있다.
 *   4) 면접관식 질문·봇 같은 마무리 금지가 들어 있다.
 *   5) 기존 강점(티키타카·흐름 이어받기·행동 묘사 남발 금지·최근 16턴 맥락·7종 기억·Secret Gate·14필드)이 그대로 유지된다.
 *   6) 단독 빌드 번들(web/dist/assets/_virtual_ongi-standalone-server-*.js)에도 같은 규칙이 빌드되어 있다.
 *
 * 실행: node scripts/verify_continue_prompt.mjs (먼저 npm run build:standalone)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSystemPrompt } from '../server/dist/ai/prompt.js';
import { EMOTIONS } from '../shared/dist/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.tmp-test', 'prompt_snapshot_short_reply.txt');
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const character = {
  name: '한서윤',
  age: '17',
  gender: '여성',
  occupation: '학원 원장 손녀 · 학생',
  appearance: '검은 긴 머리, 새침한 눈매',
  personality: '도도하고 츤데레, 챙겨 주면서도 틱틱댄다',
  speechStyle: '반말, 짧게 툭툭',
  voice: '차분한 소프라노',
  family: '학원 원장인 할머니와 함께 산다',
  background: '평일 저녁마다 학원의 빈 교실에서 플레이어를 기다린다',
  hobbies: '창밖 보기, 편의점 신상 과자',
  likesDislikes: '좋아함: 단 음료 / 싫어함: 지각',
  playerRelation: '같은 학원에 다니는 친구, 은근히 챙긴다',
};

const history = [
  { id: 'm1', role: 'user', content: '나 오늘 좀 늦을 것 같아', actionText: '', thought: '' },
  { id: 'm2', role: 'character', content: '뭐, 늦는 건 어쩔 수 없지. 대신 빨리 와.', actionText: '', thought: '' },
  { id: 'm3', role: 'user', content: '알겠어', actionText: '', thought: '' },
  { id: 'm4', role: 'character', content: '응, 그럼 수업 끝나고 자리 지키고 있어. 도망가기만 해봐 아주...', actionText: '', thought: '' },
  { id: 'm5', role: 'user', content: '응', actionText: '', thought: '' },
  { id: 'm6', role: 'character', content: '그래, 수업 집중해. 딴짓하다 걸리면 나도 몰라.', actionText: '', thought: '' },
];

const emotions = Object.fromEntries(EMOTIONS.map((k) => [k, k === 'affection' ? 62 : k === 'joy' ? 55 : 40]));

const ctx = {
  character,
  world: { name: '현대 학원가', description: '평범한 대한민국 고등학생들의 학원 생활' },
  clock: { currentTime: '2026-12-23T16:42:00+09:00' },
  history,
  userText: '응',
  actionText: '',
  memories: [],
  emotions,
  emotionRow: {},
  intent: 'short-reply',
  mood: '새침',
  seed: 1,
  mode: 'free',
  replyLength: 'normal',
  formalityMode: 'auto',
  blockedSecretCount: 0,
};

const prompt = buildSystemPrompt(ctx);
fs.writeFileSync(OUT, prompt, 'utf8');

const checks = [
  ['# 대화 이어가기 — 절대 규칙 섹션', prompt.includes('# 대화 이어가기 — 절대 규칙 (가장 중요)')],
  ['혼자 대화 닫기 금지 규칙', prompt.includes('혼자 대화를 닫지 마세요') && prompt.includes('"수업 집중해"') && prompt.includes('"자리 지키고 있어"') && prompt.includes('"잘 자"') && prompt.includes('"나중에 얘기해"')],
  ['사용자가 먼저 헤어지는 경우 예외', prompt.includes('플레이어가 먼저 헤어지거나 자겠다고 말한 경우')],
  ['공 넘기기 훅 지시', prompt.includes("'공 넘기기 훅'") && prompt.includes('거의 모든 답장')],
  ['짧은 단답 예시 포함', ['"응"', '"알겠어"', '"그래"', '"ㅇㅇ"', '"음"', '"ㅎㅎ"', '"몰라"'].every((w) => prompt.includes(w)) && prompt.includes('1~5자 짧은 단답')],
  ['훅 종류: 되묻기·선택·장난·자기 떡밥', ['자연스러운 되묻기', '둘 중 하나 고르기', '가벼운 장난·도발', '방금 일·속마음·새 떡밥'].every((w) => prompt.includes(w))],
  ['제자리걸음 금지 + 1~2턴 안 옆 가지 화제', prompt.includes('제자리걸음 금지') && prompt.includes('1~2턴 안에') && ['점심 뭐 먹을지', '어제 얘기', '주변 소문', '방과 후 계획', '갑작스러운 부탁'].every((w) => prompt.includes(w))],
  ['면접관식 질문·봇 마무리 금지', prompt.includes('면접관식 질문') && prompt.includes('봇 같은 마무리') && prompt.includes('또 궁금한 거 있어?')],
  ['마지막 문장 공 넘기기 (규칙 + JSON 형식 힌트)', prompt.includes("플레이어가 바로 받아칠 수 있는 '공 넘기기' 문장으로 끝내세요") && prompt.includes('플레이어가 받아칠 수 있게 공을 넘기는 말')],
  ['기존 유지: 진짜 사람처럼·티키타카·흐름 이어받기', prompt.includes('진짜 사람처럼') && prompt.includes('티키타카') && prompt.includes('흐름 이어받기') && prompt.includes('언제부터 와있었어?')],
  ['기존 유지: 행동 묘사 남발 금지', prompt.includes('매 턴 억지로')],
  ['기존 유지: 최근 대화에 직전 단답·답장 원문', prompt.includes('플레이어: 알겠어') && prompt.includes('한서윤: 응, 그럼 수업 끝나고 자리 지키고 있어') && prompt.includes('플레이어: 응')],
  ['기존 유지: 캐릭터 14필드·세계관·관계', ['# 캐릭터', '이름: 한서윤', '성격:', '말투:', '배경:', '취미:', '호불호:', '세계관:', '플레이어와의 관계:'].every((w) => prompt.includes(w))],
  ['기존 유지: 7종 기억 파이프라인·Secret Gate', prompt.includes('# 검색된 기억') && prompt.includes('Secret Gate')],
];

let failed = 0;
for (const [label, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${label}`);
  if (!ok) failed += 1;
}

/* 단독 빌드 번들에도 같은 규칙이 들어갔는지 확인 */
const assetsDir = path.join(ROOT, 'web', 'dist', 'assets');
const bundle = fs.existsSync(assetsDir)
  ? fs.readdirSync(assetsDir).find((f) => f.startsWith('_virtual_ongi-standalone-server-') && f.endsWith('.js'))
  : null;
if (!bundle) {
  console.log('❌ 단독 빌드 번들(_virtual_ongi-standalone-server-*.js)을 찾지 못했습니다 — npm run build:standalone 먼저 실행하세요.');
  failed += 1;
} else {
  const src = fs.readFileSync(path.join(assetsDir, bundle), 'utf8');
  const bundleOk = src.includes('대화 이어가기 — 절대 규칙') && src.includes('공 넘기기 훅') && src.includes('제자리걸음 금지');
  console.log(`${bundleOk ? '✅' : '❌'} 단독 빌드 번들(${bundle})에 새 규칙 포함`);
  if (!bundleOk) failed += 1;
}

console.log(`\n시스템 프롬프트 스냅샷 저장 → ${path.relative(ROOT, OUT)} (${prompt.length}자)`);
if (failed > 0) {
  console.error(`\n실패 ${failed}건`);
  process.exit(1);
}
console.log(`\nPASS — ${checks.length + 1}개 확인 모두 통과`);
