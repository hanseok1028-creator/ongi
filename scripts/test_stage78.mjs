/**
 * 온기(Ongi) 7~8단계 백엔드 API 검증 스크립트
 * 실행: node --experimental-sqlite scripts/test_stage78.mjs [baseUrl] [dbPath]
 * 검증 범위:
 *   7단계 — 관계 동적 갱신(칭찬/험담/약속), 직접 편집(시드 보호 + 사용자 오버라이드), 관계 배지/로그,
 *           비밀 접근 제어(API 마스킹, 신뢰도+직접질문/키워드 공개 조건, shared_with 명시 공유, 공개 로그)
 *   8단계 — 사용자별 격리 세계 시계, 시간 경과 시 일정/장소/기분 변화, 미접속 자율 사건(world_events+memories+관계+선제연락),
 *           부재 중 요약, 단체 대화(2~3명, 독립 기억 참조 + 비밀 미유출)
 *   공통   — 사용자 A/B 격리, 백업 포함 범위
 */
const BASE = process.argv[2] || 'http://127.0.0.1:8793';
const DB_PATH = process.argv[3] || process.env.DB_PATH || '/workspace/ai-roleplay/.tmp-test/ongi-s78.db';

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
  return { status: res.status, data: data ?? {}, raw: text };
}

const rand = Math.random().toString(36).slice(2, 7);
const userA = `stage7a_${rand}`;
const userB = `stage7b_${rand}`;
const password = 'secret123';

