#!/usr/bin/env node
/**
 * 온기(Ongi) — 질문 우선 응답 + 대화 이어가기 프롬프트 단위 검증
 * ─────────────────────────────────────────────────────────
 * · 빌드된 server/dist/ai/prompt.js 의 buildSystemPrompt / buildChatTurns 를 그대로 검증한다.
 * · 1) 시스템 프롬프트 맨 위에 '# 0순위 절대 규칙: 먼저 정확히 이해하고 답하기'가 있고,
 *      첫 문장 직접 답변·회피 금지(진짜 Secret Gate 예외)·답→반응→훅 순서·4문장 허용·의문사 파악이 들어 있다.
 * · 2) JSON_SCHEMA_HINT 의 content 설명도 질문 우선 규칙으로 시작한다.
 * · 3) 기존 대화 이어가기 규칙(혼자 닫기 금지·공 넘기기 훅·옆 가지 화제·면접관식 질문 금지)이 유지된다.
 * · 4) 최근 대화가 system 텍스트가 아니라 user/model 멀티턴으로 정확히 전달되고,
 *      방금 보낸 사용자 메시지가 마지막 user 턴에 딱 한 번 들어간다(중복·누락 없음).
 * · 5) 단독 빌드 번들에도 같은 규칙이 포함된다.
 *
 * 실행: node scripts/verify_continue_prompt.mjs (먼저 npm run build:standalone)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSystemPrompt, buildChatTurns } from '../server/dist/ai/prompt.js';
import { EMOTIONS } from '../shared/dist/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.tmp-test', 'prompt_snapshot_short_reply.txt');
const TURNS_OUT = path.join(ROOT, '.tmp-test', 'chat_turns_snapshot.json');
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

const turns = buildChatTurns(ctx);
/* 실제 sendMessage/regenerate/group ctx 처럼 history 끝에 방금 저장한 user 질문이 이미 들어 있는 경우 */
const questionCtx = { ...ctx, userText: '몇 시에 끝나?' };
const questionTurns = buildChatTurns(questionCtx);
const ctxWithCurrent = {
  ...questionCtx,
  history: [...history, { id: 'm7', role: 'user', content: '몇 시에 끝나?', actionText: '', thought: '' }],
};
const turnsWithCurrent = buildChatTurns(ctxWithCurrent);
/* 첫 턴: history에 캐릭터 첫 인사(model)만 있고 그 뒤에 현재 user 질문 */
const ctxFirstQuestion = {
  ...ctx,
  history: [
    { id: 'g1', role: 'character', content: '…안녕.', actionText: '', thought: '' },
    { id: 'u1', role: 'user', content: '너 몇 살이야?', actionText: '', thought: '' },
  ],
  userText: '너 몇 살이야?',
};
const firstQuestionTurns = buildChatTurns(ctxFirstQuestion);

fs.writeFileSync(
  TURNS_OUT,
  JSON.stringify({ turns, questionTurns, turnsWithCurrent, firstQuestionTurns }, null, 2),
  'utf8',
);

const rolesAlt = (arr) => arr.every((t, i) => (i === 0 ? t.role === 'user' : t.role !== arr[i - 1].role));
const countExact = (arr, role, text) => arr.filter((t) => t.role === role && t.text === text).length;

