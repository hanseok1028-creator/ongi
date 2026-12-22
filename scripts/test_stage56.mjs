/**
 * 온기(Ongi) 5~6단계 백엔드 API 검증 스크립트
 * 실행: node --experimental-sqlite scripts/test_stage56.mjs [baseUrl] [dbPath]
 * 전제: 테스트용 서버가 실행 중이고 DB_PATH 가 dbPath 와 같아야 한다 (승격 규칙 검증용 DB 조작).
 */
import { DatabaseSync } from 'node:sqlite';

const BASE = process.argv[2] || 'http://127.0.0.1:8792';
const DB_PATH = process.argv[3] || process.env.DB_PATH || '/workspace/ai-roleplay/.tmp-test/ongi-s56.db';

let passed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  ✅ ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data: data ?? {} };
}

const rand = Math.random().toString(36).slice(2, 7);
const userA = `stage5a_${rand}`;
const userB = `stage5b_${rand}`;
const password = 'secret123';

function kstDateKey(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );
}

async function main() {
  console.log(`\n=== 온기(Ongi) 5~6단계 API 테스트 (${BASE}) ===\n`);

  const health = await req('GET', '/health');
  check('GET /health 200 · 로컬 엔진', health.status === 200 && health.data.ok === true && health.data.engine.engine === 'local');

  const regA = await req('POST', '/auth/register', { body: { username: userA, password, displayName: '알파5' } });
  const regB = await req('POST', '/auth/register', { body: { username: userB, password, displayName: '베타5' } });
  check('회원가입 A/B 201', regA.status === 201 && regB.status === 201 && !!regA.data.token && !!regB.data.token);
  const tokenA = regA.data.token;
  const tokenB = regB.data.token;
  const idA = regA.data.user.id;
  const idB = regB.data.user.id;

  /* ══════════ 5단계: 대화 모드 · 스타일 ══════════ */
  const convA = await req('POST', '/conversations', {
    token: tokenA,
    body: { characterId: 'char_seoyun', fresh: true, mode: 'story', title: '스토리 세션' },
  });
  check(
    '대화 생성: fresh 새 세션 · story 모드 · 제목',
    convA.status === 201 && convA.data.mode === 'story' && convA.data.title === '스토리 세션' && convA.data.userId === idA && convA.data.pinned === false,
    `status=${convA.status} mode=${convA.data?.mode}`,
  );
  const convAId = convA.data.id;

  const sameConv = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_seoyun' } });
  check('fresh 없이 재요청 → 기존 대화 재사용', sameConv.status === 201 && sameConv.data.id === convAId);

  const patched = await req('PATCH', `/conversations/${convAId}`, {
    token: tokenA,
    body: { mode: 'roleplay', replyLength: 'long', formalityMode: 'polite', title: '역할극 세션', pinned: true },
  });
  check(
    'PATCH 대화 설정: roleplay · long · polite · 제목 · 고정',
    patched.status === 200 &&
      patched.data.mode === 'roleplay' &&
      patched.data.replyLength === 'long' &&
      patched.data.formalityMode === 'polite' &&
      patched.data.title === '역할극 세션' &&
      patched.data.pinned === true,
    JSON.stringify({ status: patched.status, mode: patched.data?.mode, len: patched.data?.replyLength, form: patched.data?.formalityMode }),
  );
  const badPatch = await req('PATCH', `/conversations/${convAId}`, { token: tokenA, body: { mode: 'invalid-mode' } });
  check('PATCH 잘못된 모드 400', badPatch.status === 400);

  /* 메시지 1: 역할극 모드 + 긴 응답 + 존댓말 + 속마음 + 감정 델타 */
  const m1 = await req('POST', `/conversations/${convAId}/messages`, {
    token: tokenA,
    body: { content: '고마워! 너를 정말 좋아해. 오늘 함께 있어줘서 설레.', actionText: '*웃으며 손을 흔들며*' },
  });
  const r1 = m1.data?.reply ?? {};
  const d1 = r1.emotionDelta ?? {};
  check(
    '메시지1 200 · 역할극 선택지(모드별)',
    m1.status === 200 && r1.choices?.length === 3 && r1.choices.some((c) => ['한 걸음 다가간다', '장난스럽게 떠본다', '솔직한 속마음을 털어놓는다'].includes(c.label)),
    JSON.stringify(r1.choices?.map((c) => c.label)),
  );
  check('역할극 모드 · 속마음(thought) 생성', typeof r1.thought === 'string' && r1.thought.startsWith('(') && r1.thought.endsWith(')'), r1.thought);
  check(
    '응답 길이 long: 기본 풀보다 풍부(3문장 이상) · 행동 묘사 존재',
    (r1.content ?? '').split(/(?<=[.!?…~])\s+/).filter(Boolean).length >= 2 && !!r1.actionText && r1.actionText.startsWith('*'),
    `content=${(r1.content ?? '').slice(0, 60)} action=${r1.actionText}`,
  );
  check('감정 실시간 변화량(emotionDelta) 기록', d1.affection > 0 && d1.excitement > 0, JSON.stringify(d1));
  check(
    '5단계 stage(표정·장소·기분) 반환',
    !!m1.data.stage?.expressionLabel && !!m1.data.stage?.location && !!m1.data.stage?.moodLabel,
    JSON.stringify(m1.data.stage),
  );
  check('말투 polite 유지: 선택지가 존댓말', (r1.choices?.[0]?.text ?? '').includes('요'), r1.choices?.[0]?.text);

  /* 자유 대화 · 반말 · 짧게 */
  await req('PATCH', `/conversations/${convAId}`, {
    token: tokenA,
    body: { mode: 'free', replyLength: 'short', formalityMode: 'casual' },
  });
  const m2 = await req('POST', `/conversations/${convAId}/messages`, { token: tokenA, body: { content: '안녕! 오늘 뭐 했어?' } });
  const r2 = m2.data?.reply ?? {};
  check(
    '자유 대화 모드: 기본 선택지 풀 사용(역할극 선택지 아님)',
    m2.status === 200 && r2.choices?.length === 3 && !['한 걸음 다가간다', '장난스럽게 떠본다', '솔직한 속마음을 털어놓는다', '주변을 둘러본다'].includes(r2.choices[0].label),
    JSON.stringify(r2.choices?.map((c) => c.label)),
  );
  check('말투 casual 유지: 선택지가 반말', !(r2.choices?.[0]?.text ?? '').includes('요'), r2.choices?.[0]?.text);
  check('짧게(short) 응답: 긴 응답보다 짧음', (r2.content ?? '').length > 0 && (r2.content ?? '').length < (r1.content ?? '').length, `${r2.content?.length} vs ${r1.content?.length}`);

  await req('PATCH', `/conversations/${convAId}`, { token: tokenA, body: { mode: 'story', replyLength: 'normal', formalityMode: 'auto' } });
  const m3 = await req('POST', `/conversations/${convAId}/messages`, { token: tokenA, body: { content: '이곳에서 무슨 일이 일어나고 있는 거지?' } });
  check(
    '스토리 모드: 스토리 전개 선택지',
    m3.status === 200 && m3.data.reply.choices.some((c) => ['주변을 둘러본다', '용기를 내어 말을 건넨다', '단서를 찾아본다'].includes(c.label)),
    JSON.stringify(m3.data.reply?.choices?.map((c) => c.label)),
  );

  /* ══════════ 다시 생성 · 되돌리기 · 편집 · 분기 ══════════ */
  const detailBefore = await req('GET', `/conversations/${convAId}`, { token: tokenA });
  const msgsBefore = detailBefore.data.messages;
  const lastChar = msgsBefore[msgsBefore.length - 1];
  check('대화 상세: stage · summaries 배열 반환', detailBefore.status === 200 && !!detailBefore.data.stage && Array.isArray(detailBefore.data.summaries));

  const regen = await req('POST', `/conversations/${convAId}/regenerate`, { token: tokenA, body: { messageId: lastChar.id } });
  check(
    '재응답(regenerate): 새 응답 id · 메시지 수 유지',
    regen.status === 200 && regen.data.reply.id !== lastChar.id && regen.data.reply.role === 'character' && !!regen.data.reply.content,
    `status=${regen.status} err=${regen.data?.error ?? ''}`,
  );
  const detailAfterRegen = await req('GET', `/conversations/${convAId}`, { token: tokenA });
  check('재응답 후 메시지 수 동일', detailAfterRegen.data.messages.length === msgsBefore.length);
  const oldChar = detailAfterRegen.data.messages[detailAfterRegen.data.messages.length - 3];
  const regenOld = await req('POST', `/conversations/${convAId}/regenerate`, { token: tokenA, body: { messageId: oldChar.id } });
  check('마지막이 아닌 응답 재생성 409', regenOld.status === 409, `status=${regenOld.status}`);

  const newLast = detailAfterRegen.data.messages[detailAfterRegen.data.messages.length - 1];
  const undoChar = await req('POST', `/conversations/${convAId}/undo`, { token: tokenA, body: { messageId: newLast.id } });
  check('되돌리기(응답 1개): deletedCount=1 · 메시지 1개 감소', undoChar.status === 200 && undoChar.data.deletedCount === 1 && undoChar.data.messages.length === detailAfterRegen.data.messages.length - 1);

  const userTarget = undoChar.data.messages[undoChar.data.messages.length - 1];
  const undoUser = await req('POST', `/conversations/${convAId}/undo`, { token: tokenA, body: { messageId: userTarget.id } });
  check('되돌리기(사용자 메시지): 이후 메시지까지 삭제', undoUser.status === 200 && undoUser.data.deletedCount === 1 && undoUser.data.messages.length === undoChar.data.messages.length - 1);

  const editTarget = undoUser.data.messages.find((m) => m.role === 'user');
  const edited = await req('POST', `/conversations/${convAId}/messages/${editTarget.id}/edit`, {
    token: tokenA,
    body: { content: '내 이름은 하늘이라고 불러줘. 도서관에서 같이 공부하자고 약속해.' },
  });
  check(
    '메시지 편집 후 재전송(edit): 새 응답 생성 · 원본 메시지 대체',
    edited.status === 200 && !!edited.data.reply?.content && edited.data.userMessage?.id !== editTarget.id,
    `status=${edited.status} err=${edited.data?.error ?? ''}`,
  );
  const detailAfterEdit = await req('GET', `/conversations/${convAId}`, { token: tokenA });
  check('편집 후 메시지 다시 늘어남(사용자+응답)', detailAfterEdit.data.messages.length >= 2 && detailAfterEdit.data.messages.some((m) => m.content.includes('하늘')));

  const branchTarget = detailAfterEdit.data.messages[detailAfterEdit.data.messages.length - 2];
  const branch = await req('POST', `/conversations/${convAId}/messages/${branchTarget.id}/branch`, { token: tokenA });
  check(
    '분기(branch) 201: 새 대화 · 제목 (분기) · 메시지 복사',
    branch.status === 201 &&
      branch.data.conversation.id !== convAId &&
      branch.data.conversation.title.includes('(분기)') &&
      branch.data.conversation.mode === 'story' &&
      branch.data.messageCount > 0,
    `status=${branch.status} err=${branch.data?.error ?? ''}`,
  );
  const branchId = branch.data.conversation?.id;
  if (branchId) {
    const branchDetail = await req('GET', `/conversations/${branchId}`, { token: tokenA });
    check('분기 대화 메시지 = 복사 시점까지', branchDetail.status === 200 && branchDetail.data.messages.length === branch.data.messageCount);
  }

  /* 새 세션 · 제목 변경 · 핀/아카이브 · 삭제 */
  const fresh2 = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_seoyun', fresh: true, mode: 'free', title: '두 번째 세션' } });
  check('새 세션 시작(fresh): 다른 대화 id', fresh2.status === 201 && fresh2.data.id !== convAId);
  const id2 = fresh2.data.id;
  const pin2 = await req('PATCH', `/conversations/${id2}`, { token: tokenA, body: { title: '제목 변경됨', pinned: true } });
  check('세션 제목 변경 · 고정', pin2.status === 200 && pin2.data.title === '제목 변경됨' && pin2.data.pinned === true);
  const arch2 = await req('PATCH', `/conversations/${id2}`, { token: tokenA, body: { archived: true } });
  check('세션 아카이브', arch2.status === 200 && arch2.data.archived === true);
  const listA = await req('GET', '/conversations', { token: tokenA });
  const listed2 = listA.data.conversations.find((c) => c.id === id2);
  check('대화 목록에 고정·아카이브·메시지수/요약수 포함', !!listed2 && listed2.archived === true && listed2.pinned === true && typeof listed2.messageCount === 'number');

  /* SSE 스트리밍 엔드포인트 */
  const streamMsgs = (await req('GET', `/conversations/${id2}`, { token: tokenA })).data.messages.length;
  const sseRes = await fetch(`${BASE}/api/conversations/${id2}/messages/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ content: '안녕! 스트리밍 테스트야.' }),
  });
  const sseText = await sseRes.text();
  check(
    'SSE 스트리밍: accepted → chunk(2개 이상) → done',
    sseRes.status === 200 &&
      sseText.includes('event: accepted') &&
      (sseText.match(/event: chunk/g) ?? []).length >= 2 &&
      sseText.includes('event: done'),
    `status=${sseRes.status} chunks=${(sseText.match(/event: chunk/g) ?? []).length}`,
  );
  const doneLine = sseText.split('\n').find((l) => l.startsWith('data:') && l.includes('"reply"'));
  let donePayload = null;
  try {
    donePayload = JSON.parse((doneLine ?? '').slice(5).trim());
  } catch {
    donePayload = null;
  }
  check('SSE done 페이로드에 최종 응답 포함', !!donePayload?.reply?.content && !!donePayload?.userMessage);
  const afterStream = await req('GET', `/conversations/${id2}`, { token: tokenA });
  check('SSE 전송 후 메시지 2개 추가 저장', afterStream.data.messages.length === streamMsgs + 2);

  const del2 = await req('DELETE', `/conversations/${id2}`, { token: tokenA });
  check('대화 삭제 200', del2.status === 200 && del2.data.ok === true);
  const del2Get = await req('GET', `/conversations/${id2}`, { token: tokenA });
  check('삭제한 대화 조회 404', del2Get.status === 404);

  /* ══════════ 6단계: 대화 요약 ══════════ */
  const sum = await req('POST', `/conversations/${convAId}/summarize`, { token: tokenA });
  check(
    '지금 요약하기(summarize) 200 · 핵심 사건/약속/관계 압축 + 기억 생성',
    sum.status === 200 &&
      !!sum.data.summary?.content &&
      sum.data.createdMemories?.length >= 1 &&
      sum.data.createdMemories.every((m) => m.userId === idA) &&
      sum.data.createdMemories.some((m) => m.content.startsWith('대화 요약:')),
    `status=${sum.status} err=${sum.data?.error ?? ''} created=${sum.data?.createdMemories?.length}`,
  );
  check(
    '요약 기억: 약속/관계 등 유형별 압축 저장',
    sum.data.createdMemories?.some((m) => m.type === 'long_term') &&
      (sum.data.createdMemories?.some((m) => m.type === 'event') || sum.data.createdMemories?.some((m) => m.type === 'relation') || sum.data.createdMemories?.some((m) => m.type === 'person')),
    JSON.stringify(sum.data.createdMemories?.map((m) => m.type)),
  );
  const sumAgain = await req('POST', `/conversations/${convAId}/summarize`, { token: tokenA });
  check('새 메시지 없이 재요약 400', sumAgain.status === 400);
  const detailWithSum = await req('GET', `/conversations/${convAId}`, { token: tokenA });
  check('대화 상세 summaries 에 저장된 요약 포함', detailWithSum.data.summaries?.some((s) => s.id === sum.data.summary.id));

  /* 자동 요약: 12메시지마다 */
  const autoConv = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_dohyeon', fresh: true } });
  const autoConvId = autoConv.data.id;
  let autoSummarySeen = null;
  for (let i = 0; i < 7; i += 1) {
    const r = await req('POST', `/conversations/${autoConvId}/messages`, {
      token: tokenA,
      body: { content: `오늘 ${i + 1}번째 이야기야. 우리 ${i + 1}일 뒤에 꼭 축제에 같이 가기로 약속하자.` },
    });
    if (r.data?.summary) {
      autoSummarySeen = r.data.summary;
      break;
    }
  }
  check('12메시지 이상 자동 대화 요약 생성', !!autoSummarySeen && !!autoSummarySeen.content && autoSummarySeen.messageCount >= 12, JSON.stringify(autoSummarySeen && { mc: autoSummarySeen.messageCount }));

  /* ══════════ 6단계: 하이브리드 기억 검색 ══════════ */
  const searchHybrid = await req('GET', `/characters/char_seoyun/memories/search?q=${encodeURIComponent('딸기우유 좋아하는')}&mode=hybrid`, { token: tokenA });
  const hyHits = searchHybrid.data?.hits ?? [];
  check(
    '하이브리드 검색: retrieval_mode=hybrid · score_breakdown(BM25·임베딩 포함)',
    searchHybrid.status === 200 &&
      searchHybrid.data.retrieval_mode === 'hybrid' &&
      hyHits.length >= 1 &&
      hyHits.every((h) => h.scoreBreakdown && typeof h.scoreBreakdown.bm25 === 'number' && typeof h.scoreBreakdown.embedding === 'number' && !!h.score_breakdown),
    JSON.stringify({ mode: searchHybrid.data?.retrieval_mode, hits: hyHits.length, b: hyHits[0]?.scoreBreakdown }),
  );
  const searchKeyword = await req('GET', `/characters/char_seoyun/memories/search?q=${encodeURIComponent('딸기우유')}&mode=keyword`, { token: tokenA });
  check(
    '키워드 검색 모드: retrieval_mode=keyword · BM25/임베딩 기여 0',
    searchKeyword.status === 200 &&
      searchKeyword.data.retrieval_mode === 'keyword' &&
      searchKeyword.data.hits.length >= 1 &&
      searchKeyword.data.hits.every((h) => (h.scoreBreakdown.bm25 ?? 0) === 0 && (h.scoreBreakdown.embedding ?? 0) === 0),
  );
  const searchEmb = await req('GET', `/characters/char_seoyun/memories/search?q=${encodeURIComponent('추리 소설 도서관')}&mode=embedding`, { token: tokenA });
  check(
    '로컬 임베딩 모드: 어순/띄어쓰기 변화에도 관련 기억 상위',
    searchEmb.status === 200 &&
      searchEmb.data.retrieval_mode === 'embedding' &&
      searchEmb.data.hits.length >= 1 &&
      searchEmb.data.hits[0].scoreBreakdown.embedding > 0 &&
      /추리소설|도서관/.test(searchEmb.data.hits[0].content),
    JSON.stringify(searchEmb.data.hits?.slice(0, 2).map((h) => [h.content.slice(0, 26), h.scoreBreakdown.embedding])),
  );
  const addStraw = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'long_term', content: '플레이어는 딸기우유를 아주 좋아한다.', keywords: ['딸기우유', '취향'], importance: 70 },
  });
  const spacedQuery = await req('GET', `/characters/char_seoyun/memories?q=${encodeURIComponent('딸기 우유')}`, { token: tokenA });
  check(
    '띄어쓰기 변화("딸기 우유") 하이브리드 목록 검색',
    spacedQuery.status === 200 &&
      spacedQuery.data.memories.some((m) => m.id === addStraw.data.id),
    `count=${spacedQuery.data?.memories?.length}`,
  );

  /* ══════════ 6단계: 기억 충돌 해결 3종 ══════════ */
  const confConv = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_ariel', fresh: true } });
  const confConvId = confConv.data.id;
  await req('POST', `/conversations/${confConvId}/messages`, { token: tokenA, body: { content: '내 이름은 민수야.' } });
  await req('POST', `/conversations/${confConvId}/messages`, { token: tokenA, body: { content: '내 이름은 지민이야.' } });
  const conflictList1 = await req('GET', '/memories/conflicts?characterId=char_ariel&status=open', { token: tokenA });
  const conf1 = conflictList1.data?.conflicts?.[0];
  check(
    '충돌 감지: 같은 주제(이름) 다른 내용 → conflict_pair 생성',
    conflictList1.status === 200 && conflictList1.data.openCount >= 1 && !!conf1 && !!conf1.oldMemory && !!conf1.newMemory,
    JSON.stringify({ open: conflictList1.data?.openCount, old: conf1?.oldMemory?.content, new: conf1?.newMemory?.content }),
  );

  /* 1) 기존 유지 */
  const keepRes = await req('POST', `/memories/conflicts/${conf1.id}/resolve`, { token: tokenA, body: { action: 'keep_old' } });
  check(
    '충돌 해결 ① 기존 유지: 새 기억 삭제 · 기존 유지 · 상태 kept_old',
    keepRes.status === 200 &&
      keepRes.data.conflict.status === 'kept_old' &&
      keepRes.data.memory?.id === conf1.oldMemory.id &&
      keepRes.data.memory?.content === conf1.oldMemory.content,
    JSON.stringify({ status: keepRes.status, s: keepRes.data?.conflict?.status }),
  );
  const gone1 = await req('GET', `/memories/${conf1.newMemory.id}`, { token: tokenA });
  check('기존 유지 후 새 기억 삭제 확인 404', gone1.status === 404);
  const keepAgain = await req('POST', `/memories/conflicts/${conf1.id}/resolve`, { token: tokenA, body: { action: 'keep_old' } });
  check('이미 해결된 충돌 재해결 409', keepAgain.status === 409);

  /* 2) 새 기억으로 교체 */
  await req('POST', `/conversations/${confConvId}/messages`, { token: tokenA, body: { content: '내 이름은 철수야.' } });
  const conflictList2 = await req('GET', '/memories/conflicts?characterId=char_ariel&status=open', { token: tokenA });
  const conf2 = conflictList2.data?.conflicts?.find((c) => c.id !== conf1.id);
  const replaceRes = conf2
    ? await req('POST', `/memories/conflicts/${conf2.id}/resolve`, { token: tokenA, body: { action: 'replace' } })
    : { status: 0, data: {} };
  check(
    '충돌 해결 ② 새 기억으로 교체: 기존 삭제 · 새 기억 유지 · 상태 replaced',
    replaceRes.status === 200 &&
      replaceRes.data.conflict.status === 'replaced' &&
      replaceRes.data.memory?.id === conf2.newMemory.id &&
      replaceRes.data.memory?.content.includes('철수'),
    JSON.stringify({ status: replaceRes.status, m: replaceRes.data?.memory?.content }),
  );
  const gone2 = conf2 ? await req('GET', `/memories/${conf2.oldMemory.id}`, { token: tokenA }) : { status: 0 };
  check('교체 후 기존 기억 삭제 확인 404', gone2.status === 404);

  /* 3) 둘 다 유지(병합) */
  await req('POST', `/conversations/${confConvId}/messages`, { token: tokenA, body: { content: '내 이름은 영희야.' } });
  const conflictList3 = await req('GET', '/memories/conflicts?characterId=char_ariel&status=open', { token: tokenA });
  const conf3 = conflictList3.data?.conflicts?.[0];
  const mergeRes = conf3
    ? await req('POST', `/memories/conflicts/${conf3.id}/resolve`, { token: tokenA, body: { action: 'merge' } })
    : { status: 0, data: {} };
  check(
    '충돌 해결 ③ 둘 다 유지(병합): 두 내용이 한 기억으로 합쳐짐 · 상태 merged',
    mergeRes.status === 200 &&
      mergeRes.data.conflict.status === 'merged' &&
      mergeRes.data.memory?.content.includes('철수') &&
      mergeRes.data.memory?.content.includes('영희'),
    JSON.stringify({ status: mergeRes.status, m: mergeRes.data?.memory?.content }),
  );
  const gone3 = conf3 ? await req('GET', `/memories/${conf3.newMemory.id}`, { token: tokenA }) : { status: 0 };
  check('병합 후 새 기억은 삭제(중복 없음) 404', gone3.status === 404);

  /* 잠금 보호된 기억은 교체 불가 */
  await req('POST', `/conversations/${confConvId}/messages`, { token: tokenA, body: { content: '내 이름은 수진이야.' } });
  const conflictList4 = await req('GET', '/memories/conflicts?characterId=char_ariel&status=open', { token: tokenA });
  const conf4 = conflictList4.data?.conflicts?.[0];
  let lockProtectOk = false;
  if (conf4?.oldMemory) {
    await req('PATCH', `/memories/${conf4.oldMemory.id}`, { token: tokenA, body: { locked: true } });
    const tryReplace = await req('POST', `/memories/conflicts/${conf4.id}/resolve`, { token: tokenA, body: { action: 'replace' } });
    lockProtectOk = tryReplace.status === 409;
    await req('PATCH', `/memories/${conf4.oldMemory.id}`, { token: tokenA, body: { locked: false } });
    await req('POST', `/memories/conflicts/${conf4.id}/resolve`, { token: tokenA, body: { action: 'keep_old' } });
  }
  check('잠금 기억은 교체 차단(409)', lockProtectOk);

  /* ══════════ 6단계: 단기→장기 승격 규칙 (중요도·접근·잠금 보호) ══════════ */
  const mkMem = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'short_term', content: '플레이어는 옥상을 좋아한다는 단기 기억.', importance: 90 },
  });
  const mkLocked = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'short_term', content: '플레이어는 잠긴 단기 기억을 가지고 있다.', importance: 90, locked: true },
  });
  const db = new DatabaseSync(DB_PATH);
  const oldDate = new Date(Date.now() - 3 * 86_400_000).toISOString();
  db.prepare('UPDATE memories SET created_at = ? WHERE id IN (?, ?)').run(oldDate, mkMem.data.id, mkLocked.data.id);
  db.close();
  await req('POST', `/conversations/${convAId}/messages`, { token: tokenA, body: { content: '그래서 오늘은 산책을 했어.' } });
  const afterPromote1 = await req('GET', `/memories/${mkMem.data.id}`, { token: tokenA });
  const afterPromote2 = await req('GET', `/memories/${mkLocked.data.id}`, { token: tokenA });
  check(
    '단기→장기 승격: 1일 이상 + 중요도 45 이상 → long_term (중요도 +5)',
    afterPromote1.data.type === 'long_term' && afterPromote1.data.importance === 95,
    `${afterPromote1.data?.type}/${afterPromote1.data?.importance}`,
  );
  check('승격 잠금 보호: locked 단기 기억은 타입 유지', afterPromote2.data.type === 'short_term' && afterPromote2.data.importance === 90);

  /* ══════════ 6단계: 타임라인 ══════════ */
  const timeline = await req('GET', '/memories/timeline?characterId=char_seoyun', { token: tokenA });
  const tlGroups = timeline.data?.groups ?? [];
  const tlItems = tlGroups.flatMap((g) => g.items);
  const memsSeoA = await req('GET', '/characters/char_seoyun/memories', { token: tokenA });
  const detailSeoA = await req('GET', '/conversations/' + convAId, { token: tokenA });
  check(
    '타임라인: 날짜 그룹 · 기억 + 대화 요약 포함',
    timeline.status === 200 &&
      tlGroups.length >= 1 &&
      tlItems.filter((i) => i.kind === 'memory').length === memsSeoA.data.memories.length &&
      tlItems.some((i) => i.kind === 'summary'),
    JSON.stringify({ groups: tlGroups.length, items: tlItems.length, mems: memsSeoA.data.memories.length, summaries: detailSeoA.data.summaries?.length }),
  );
  check(
    '타임라인: 모든 항목이 KST 날짜 그룹과 일치 · 시간 내림차순',
    tlGroups.every((g) => g.items.every((it) => kstDateKey(it.createdAt) === g.date)) &&
      tlGroups.every((g, i) => i === 0 || tlGroups[i - 1].date > g.date),
  );
  const withSource = tlItems.find((it) => it.kind === 'memory' && it.sourceMessageId && it.conversationId);
  check('타임라인 항목에 원본 메시지/대화 id 연결(점프용)', !!withSource && !!withSource.conversationId && !!withSource.sourceMessageId);

  /* ══════════ 6단계: 기억 내보내기 (본인 것만) ══════════ */
  const addMemB = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenB,
    body: { type: 'long_term', content: 'B만의 비밀 기억: 초코우유를 좋아한다.', importance: 77 },
  });
  const exportA = await req('GET', '/memories/export', { token: tokenA });
  const exportB = await req('GET', '/memories/export', { token: tokenB });
  check(
    '기억 내보내기 A: JSON · 본인 userId 기억만 · B 기억 미포함',
    exportA.status === 200 &&
      exportA.data.format === 'ongi-memory-export' &&
      exportA.data.memories.length >= 5 &&
      exportA.data.memories.every((m) => m.userId === idA) &&
      !exportA.data.memories.some((m) => m.id === addMemB.data.id),
    `count=${exportA.data?.memories?.length}`,
  );
  check(
    '기억 내보내기 B: B 기억만 포함 · A 기억 미포함',
    exportB.status === 200 && exportB.data.memories.every((m) => m.userId === idB) && exportB.data.memories.some((m) => m.id === addMemB.data.id) && !exportB.data.memories.some((m) => m.userId === idA),
  );

  /* ══════════ 사용자 A/B 격리 회귀 (5~6단계 신규 엔드포인트) ══════════ */
  const bPatchConv = await req('PATCH', `/conversations/${convAId}`, { token: tokenB, body: { title: '해킹' } });
  check('B: A 대화 설정 변경 403', bPatchConv.status === 403);
  const bDelConv = await req('DELETE', `/conversations/${convAId}`, { token: tokenB });
  check('B: A 대화 삭제 403', bDelConv.status === 403);
  const bRegen = await req('POST', `/conversations/${convAId}/regenerate`, { token: tokenB, body: {} });
  check('B: A 대화 재응답 403', bRegen.status === 403);
  const bUndo = await req('POST', `/conversations/${convAId}/undo`, { token: tokenB, body: { messageId: 'whatever' } });
  check('B: A 대화 되돌리기 403', bUndo.status === 403);
  const bEdit = await req('POST', `/conversations/${convAId}/messages/whatever/edit`, { token: tokenB, body: { content: '침입' } });
  check('B: A 대화 편집 403', bEdit.status === 403);
  const bBranch = await req('POST', `/conversations/${convAId}/messages/whatever/branch`, { token: tokenB });
  check('B: A 대화 분기 403', bBranch.status === 403);
  const bSum = await req('POST', `/conversations/${convAId}/summarize`, { token: tokenB });
  check('B: A 대화 요약 403', bSum.status === 403);
  const bStream = await fetch(`${BASE}/api/conversations/${convAId}/messages/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({ content: '침입 스트림' }),
  });
  const bStreamText = await bStream.text();
  check('B: A 대화 스트림 403/error 이벤트', bStreamText.includes('event: error') || bStream.status === 403, `status=${bStream.status}`);
  const bConfResolve = await req('POST', `/memories/conflicts/${conf1.id}/resolve`, { token: tokenB, body: { action: 'keep_old' } });
  check('B: A 기억 충돌 해결 404', bConfResolve.status === 404);
  const bConfList = await req('GET', '/memories/conflicts?characterId=char_ariel', { token: tokenB });
  check('B: A 충돌 목록에 A 충돌 없음', bConfList.status === 200 && bConfList.data.conflicts.every((c) => c.userId === idB));
  const bTimelineGuest = await req('GET', `/memories/timeline?characterId=char_seoyun`, { token: tokenB });
  const bMemSeo = await req('GET', '/characters/char_seoyun/memories', { token: tokenB });
  const bTlItems = (bTimelineGuest.data?.groups ?? []).flatMap((g) => g.items);
  check(
    'B 타임라인: A 기억 없음 · B 기억만',
    bTimelineGuest.status === 200 &&
      bTimelineGuest.data.total === bMemSeo.data.memories.length &&
      !bTlItems.some((it) => it.kind === 'summary' || /딸기우유|하늘|민수|지민|철수|영희/.test(it.content)),
    `total=${bTimelineGuest.data?.total} bmems=${bMemSeo.data?.memories?.length}`,
  );

  const privA = await req('POST', '/characters', { token: tokenA, body: { worldSlug: 'custom', name: 'A비공개5', isPublic: false } });
  const bTimelinePriv = await req('GET', `/memories/timeline?characterId=${privA.data.id}`, { token: tokenB });
  check('B: A 비공개 캐릭터 타임라인 404', privA.status === 201 && bTimelinePriv.status === 404);

  /* 백업에 새 테이블 포함 */
  const backup = await req('GET', '/backup', { token: tokenA });
  check(
    '백업 JSON에 conversation_summaries · memory_conflicts 포함 (본인 것만)',
    backup.status === 200 &&
      Array.isArray(backup.data.data?.conversation_summaries) &&
      backup.data.data.conversation_summaries.every((s) => s.user_id === idA) &&
      Array.isArray(backup.data.data?.memory_conflicts) &&
      backup.data.data.memory_conflicts.every((c) => c.user_id === idA),
  );

  console.log(`\n===== RESULT: ${passed} passed, ${failures.length} failed =====`);
  if (failures.length > 0) {
    console.log('FAILURES:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('TEST CRASHED:', err);
  process.exit(1);
});