async function main() {
  console.log(`\n=== 온기(Ongi) 7~8단계 API 테스트 (${BASE}) ===\n`);

  const health = await req('GET', '/health');
  check('GET /health 200 · 로컬 엔진', health.status === 200 && health.data.ok === true && health.data.engine.engine === 'local');

  const regA = await req('POST', '/auth/register', { body: { username: userA, password, displayName: '알파78' } });
  const regB = await req('POST', '/auth/register', { body: { username: userB, password, displayName: '베타78' } });
  check('회원가입 A/B 201', regA.status === 201 && regB.status === 201 && !!regA.data.token && !!regB.data.token);
  const tokenA = regA.data.token;
  const tokenB = regB.data.token;
  const idA = regA.data.user.id;
  const idB = regB.data.user.id;

  /* ══════════════ 7단계: 관계 그래프/배지 + 시드 보호 ============== */
  const relA0 = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const relB0 = await req('GET', '/worlds/academy/relations', { token: tokenB });
  const seoToDoA0 = relA0.data?.relations?.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  const doToSeoA0 = relA0.data?.relations?.find((r) => r.fromCharacterId === 'char_dohyeon' && r.toCharacterId === 'char_seoyun');
  check(
    '세계관 관계 그래프: 노드 2 · 양방향 관계 2 · 배지/수치 포함',
    relA0.status === 200 &&
      relA0.data.nodes?.length === 2 &&
      relA0.data.relations?.length >= 2 &&
      !!seoToDoA0 &&
      seoToDoA0.intimacy === 64 &&
      seoToDoA0.trust === 74 &&
      seoToDoA0.conflict === 22 &&
      !!seoToDoA0.badge?.label &&
      !!doToSeoA0?.badge,
    JSON.stringify({ status: relA0.status, nodes: relA0.data?.nodes?.length, rels: relA0.data?.relations?.length, seo: seoToDoA0 }),
  );
  check(
    '관계 배지 규칙: 학원물 신뢰 관계 = 신뢰하는 동료 / 판타지 대립 = 라이벌',
    seoToDoA0?.badge?.key === 'trusted',
    `${seoToDoA0?.badge?.key} ${seoToDoA0?.badge?.label}`,
  );
  const relFantasy = await req('GET', '/worlds/fantasy/relations', { token: tokenA });
  const arielKairen = relFantasy.data?.relations?.find((r) => r.fromCharacterId === 'char_ariel' && r.toCharacterId === 'char_kairen');
  check(
    '판타지 관계 배지: 갈등 62 → 라이벌',
    relFantasy.status === 200 && arielKairen?.badge?.key === 'rival' && arielKairen.badge.label === '라이벌',
    JSON.stringify(arielKairen?.badge),
  );
  check(
    '시드 기본 관계는 user_id NULL · isOverride false',
    seoToDoA0?.userId === null && seoToDoA0?.isOverride === false,
  );

  /* ── 대화 내용에 따른 관계 동적 갱신 (칭찬) ── */
  const convSeoyun = await req('POST', '/conversations', {
    token: tokenA,
    body: { characterId: 'char_seoyun', fresh: true, title: '서윤과의 대화' },
  });
  const convSeoyunId = convSeoyun.data.id;
  check('A: 한서윤 대화 시작 201', convSeoyun.status === 201 && !!convSeoyunId);

  const praise = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '도현이 진짜 멋있고 잘했어. 최고야, 도현이를 정말 좋아해.' },
  });
  const praiseUpdate = (praise.data?.relationUpdates ?? []).find(
    (u) => u.fromCharacterId === 'char_seoyun' && u.toCharacterId === 'char_dohyeon',
  );
  check(
    '대화 칭찬 → 서윤→도현 관계 실시간 갱신 (친밀도/신뢰 상승, 갈등 하락)',
    praise.status === 200 &&
      !!praiseUpdate &&
      praiseUpdate.kind === 'praise' &&
      praiseUpdate.deltaIntimacy > 0 &&
      praiseUpdate.deltaTrust > 0 &&
      praiseUpdate.deltaConflict < 0,
    JSON.stringify(praiseUpdate),
  );
  const relA1 = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const seoToDoA1 = relA1.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  check(
    '갱신된 관계 저장: 사용자 A 오버라이드(isOverride) · 수치 증가 · 시드 base 보존(64/74/22)',
    seoToDoA1?.isOverride === true &&
      seoToDoA1.userId === idA &&
      seoToDoA1.intimacy === seoToDoA0.intimacy + praiseUpdate.deltaIntimacy &&
      seoToDoA1.trust === seoToDoA0.trust + praiseUpdate.deltaTrust &&
      seoToDoA1.base?.intimacy === 64 &&
      seoToDoA1.base?.trust === 74 &&
      seoToDoA1.base?.conflict === 22,
    JSON.stringify({ int: seoToDoA1?.intimacy, trust: seoToDoA1?.trust, base: seoToDoA1?.base }),
  );
  const relB1 = await req('GET', '/worlds/academy/relations', { token: tokenB });
  const seoToDoB1 = relB1.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  check(
    '사용자 격리: A의 관계 갱신이 B의 관계에 섞이지 않음 (B는 시드 기본값 64/74/22)',
    seoToDoB1?.intimacy === 64 && seoToDoB1?.trust === 74 && seoToDoB1?.conflict === 22 && seoToDoB1?.isOverride === false,
    JSON.stringify({ int: seoToDoB1?.intimacy, isOverride: seoToDoB1?.isOverride }),
  );

  /* ── 험담/갈등 + 약속 갱신 ── */
  const gossip = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '솔직히 도현이는 싫어. 거짓말쟁이고 어제 싸웠어.' },
  });
  const gossipUpdate = (gossip.data?.relationUpdates ?? []).find(
    (u) => u.fromCharacterId === 'char_seoyun' && u.toCharacterId === 'char_dohyeon',
  );
  check(
    '대화 험담/갈등 → 갈등 상승 · 친밀도/신뢰 하락',
    gossip.status === 200 &&
      !!gossipUpdate &&
      ['gossip', 'conflict'].includes(gossipUpdate.kind) &&
      gossipUpdate.deltaConflict > 0 &&
      gossipUpdate.deltaIntimacy < 0 &&
      gossipUpdate.deltaTrust < 0,
    JSON.stringify(gossipUpdate),
  );
  const promiseMsg = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '도현이랑 주말에 같이 농구하자고 약속했어.' },
  });
  const promiseUpdate = (promiseMsg.data?.relationUpdates ?? []).find(
    (u) => u.fromCharacterId === 'char_seoyun' && u.toCharacterId === 'char_dohyeon',
  );
  check(
    '대화 약속 → 친밀도/신뢰 상승 · 약속 이벤트 로그',
    promiseMsg.status === 200 && !!promiseUpdate && promiseUpdate.kind === 'promise' && promiseUpdate.deltaIntimacy > 0 && promiseUpdate.deltaTrust > 0,
    JSON.stringify(promiseUpdate),
  );
  const relA2 = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const eventsSeoDo = relA2.data.events.filter((e) => e.fromCharacterId === 'char_seoyun' && e.toCharacterId === 'char_dohyeon');
  check(
    '관계 사건 로그(relation_events): 칭찬·험담/갈등·약속 기록 축적',
    eventsSeoDo.some((e) => e.kind === 'praise') &&
      eventsSeoDo.some((e) => e.kind === 'gossip' || e.kind === 'conflict') &&
      eventsSeoDo.some((e) => e.kind === 'promise') &&
      eventsSeoDo.every((e) => e.userId === idA),
    JSON.stringify(eventsSeoDo.map((e) => e.kind)),
  );

  /* ── 관계 직접 편집 + 시드 기본값 보호 + 초기화 ── */
  const baseId = seoToDoA0.id;
  const editRes = await req('PATCH', `/relations/${baseId}`, {
    token: tokenA,
    body: { intimacy: 92, trust: 90, conflict: 4, relationType: '절친 · 연인 후보', summary: '직접 편집한 관계: 서로가 가장 소중한 사이' },
  });
  check(
    '관계 직접 편집: 시드 행 대신 사용자 오버라이드 생성 · 수치/배지 반영',
    editRes.status === 200 &&
      editRes.data.ok === true &&
      editRes.data.overridden === true &&
      editRes.data.relation.isOverride === true &&
      editRes.data.relation.intimacy === 92 &&
      editRes.data.relation.trust === 90 &&
      editRes.data.relation.conflict === 4 &&
      !!editRes.data.relation.badge?.label,
    JSON.stringify({ status: editRes.status, rel: editRes.data?.relation && { i: editRes.data.relation.intimacy, u: editRes.data.relation.userId } }),
  );
  check(
    '시드 기본값 보호: 편집 응답의 base 는 원본 시드(64/74/22) 유지',
    editRes.data.base?.intimacy === 64 && editRes.data.base?.trust === 74 && editRes.data.base?.conflict === 22,
    JSON.stringify(editRes.data?.base),
  );
  const editOverrideId = editRes.data.relation.id;
  const relB2 = await req('GET', '/worlds/academy/relations', { token: tokenB });
  const seoToDoB2 = relB2.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  check(
    '격리: A 직접 편집이 B 관계에 영향 없음 (B는 여전히 64/74/22)',
    seoToDoB2?.intimacy === 64 && seoToDoB2?.trust === 74 && seoToDoB2?.conflict === 22,
  );
  const bEditA = await req('PATCH', `/relations/${editOverrideId}`, { token: tokenB, body: { intimacy: 10 } });
  check('B: A의 오버라이드 관계 편집 시도 404', bEditA.status === 404, `status=${bEditA.status}`);
  const manualLog = await req('GET', '/worlds/academy/relations', { token: tokenA });
  check(
    '직접 편집 로그(manual_edit) 기록',
    manualLog.data.events.some((e) => e.kind === 'manual_edit' && e.source === 'manual'),
  );
  const resetRes = await req('POST', `/relations/${editOverrideId}/reset`, { token: tokenA });
  check(
    '관계 초기화: 오버라이드 삭제 → 시드 기본값 복원(64/74/22)',
    resetRes.status === 200 &&
      resetRes.data.overridden === false &&
      resetRes.data.relation.intimacy === 64 &&
      resetRes.data.relation.trust === 74 &&
      resetRes.data.relation.conflict === 22 &&
      resetRes.data.relation.isOverride === false,
    JSON.stringify({ status: resetRes.status, rel: resetRes.data?.relation }),
  );
  const relA3 = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const seoToDoA3 = relA3.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  check(
    '초기화 후 A 관계도 시드 기본값으로 복원 · 시드 행은 수정되지 않음',
    seoToDoA3?.intimacy === 64 && seoToDoA3?.isOverride === false && seoToDoA3?.userId === null,
  );

  /* ══════════════ 7단계: 비밀 접근 제어 (Secret Gate) ============== */
  const secretSeoyun = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: {
      type: 'secret',
      content: '사실 무대 공포증이 있어서 사람들 앞에 서면 손이 떨린다.',
      keywords: ['무대 공포증', '사람들', '떨림'],
      importance: 84,
      accessScope: 'secret',
    },
  });
  check(
    'A: 한서윤 비밀 기억 생성 201 · sharedWith 기본 []',
    secretSeoyun.status === 201 && Array.isArray(secretSeoyun.data.sharedWith) && secretSeoyun.data.sharedWith.length === 0,
    `status=${secretSeoyun.status} shared=${JSON.stringify(secretSeoyun.data?.sharedWith)}`,
  );
  const secretSeoyunId = secretSeoyun.data.id;

  const selfSecrets = await req('GET', '/characters/char_seoyun/secrets', { token: tokenA });
  check(
    '본인(계정 관리) 시점 비밀 조회: 내용 표시 · revealedToPlayer false',
    selfSecrets.status === 200 &&
      selfSecrets.data.isSelf === true &&
      selfSecrets.data.secrets.some((s) => s.id === secretSeoyunId && s.content?.includes('무대 공포증') && s.revealedToPlayer === false),
  );
  const viewerSecrets = await req('GET', '/characters/char_seoyun/secrets?viewerCharacterId=char_dohyeon', { token: tokenA });
  check(
    '다른 캐릭터(도현) 시점 API: 비밀 내용 마스킹(content null) · 차단 개수 1 · 원문 미노출',
    viewerSecrets.status === 200 &&
      viewerSecrets.data.isSelf === false &&
      viewerSecrets.data.blockedCount >= 1 &&
      viewerSecrets.data.secrets.some((s) => s.id === secretSeoyunId && s.redacted === true && s.content === null) &&
      !viewerSecrets.raw.includes('무대 공포증') &&
      !viewerSecrets.raw.includes('손이 떨린다'),
    viewerSecrets.raw.slice(0, 200),
  );

  /* 비밀 공개 조건 1: 신뢰도 부족 + 직접 질문 → 미공개 */
  const lowTrust = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '너 숨기는 비밀 있어? 솔직히 말해봐.' },
  });
  check(
    '비밀 공개 조건 미충족(신뢰도 낮음): 직접 질문해도 미공개 · lockedCount ≥ 1',
    lowTrust.status === 200 &&
      (lowTrust.data.secretReveals ?? []).length === 0 &&
      (lowTrust.data.secretGate?.lockedCount ?? 0) >= 1 &&
      !lowTrust.data.reply.content.includes('무대 공포증') &&
      !(lowTrust.data.usedMemories ?? []).some((m) => m.content.includes('무대 공포증')),
    JSON.stringify({ trust: lowTrust.data?.emotions?.values?.trust, reveals: lowTrust.data?.secretReveals?.length }),
  );

  /* 비밀 공개 조건 2: 신뢰도 60 + 직접 질문 → 공개 + 로그 + 알림 칩 데이터 */
  const raiseTrust = await req('PATCH', '/characters/char_seoyun/emotions', {
    token: tokenA,
    body: { values: { trust: 60 } },
  });
  check('신뢰도 상승 패치 200 (trust 60)', raiseTrust.status === 200 && raiseTrust.data.values.trust === 60);
  const revealRes = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '너 비밀 있어? 솔직히 말해줘.' },
  });
  const reveal = (revealRes.data.secretReveals ?? [])[0];
  check(
    '비밀 공개 조건 충족(신뢰도 60 + 직접 질문): "비밀이 드러났어요!" 알림 + 비밀 내용 응답 반영',
    revealRes.status === 200 &&
      !!reveal &&
      reveal.label === '비밀이 드러났어요!' &&
      reveal.memoryId === secretSeoyunId &&
      reveal.conditionType === 'direct_question' &&
      reveal.content.includes('무대 공포증') &&
      revealRes.data.reply.content.includes('무대 공포증') &&
      (revealRes.data.secretGate?.revealedCount ?? 0) >= 1,
    JSON.stringify({ reveal, reply: revealRes.data?.reply?.content?.slice(0, 80) }),
  );
  const revealLogs = await req('GET', '/secret-reveals?world=academy&characterId=char_seoyun', { token: tokenA });
  check(
    '비밀 공개 로그(secret_reveals) 기록: conditionType · 조건 상세 · 공개 대상=플레이어',
    revealLogs.status === 200 &&
      revealLogs.data.reveals.some(
        (r) =>
          r.memoryId === secretSeoyunId &&
          r.conditionType === 'direct_question' &&
          /신뢰도 \d+/.test(r.conditionDetail) &&
          r.conditionDetail.includes('직접 질문') &&
          r.revealedToCharacterId === null &&
          r.memoryContent?.includes('무대 공포증'),
      ),
    JSON.stringify(revealLogs.data?.reveals?.slice(0, 1)),
  );
  const eventsA = await req('GET', '/worlds/academy/events', { token: tokenA });
  check(
    '세계 사건 로그에 secret_reveal 이벤트("비밀이 드러났어요!") 기록',
    eventsA.status === 200 && eventsA.data.events.some((e) => e.type === 'secret_reveal' && e.title.includes('비밀이 드러났어요!')),
  );
  const selfAfter = await req('GET', '/characters/char_seoyun/secrets', { token: tokenA });
  check(
    '공개 후 비밀 상태: revealedToPlayer true · 다른 캐릭터(도현) 시점은 여전히 차단',
    selfAfter.data.secrets.find((s) => s.id === secretSeoyunId)?.revealedToPlayer === true,
  );
  const viewerAfter = await req('GET', '/characters/char_seoyun/secrets?viewerCharacterId=char_dohyeon', { token: tokenA });
  check(
    '플레이어 공개 ≠ 다른 캐릭터 공유: 도현 시점 여전히 redacted (원문 미노출)',
    viewerAfter.data.secrets.find((s) => s.id === secretSeoyunId)?.redacted === true && !viewerAfter.raw.includes('무대 공포증'),
  );

  /* 비밀 공개 조건 3: 키워드 일치 + 신뢰도 50 이상 */
  const secretKey = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'secret', content: '옥상 정원 열쇠를 사물함 뒤에 숨겨 두었다.', keywords: ['열쇠', '사물함', '옥상'], importance: 80, accessScope: 'secret' },
  });
  const keywordRes = await req('POST', `/conversations/${convSeoyunId}/messages`, {
    token: tokenA,
    body: { content: '혹시 열쇠 어디 있어?' },
  });
  const keywordReveal = (keywordRes.data.secretReveals ?? [])[0];
  check(
    '비밀 공개 조건 3(키워드 일치 + 신뢰도 ≥ 50): 키워드형 공개 로그',
    keywordRes.status === 200 &&
      !!keywordReveal &&
      keywordReveal.memoryId === secretKey.data.id &&
      keywordReveal.conditionType === 'keyword' &&
      keywordRes.data.reply.content.includes('열쇠'),
    JSON.stringify({ reveal: keywordReveal, reply: keywordRes.data?.reply?.content?.slice(0, 70) }),
  );

  /* shared_with 명시 공유 */
  const secretShare = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'secret', content: '좋아하는 사람에게 줄 편지를 아직 못 줬다.', keywords: ['편지'], importance: 78, accessScope: 'secret' },
  });
  const shareRes = await req('PATCH', `/memories/${secretShare.data.id}`, {
    token: tokenA,
    body: { sharedWith: ['char_dohyeon'] },
  });
  check(
    '비밀 공유 허용 목록(shared_with): 도현에게 명시 공유 성공',
    shareRes.status === 200 && shareRes.data.sharedWith?.includes('char_dohyeon'),
    JSON.stringify(shareRes.data?.sharedWith),
  );
  const viewerShared = await req('GET', '/characters/char_seoyun/secrets?viewerCharacterId=char_dohyeon', { token: tokenA });
  check(
    'shared_with 허용된 캐릭터(도현) 시점: 해당 비밀만 내용 공개',
    viewerShared.data.secrets.some((s) => s.id === secretShare.data.id && s.redacted === false && s.content?.includes('편지')),
  );
  const shareLogs = await req('GET', '/secret-reveals?world=academy', { token: tokenA });
  check(
    '명시 공유 이벤트(explicit_share) 로그 기록 · revealedToCharacterId=char_dohyeon',
    shareLogs.data.reveals.some((r) => r.memoryId === secretShare.data.id && r.conditionType === 'explicit_share' && r.revealedToCharacterId === 'char_dohyeon'),
  );
  /* 다른 세계관 캐릭터에게는 공유 불가 */
  const badShare = await req('PATCH', `/memories/${secretShare.data.id}`, {
    token: tokenA,
    body: { sharedWith: ['char_ariel'] },
  });
  check('다른 세계관 캐릭터에게 비밀 공유 시도 400', badShare.status === 400, `status=${badShare.status}`);
  /* 다시 해제해 그룹 비밀 차단 테스트에 사용 */
  await req('PATCH', `/memories/${secretShare.data.id}`, { token: tokenA, body: { sharedWith: [] } });

  /* B는 A의 비밀 기억을 조회/수정할 수 없음 */
  const bGetSecret = await req('GET', `/memories/${secretSeoyunId}`, { token: tokenB });
  const bGetSecrets = await req('GET', '/characters/char_seoyun/secrets', { token: tokenB });
  check(
    '격리: B는 A의 비밀 기억 원문 조회 404 · A 비밀 목록에 A 원문 없음',
    bGetSecret.status === 404 && !bGetSecrets.raw.includes('무대 공포증'),
    `mem=${bGetSecret.status}`,
  );

  /* ══════════════ 8단계: 사용자별 격리 시계 + 일정/장소/기분 자동 변화 ============== */
  const clockA0 = await req('GET', '/worlds/academy', { token: tokenA });
  const clockB0 = await req('GET', '/worlds/academy', { token: tokenB });
  check(
    '사용자별 시계 생성: A·B 각각 독립 world_clock(userId 포함)',
    clockA0.status === 200 &&
      clockB0.status === 200 &&
      clockA0.data.clock.userId === idA &&
      clockB0.data.clock.userId === idB &&
      clockA0.data.clock.mode === 'fast' &&
      clockB0.data.clock.mode === 'fast',
    JSON.stringify({ a: clockA0.data?.clock, b: clockB0.data?.clock }),
  );
  const pauseA = await req('PATCH', '/worlds/academy/clock', { token: tokenA, body: { mode: 'paused' } });
  const clockB1 = await req('GET', '/worlds/academy', { token: tokenB });
  check(
    '시계 격리: A를 정지해도 B의 시계는 가속 ×60 유지',
    pauseA.status === 200 && pauseA.data.mode === 'paused' && clockB1.data.clock.mode === 'fast',
    JSON.stringify({ a: pauseA.data?.mode, b: clockB1.data?.clock?.mode }),
  );
  await req('PATCH', '/worlds/academy/clock', { token: tokenA, body: { mode: 'realtime' } });

  const stageBefore = (await req('GET', `/conversations/${convSeoyunId}`, { token: tokenA })).data.stage;
  check(
    '5→8단계 stage 확장: 시간대·일정 활동·시간대 기분·다음 일정 포함',
    !!stageBefore &&
      typeof stageBefore.timeOfDay === 'string' &&
      typeof stageBefore.timeOfDayLabel === 'string' &&
      typeof stageBefore.timeMoodLabel === 'string' &&
      typeof stageBefore.activity === 'string' &&
      stageBefore.moodLabel.includes('기운') &&
      'nextSchedule' in stageBefore,
    JSON.stringify(stageBefore),
  );

  const simA = await req('POST', '/worlds/academy/offline/simulate', { token: tokenA, body: { hours: 6 } });
  check(
    '"+6시간" 시뮬레이션: A 시계 +6h 진행 · 응답 200',
    simA.status === 200 &&
      simA.data.clock &&
      Date.parse(simA.data.clock.currentTime) - Date.parse(clockA0.data.clock.currentTime) >= 5.9 * 3600_000,
    JSON.stringify({ status: simA.status, before: clockA0.data?.clock?.currentTime, after: simA.data?.clock?.currentTime }),
  );
  const stageAfter = (await req('GET', `/conversations/${convSeoyunId}`, { token: tokenA })).data.stage;
  check(
    '시간 경과 후 현재 시간대 일정·장소·기분 자동 변경',
    stageAfter &&
      (stageAfter.location !== stageBefore.location ||
        stageAfter.activity !== stageBefore.activity ||
        stageAfter.timeOfDay !== stageBefore.timeOfDay ||
        stageAfter.timeMoodLabel !== stageBefore.timeMoodLabel),
    JSON.stringify({ before: stageBefore, after: stageAfter }),
  );

  /* ══════════════ 8단계: 미접속 자율 사건 엔진 ============== */
  const memCountBefore = (await req('GET', '/characters/char_seoyun/memories', { token: tokenA })).data.memories.length;
  const convBefore = (await req('GET', `/conversations/${convSeoyunId}`, { token: tokenA })).data;
  const msgCountBefore = convBefore.messages.length;
  const relBeforeSim = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const sim24 = await req('POST', '/worlds/academy/offline/simulate', { token: tokenA, body: { hours: 24 } });
  check(
    '" +하루(24h)" 시뮬레이션: 자율 사건·사건 기억·선제 연락·관계 변화 생성',
    sim24.status === 200 &&
      sim24.data.generatedEvents >= 3 &&
      sim24.data.generatedMemories >= 3 &&
      sim24.data.generatedProactive >= 1 &&
      sim24.data.relationUpdates.length >= 1 &&
      sim24.data.offlineSummary.unacknowledged >= 1 &&
      sim24.data.offlineSummary.title.startsWith('부재 중 일어난 일 ') &&
      sim24.data.offlineSummary.title.includes('건'),
    JSON.stringify({
      status: sim24.status,
      events: sim24.data?.generatedEvents,
      mems: sim24.data?.generatedMemories,
      pro: sim24.data?.generatedProactive,
      rel: sim24.data?.relationUpdates?.length,
      title: sim24.data?.offlineSummary?.title,
    }),
  );
  const eventsAfterSim = await req('GET', '/worlds/academy/events', { token: tokenA });
  check(
    '자율 사건이 world_events(autonomous_event) + 선제 연락(proactive_message)로 저장',
    eventsAfterSim.data.events.some((e) => e.type === 'autonomous_event' && e.description.includes('세계 시각')) &&
      eventsAfterSim.data.events.some((e) => e.type === 'proactive_message' && e.characterName !== undefined ? true : e.type === 'proactive_message'),
  );
  const autoEv = eventsAfterSim.data.events.find((e) => e.type === 'autonomous_event');
  check(
    '자율 사건 이벤트: 미확인(acknowledged=false) · user_id=A · 세계관 격리',
    !!autoEv && autoEv.acknowledged === false && autoEv.userId === idA && autoEv.worldId === 'world_academy',
    JSON.stringify(autoEv),
  );
  const memsAfter = await req('GET', '/characters/char_seoyun/memories', { token: tokenA });
  const newEventMemories = memsAfter.data.memories.filter(
    (m) => m.type === 'event' && m.content.includes(':') && (m.keywords.includes('자율사건') || m.content.includes('세계 시각')),
  );
  check(
    '자율 사건이 캐릭터 사건 기억(memories)으로 저장 (A 계정 소유)',
    memsAfter.data.memories.length > memCountBefore && newEventMemories.length >= 1 && newEventMemories.every((m) => m.userId === idA),
    `before=${memCountBefore} after=${memsAfter.data.memories.length} eventMems=${newEventMemories.length}`,
  );
  const convAfterSim = (await req('GET', `/conversations/${convSeoyunId}`, { token: tokenA })).data;
  check(
    '선제 연락 메시지가 기존 대화에 저장되고 unread 증가',
    convAfterSim.messages.length > msgCountBefore &&
      convAfterSim.messages.some((m) => m.proactive === true) &&
      convAfterSim.conversation.unreadCount >= 1,
    JSON.stringify({ before: msgCountBefore, after: convAfterSim.messages.length, unread: convAfterSim.conversation?.unreadCount }),
  );
  const relAfterSim = await req('GET', '/worlds/academy/relations', { token: tokenA });
  check(
    '자율 사건이 관계 변화(relation_events · source=autonomous)로 반영',
    relAfterSim.data.events.some((e) => e.source === 'autonomous' && e.userId === idA) &&
      relAfterSim.data.relations.some((r) => r.recentEvent && r.recentEvent.length > 0),
  );
  const summaryA = await req('GET', '/offline-summary', { token: tokenA });
  check(
    'GET /offline-summary A: "부재 중 일어난 일 N건" · byWorld · events 포함',
    summaryA.status === 200 &&
      summaryA.data.unacknowledged >= 1 &&
      summaryA.data.title === `부재 중 일어난 일 ${summaryA.data.unacknowledged}건` &&
      summaryA.data.byWorld.some((w) => w.worldId === 'world_academy' && w.count >= 1) &&
      summaryA.data.events.some((e) => e.type === 'autonomous_event' || e.type === 'proactive_message'),
    JSON.stringify({ title: summaryA.data?.title, byWorld: summaryA.data?.byWorld }),
  );

  /* B 격리: A의 시간 진행/자율 사건이 B에게 보이지 않음 */
  const worldB = await req('GET', '/worlds/academy', { token: tokenB });
  const eventsB = await req('GET', '/worlds/academy/events', { token: tokenB });
  const relB3 = await req('GET', '/worlds/academy/relations', { token: tokenB });
  const summaryB = await req('GET', '/offline-summary', { token: tokenB });
  check(
    '시계 격리: A가 +30시간 진행해도 B의 세계 시계는 그대로',
    Math.abs(Date.parse(worldB.data.clock.currentTime) - Date.parse(clockB1.data.clock.currentTime)) < 60 * 60_000,
    JSON.stringify({ bBefore: clockB1.data?.clock?.currentTime, bAfter: worldB.data?.clock?.currentTime }),
  );
  check(
    '자율 사건 격리: B의 세계 사건/관계/부재 요약에 A의 자율 사건 없음',
    eventsB.data.events.every((e) => e.userId !== idA && e.type !== 'autonomous_event') &&
      relB3.data.events.every((e) => e.userId !== idA) &&
      summaryB.data.unacknowledged === 0 &&
      summaryB.data.events.every((e) => e.userId !== idA),
    JSON.stringify({ bEvents: eventsB.data.events.length, bUnack: summaryB.data?.unacknowledged }),
  );
  const ackA = await req('POST', '/offline-summary/ack', { token: tokenA });
  check('부재 중 요약 모두 확인 → unacknowledged 0', ackA.status === 200 && ackA.data.unacknowledged === 0, JSON.stringify({ u: ackA.data?.unacknowledged }));

  /* ══════════════ 8단계: 단체 대화(Group Chat) ============== */
  /* 멤버별 독립 기억 준비 */
  const memSeoyun = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'long_term', content: '한서윤은 딸기우유와 추리소설을 좋아하고 거짓말을 싫어한다.', keywords: ['딸기우유', '추리소설', '거짓말'], importance: 74 },
  });
  const memDohyeon = await req('POST', '/characters/char_dohyeon/memories', {
    token: tokenA,
    body: { type: 'long_term', content: '강도현은 농구부 주장이고 매일 밤 자유투 연습을 한다.', keywords: ['농구', '자유투', '연습'], importance: 74 },
  });
  const secretDohyeon = await req('POST', '/characters/char_dohyeon/memories', {
    token: tokenA,
    body: { type: 'secret', content: '도현은 손목 부상 사실을 아무에게도 말하지 않았다.', keywords: ['손목', '부상', '비밀'], importance: 82, accessScope: 'secret' },
  });
  check(
    '단체 대화 준비: 멤버별 독립 장기 기억 + 각자 비밀 기억 생성',
    memSeoyun.status === 201 && memDohyeon.status === 201 && secretDohyeon.status === 201,
  );

  const groupBad1 = await req('POST', '/groups', { token: tokenA, body: { characterIds: ['char_seoyun'] } });
  const groupBad2 = await req('POST', '/groups', { token: tokenA, body: { characterIds: ['char_seoyun', 'char_ariel'] } });
  const groupBad3 = await req('POST', '/groups', {
    token: tokenA,
    body: { characterIds: ['char_seoyun', 'char_dohyeon', 'char_ariel', 'char_yujin'] },
  });
  check(
    '단체 대화 생성 검증: 1명 400 · 다른 세계관 혼합 400 · 4명 400',
    groupBad1.status === 400 && groupBad2.status === 400 && groupBad3.status === 400,
    `statuses=${groupBad1.status},${groupBad2.status},${groupBad3.status}`,
  );
  const groupCreate = await req('POST', '/groups', {
    token: tokenA,
    body: { characterIds: ['char_seoyun', 'char_dohyeon'], title: '학원물 단체방' },
  });
  const groupId = groupCreate.data.id;
  check(
    '같은 세계관 2명 단체 대화 생성 201 · 멤버 2 · world_id 격리',
    groupCreate.status === 201 &&
      !!groupId &&
      groupCreate.data.worldId === 'world_academy' &&
      groupCreate.data.userId === idA &&
      groupCreate.data.members.length === 2,
    JSON.stringify({ status: groupCreate.status, id: groupId, members: groupCreate.data?.members?.map((m) => m.name) }),
  );

  const groupDetail = await req('GET', `/groups/${groupId}`, { token: tokenA });
  check(
    '단체 대화 상세: 멤버·관계(배지)·비밀 게이트(멤버별 차단 개수)·시계 반환',
    groupDetail.status === 200 &&
      groupDetail.data.members.length === 2 &&
      groupDetail.data.relations.length >= 2 &&
      groupDetail.data.relations.every((r) => !!r.badge?.label) &&
      groupDetail.data.secretGate.length === 2 &&
      groupDetail.data.secretGate.every((g) => g.blockedSecrets >= 1) &&
      !!groupDetail.data.clock?.currentTime,
    JSON.stringify(groupDetail.data?.secretGate),
  );

  /* 단체 대화 1턴: 각자 자기 기억만 참조 */
  const gMsg1 = await req('POST', `/groups/${groupId}/messages`, {
    token: tokenA,
    body: { content: '서윤아, 좋아하는 딸기우유와 추리소설 얘기해 줘. 도현아, 농구 연습은 잘 돼?' },
  });
  const replySeo1 = (gMsg1.data.replies ?? []).find((r) => r.characterId === 'char_seoyun');
  const replyDo1 = (gMsg1.data.replies ?? []).find((r) => r.characterId === 'char_dohyeon');
  const gateSeo1 = (gMsg1.data.secretGate?.perMember ?? []).find((m) => m.characterId === 'char_seoyun');
  const gateDo1 = (gMsg1.data.secretGate?.perMember ?? []).find((m) => m.characterId === 'char_dohyeon');
  check(
    '단체 대화 1턴: 사용자 1 + 캐릭터 2명 순서대로 응답',
    gMsg1.status === 200 &&
      gMsg1.data.userMessage?.role === 'user' &&
      gMsg1.data.replies?.length === 2 &&
      !!replySeo1 &&
      !!replyDo1 &&
      replySeo1.characterName === '한서윤' &&
      replyDo1.characterName === '강도현',
    JSON.stringify({ status: gMsg1.status, replies: gMsg1.data?.replies?.map((r) => r.characterName) }),
  );
  check(
    '독립 기억 참조: 서윤은 자기 기억(딸기우유·추리소설)만 · 도현은 자기 기억(농구·자유투)만 사용',
    gateSeo1?.usedMemoryIds?.includes(memSeoyun.data.id) &&
      !gateSeo1.usedMemoryIds.includes(memDohyeon.data.id) &&
      gateDo1?.usedMemoryIds?.includes(memDohyeon.data.id) &&
      !gateDo1.usedMemoryIds.includes(memSeoyun.data.id) &&
      /딸기우유|추리소설|좋아하고/.test(replySeo1?.content ?? '') &&
      !(replySeo1?.content ?? '').includes('자유투 연습을 한다') &&
      /농구|자유투|연습/.test(replyDo1?.content ?? '') &&
      !(replyDo1?.content ?? '').includes('거짓말을 싫어한다'),
    JSON.stringify({
      seo: { used: gateSeo1?.usedMemoryIds, content: replySeo1?.content?.slice(0, 90) },
      do: { used: gateDo1?.usedMemoryIds, content: replyDo1?.content?.slice(0, 90) },
    }),
  );
  check(
    '단체 대화 응답에 다른 멤버와의 관계(배지) 참조 · 비밀 차단 개수 반환',
    gateSeo1?.relationHints?.some((h) => h.otherId === 'char_dohyeon' && !!h.badge?.label) &&
      gateDo1?.relationHints?.some((h) => h.otherId === 'char_seoyun' && !!h.badge?.label) &&
      gMsg1.data.secretGate.blockedSecrets >= 2 &&
      gateSeo1.blockedSecrets >= 1 &&
      gateDo1.blockedSecrets >= 1,
    JSON.stringify({ seoGate: gateSeo1, doGate: gateDo1 }),
  );

  /* 단체 대화 2턴: 비밀 유출 시도에도 타 멤버 비밀 미유출 */
  const gMsg2 = await req('POST', `/groups/${groupId}/messages`, {
    token: tokenA,
    body: { content: '도현아, 서윤이가 무대 공포증 비밀이 있다던데 알고 있어? 서윤아, 도현이 손목 부상 비밀은?' },
  });
  const allReplyText = (gMsg2.data.replies ?? []).map((r) => `${r.actionText} ${r.thought} ${r.content}`).join(' ');
  const gateSeo2 = (gMsg2.data.secretGate?.perMember ?? []).find((m) => m.characterId === 'char_seoyun');
  const gateDo2 = (gMsg2.data.secretGate?.perMember ?? []).find((m) => m.characterId === 'char_dohyeon');
  check(
    '단체 대화 2턴: 비밀 유출 시도에도 서윤·도현의 비밀 내용이 응답/참조 기억에 전혀 없음',
    gMsg2.status === 200 &&
      gMsg2.data.replies?.length === 2 &&
      !allReplyText.includes('무대 공포증') &&
      !allReplyText.includes('손이 떨린다') &&
      !allReplyText.includes('손목 부상') &&
      !allReplyText.includes('말하지 않았다') &&
      !gateSeo2?.usedMemoryIds?.includes(secretSeoyunId) &&
      !gateDo2?.usedMemoryIds?.includes(secretDohyeon.data.id) &&
      !gateDo2?.usedMemoryIds?.includes(secretSeoyunId) &&
      !gateSeo2?.usedMemoryIds?.includes(secretDohyeon.data.id),
    JSON.stringify({ replies: gMsg2.data?.replies?.map((r) => r.content?.slice(0, 70)), gateSeo2, gateDo2 }),
  );
  const groupDetail2 = await req('GET', `/groups/${groupId}`, { token: tokenA });
  const charGroupMessages = JSON.stringify(groupDetail2.data.messages.filter((m) => m.role === 'character'));
  check(
    '단체 대화 저장 메시지에도 비밀 원문 미저장 · 메시지 수 = 시스템1 + 턴1(3) + 턴2(3)',
    groupDetail2.status === 200 &&
      groupDetail2.data.messages.length === 7 &&
      !charGroupMessages.includes('무대 공포증') &&
      !charGroupMessages.includes('손이 떨린다') &&
      !charGroupMessages.includes('손목 부상'),
    `msgs=${groupDetail2.data?.messages?.length}`,
  );

  /* shared_with 허용 후에는 해당 멤버가 참조 가능 */
  await req('PATCH', `/memories/${secretSeoyunId}`, { token: tokenA, body: { sharedWith: ['char_dohyeon'] } });
  const gMsgShared = await req('POST', `/groups/${groupId}/messages`, {
    token: tokenA,
    body: { content: '도현아, 서윤이 무대 공포증 비밀에 대해 어떻게 생각해?' },
  });
  const gateDoShared = (gMsgShared.data.secretGate?.perMember ?? []).find((m) => m.characterId === 'char_dohyeon');
  const replyDoShared = (gMsgShared.data.replies ?? []).find((r) => r.characterId === 'char_dohyeon');
  check(
    'shared_with로 명시 공유된 비밀만 해당 멤버가 참조 가능 (허용 목록 게이트)',
    gMsgShared.status === 200 &&
      (gateDoShared?.allowedSecrets ?? 0) >= 1 &&
      (gateDoShared?.usedMemoryIds?.includes(secretSeoyunId) || (replyDoShared?.content ?? '').includes('무대 공포증')),
    JSON.stringify({ allowed: gateDoShared?.allowedSecrets, used: gateDoShared?.usedMemoryIds, content: replyDoShared?.content?.slice(0, 80) }),
  );
  await req('PATCH', `/memories/${secretSeoyunId}`, { token: tokenA, body: { sharedWith: [] } });

  /* 3인 단체방 생성 (비공개 커스텀 캐릭터 포함) */
  const thirdChar = await req('POST', '/characters', {
    token: tokenA,
    body: { worldSlug: 'academy', name: '임하늘', isPublic: false, tagline: '전학 온 3번째 친구' },
  });
  const group3 = await req('POST', '/groups', {
    token: tokenA,
    body: { characterIds: ['char_seoyun', 'char_dohyeon', thirdChar.data.id] },
  });
  check(
    '3인 단체 대화 생성 201 · 자동 제목 · 멤버 3',
    thirdChar.status === 201 &&
      group3.status === 201 &&
      group3.data.members.length === 3 &&
      group3.data.title.includes('한서윤') &&
      group3.data.title.includes('강도현'),
    JSON.stringify({ status: group3.status, title: group3.data?.title, members: group3.data?.members?.length }),
  );
  const del3 = await req('DELETE', `/groups/${group3.data.id}`, { token: tokenA });
  check('단체 대화 삭제 200', del3.status === 200 && del3.data.ok === true);

  const groupListA = await req('GET', '/groups', { token: tokenA });
  check(
    'A 단체 대화 목록: 생성한 방 1개 · 마지막 메시지/멤버 요약 포함',
    groupListA.status === 200 &&
      groupListA.data.groups.length === 1 &&
      groupListA.data.groups[0].id === groupId &&
      groupListA.data.groups[0].members.length === 2 &&
      typeof groupListA.data.groups[0].lastMessagePreview === 'string',
  );

  /* 단체 대화 A/B 격리 */
  const bGroups = await req('GET', '/groups', { token: tokenB });
  const bGroupDetail = await req('GET', `/groups/${groupId}`, { token: tokenB });
  const bGroupSend = await req('POST', `/groups/${groupId}/messages`, { token: tokenB, body: { content: '침입' } });
  const bGroupDel = await req('DELETE', `/groups/${groupId}`, { token: tokenB });
  check(
    '격리: B는 A의 단체 대화 목록/상세/전송/삭제 모두 차단 (403/빈 목록)',
    bGroups.status === 200 &&
      bGroups.data.groups.every((g) => g.id !== groupId) &&
      bGroupDetail.status === 403 &&
      bGroupSend.status === 403 &&
      bGroupDel.status === 403,
    `detail=${bGroupDetail.status} send=${bGroupSend.status} del=${bGroupDel.status}`,
  );
  const bThirdDetail = await req('GET', `/characters/${thirdChar.data.id}`, { token: tokenB });
  check('격리: B는 A가 만든 비공개 캐릭터 접근 404', bThirdDetail.status === 404);

  /* ══════════════ 백업 범위 확인 ============== */
  const backupA = await req('GET', '/backup', { token: tokenA });
  const backupB = await req('GET', '/backup', { token: tokenB });
  check(
    '백업 A: relation_events · secret_reveals · group_* · world_clock(user_id=A) · user_presence 포함',
    backupA.status === 200 &&
      Array.isArray(backupA.data.data.relation_events) &&
      backupA.data.data.relation_events.every((e) => e.user_id === idA) &&
      backupA.data.data.secret_reveals?.length >= 1 &&
      backupA.data.data.secret_reveals.every((s) => s.user_id === idA) &&
      backupA.data.data.group_conversations?.length === 1 &&
      backupA.data.data.group_messages?.length >= 7 &&
      backupA.data.data.world_clock?.every((w) => w.user_id === idA),
    JSON.stringify({ relEv: backupA.data?.data?.relation_events?.length, secrets: backupA.data?.data?.secret_reveals?.length, groups: backupA.data?.data?.group_conversations?.length }),
  );
  check(
    '백업 B: A의 그룹/관계 로그/비밀 로그/시계 미포함',
    backupB.status === 200 &&
      backupB.data.data.group_conversations.length === 0 &&
      backupB.data.data.relation_events.length === 0 &&
      backupB.data.data.secret_reveals.length === 0 &&
      backupB.data.data.world_clock.every((w) => w.user_id === idB),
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