const checks = [
  ['# 0순위 절대 규칙이 시스템 프롬프트 맨 위(다른 지시보다 앞)', prompt.includes('# 0순위 절대 규칙: 먼저 정확히 이해하고 답하기') && prompt.indexOf('# 0순위 절대 규칙') < prompt.indexOf('# 말하는 방식')],
  ['첫 문장에서 질문/말에 직접적이고 명확하게 답함', prompt.includes('반드시 첫 문장에서 그 질문/말에 직접적이고 명확하게 답하세요')],
  ['질문 씹기·딴소리·화제 전환·비밀/글쎄/맞춰봐 회피 금지', prompt.includes('질문을 씹거나') && prompt.includes('엉뚱한 딴소리·화제 전환으로 회피') && prompt.includes('"비밀이야/글쎄/맞춰봐"로 매번 돌려 말하지 마세요')],
  ['진짜 Secret Gate 비밀일 때만 감춘 이유를 말하는 예외', prompt.includes('설정상 진짜 Secret Gate 비밀이며 아직 공개 조건을 충족하지 않은 경우에만 정중히 감출 이유를 말하세요')],
  ['주체·대상·의문사(누구/언제/어디/왜/뭐/몇/어떻게) 파악', prompt.includes('주체·대상·의문사(누구, 언제, 어디, 왜, 뭐, 몇, 어떻게)') && prompt.includes('놓치지 말고 정확히 맞춰 답하세요')],
  ['답변 → 자연스러운 반응 → 공 넘기기 훅 순서', prompt.includes('① 질문/말에 대한 직접적인 답 → ② 자연스러운 반응 한 마디 → ③ 공 넘기기 훅') && prompt.includes('반드시 **먼저 대답한 뒤**에만 붙이세요')],
  ['1~3문장 유지 + 질문 답변 필요 시 4문장까지 허용', prompt.includes('1~3문장 규칙은 유지하되') && prompt.includes('**4문장까지 허용**')],
  ['JSON_SCHEMA_HINT content 설명 맨 앞도 질문 우선', prompt.includes('"content": "0순위: 플레이어가 방금 한 말·질문에 첫 문장에서 직접적이고 명확하게 답한다') && prompt.includes('질문에 답하는 데 필요하면 4문장까지 허용')],
  ['# 대화 이어가기 — 절대 규칙 섹션(0순위 답변 뒤 적용)', prompt.includes('# 대화 이어가기 — 절대 규칙 (# 0순위 답변 뒤에 적용)') && prompt.includes('# 0순위 규칙이 항상 먼저')],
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
  ['시스템 프롬프트에 최근 대화 원문을 중복 삽입하지 않음', !prompt.includes('# 최근 대화 (오래된 순') && !prompt.includes('플레이어: 알겠어')],
  ['기존 유지: 캐릭터 14필드·세계관·관계', ['# 캐릭터', '이름: 한서윤', '성격:', '말투:', '배경:', '취미:', '호불호:', '세계관:', '플레이어와의 관계:'].every((w) => prompt.includes(w))],
  ['기존 유지: 7종 기억 파이프라인·Secret Gate', prompt.includes('# 검색된 기억') && prompt.includes('Secret Gate')],
  ['멀티턴: 첫 턴이 user, user/model 교대, 마지막이 현재 user', turns[0].role === 'user' && rolesAlt(turns) && turns[turns.length - 1].role === 'user' && turns[turns.length - 1].text === '응'],
  ['멀티턴: 직전 캐릭터 답장 원문이 model 턴으로 전달', turns.some((t) => t.role === 'model' && t.text.includes('응, 그럼 수업 끝나고 자리 지키고 있어')) && turns.some((t) => t.role === 'user' && t.text === '알겠어')],
  ['멀티턴: history에 현재 user가 이미 있어도 중복 없이 마지막 user 한 번', JSON.stringify(turnsWithCurrent) === JSON.stringify(questionTurns) && countExact(turnsWithCurrent, 'user', '몇 시에 끝나?') === 1],
  ['멀티턴: 첫 인사(model)만 앞에 있으면 생략하고 현재 질문만 user로', firstQuestionTurns.length === 1 && firstQuestionTurns[0].role === 'user' && firstQuestionTurns[0].text === '너 몇 살이야?'],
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
  const bundleOk =
    src.includes('0순위 절대 규칙: 먼저 정확히 이해하고 답하기') &&
    src.includes('4문장까지 허용') &&
    src.includes('대화 이어가기 — 절대 규칙') &&
    src.includes('공 넘기기 훅') &&
    src.includes('제자리걸음 금지');
  console.log(`${bundleOk ? '✅' : '❌'} 단독 빌드 번들(${bundle})에 질문 우선·대화 이어가기 규칙 포함`);
  if (!bundleOk) failed += 1;
}

console.log(`\n시스템 프롬프트 스냅샷 저장 → ${path.relative(ROOT, OUT)} (${prompt.length}자)`);
console.log(`멀티턴 스냅샷 저장 → ${path.relative(ROOT, TURNS_OUT)} (${turns.length}턴)`);
if (failed > 0) {
  console.error(`\n실패 ${failed}건`);
  process.exit(1);
}
console.log(`\nPASS — ${checks.length + 1}개 확인 모두 통과`);
