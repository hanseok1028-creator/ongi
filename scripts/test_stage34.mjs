/**
 * 온기(Ongi) 3~4단계 백엔드 API 검증 스크립트
 * 실행: node --experimental-sqlite scripts/test_stage34.mjs [baseUrl] [dbPath]
 * 전제: 테스트용 서버가 실행 중이고 DB_PATH 가 dbPath 와 같아야 한다 (세션 만료 조작용).
 */
import { DatabaseSync } from 'node:sqlite';

const BASE = process.argv[2] || 'http://127.0.0.1:8791';
const DB_PATH = process.argv[3] || process.env.DB_PATH || '/tmp/ongi-s34.db';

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
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

const rand = Math.random().toString(36).slice(2, 7);
const userA = `alpha_${rand}`;
const userB = `beta_${rand}`;
const passwordA = 'secret123';
const newPasswordA = 'newsecret456';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  console.log(`\n=== 온기(Ongi) 3~4단계 API 테스트 (${BASE}) ===\n`);

  /* ── 헬스 & 게스트 ── */
  const health = await req('GET', '/health');
  check('GET /health 200', health.status === 200 && health.data.ok === true);

  const guestMe = await req('GET', '/auth/me');
  check(
    '게스트 /auth/me → local-user · isGuest',
    guestMe.status === 200 && guestMe.data.id === 'local-user' && guestMe.data.isGuest === true,
  );

  /* ── 회원가입 / 로그인 / 입력 검증 ── */
  const badReg1 = await req('POST', '/auth/register', { body: { username: 'ab', password: 'secret123' } });
  check('회원가입 짧은 아이디 400', badReg1.status === 400);
  const badReg2 = await req('POST', '/auth/register', { body: { username: `ok_${rand}`, password: '123' } });
  check('회원가입 짧은 비밀번호 400', badReg2.status === 400);

  const regA = await req('POST', '/auth/register', {
    body: { username: userA, password: passwordA, displayName: '알파' },
  });
  check(
    '회원가입 A 201 · 토큰/사용자 반환',
    regA.status === 201 && !!regA.data.token && regA.data.user.username === userA && regA.data.user.isGuest === false,
    `status=${regA.status}`,
  );
  const tokenA = regA.data.token;
  const idA = regA.data.user.id;

  const dupReg = await req('POST', '/auth/register', { body: { username: userA, password: passwordA } });
  check('중복 아이디 회원가입 409', dupReg.status === 409);

  const regB = await req('POST', '/auth/register', {
    body: { username: userB, password: 'secret123', displayName: '베타' },
  });
  check('회원가입 B 201', regB.status === 201 && !!regB.data.token);
  const tokenB = regB.data.token;
  const idB = regB.data.user.id;

  const wrongLogin = await req('POST', '/auth/login', { body: { username: userA, password: 'wrongpass' } });
  check('틀린 비밀번호 로그인 401', wrongLogin.status === 401);
  const guestLogin = await req('POST', '/auth/login', { body: { username: 'hanseok', password: 'local-demo' } });
  check('로컬 게스트 계정 직접 로그인 거부 401', guestLogin.status === 401);

  const loginA2 = await req('POST', '/auth/login', { body: { username: userA, password: passwordA } });
  check('로그인 A 200', loginA2.status === 200 && !!loginA2.data.token);
  const tokenA2 = loginA2.data.token;

  const meA = await req('GET', '/auth/me', { token: tokenA });
  check(
    '/auth/me A → 아이디/통계',
    meA.status === 200 && meA.data.username === userA && meA.data.displayName === '알파' && meA.data.stats.characters === 0,
  );

  const badToken = await req('GET', '/auth/me', { token: 'garbage-token' });
  check('무효 토큰 401 SESSION_EXPIRED', badToken.status === 401 && badToken.data.code === 'SESSION_EXPIRED');

  const logoutA2 = await req('POST', '/auth/logout', { token: tokenA2 });
  check('로그아웃 200', logoutA2.status === 200 && logoutA2.data.ok === true);
  const afterLogout = await req('GET', '/auth/me', { token: tokenA2 });
  check('로그아웃한 토큰 401', afterLogout.status === 401);
  const stillA = await req('GET', '/auth/me', { token: tokenA });
  check('다른 세션(A)은 유지', stillA.status === 200);

  /* 세션 만료: 로그인 후 DB 에서 expires_at 을 과거로 */
  const loginA3 = await req('POST', '/auth/login', { body: { username: userA, password: passwordA } });
  const tokenA3 = loginA3.data.token;
  const db = new DatabaseSync(DB_PATH);
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(new Date(Date.now() - 60_000).toISOString(), tokenA3);
  db.close();
  const expired = await req('GET', '/auth/me', { token: tokenA3 });
  check('만료된 세션 401 SESSION_EXPIRED', expired.status === 401 && expired.data.code === 'SESSION_EXPIRED');

  /* ── 게스트 공개 제한 ── */
  const guestPub = await req('POST', '/characters', {
    body: { worldSlug: 'custom', name: '게스트공개', isPublic: true },
  });
  check('게스트 공개 캐릭터 등록 403 LOGIN_REQUIRED', guestPub.status === 403 && guestPub.data.code === 'LOGIN_REQUIRED');
  const guestPriv = await req('POST', '/characters', {
    body: { worldSlug: 'custom', name: '게스트비공개', isPublic: false },
  });
  check('게스트 비공개 캐릭터 등록 201', guestPriv.status === 201 && guestPriv.data.isPublic === false);
  if (guestPriv.status === 201) await req('DELETE', `/characters/${guestPriv.data.id}`);

  /* ── 캐릭터 생성 + 입력 검증 ── */
  const noName = await req('POST', '/characters', { token: tokenA, body: { worldSlug: 'custom', name: '  ' } });
  check('이름 누락 400', noName.status === 400);
  const longName = await req('POST', '/characters', { token: tokenA, body: { worldSlug: 'custom', name: '가'.repeat(31) } });
  check('이름 31자 400', longName.status === 400);
  const longTag = await req('POST', '/characters', { token: tokenA, body: { worldSlug: 'custom', name: '길이테스트', tagline: '가'.repeat(121) } });
  check('한 줄 소개 121자 400', longTag.status === 400);
  const dataUrlChar = await req('POST', '/characters', {
    token: tokenA,
    body: { worldSlug: 'custom', name: '데이터URL', imageUrl: 'data:image/png;base64,AAAA' },
  });
  check('data: URL 이미지 직접 저장 400', dataUrlChar.status === 400);

  const createP = await req('POST', '/characters', {
    token: tokenA,
    body: {
      worldSlug: 'academy',
      name: '비공개 알파',
      age: '17',
      gender: '여성',
      appearance: '은발 숏컷, 또렷한 눈매',
      personality: '차분하고 관찰력이 좋다',
      speechStyle: '정중한 존댓말',
      voice: '차분한 알토',
      occupation: '도서부원',
      family: '외동딸',
      background: '전학 첫날 도서관에 숨었다',
      hobbies: '고전 추리소설',
      likesDislikes: '좋아함: 녹차 / 싫어함: 시끄러운 곳',
      worldSetting: '한빛고등학교 도서관',
      playerRelation: '같은 도서부 신입',
      tagline: '조용한 도서부의 기록자',
      tags: ['학원물', '도서부'],
      greeting: '*책을 덮으며* …찾으시는 책이 있나요?',
      color: '#38bdf8',
      imageUrl: null,
      expressions: [
        { name: 'default', label: '무심한 표정', prompt: 'calm neutral face' },
        { name: 'smile', label: '살짝 웃는 표정', prompt: 'gentle smile' },
      ],
      outfits: [
        { name: '교복', description: '한빛고교 교복', season: '봄' },
        { name: '겨울 코트', description: '울 코트', season: '겨울' },
      ],
      appearanceMeta: {
        hair: '은발 숏컷',
        background: '도서관 서가',
        pose: '책상에 앉아 있기',
        seasonalOutfits: { spring: '봄 교복', summer: '반소매 교복', autumn: '가디건', winter: '울 코트' },
      },
      voiceSettings: {
        pitch: '보통',
        speed: '보통',
        timbre: '차분한 알토',
        rate: 1.25,
        preset: 'calm_alto',
        voiceName: '',
        emotionVoice: true,
      },
      isPublic: false,
    },
  });
  check(
    'A 비공개 캐릭터 생성 201 · 외형/음성 메타 저장',
    createP.status === 201 &&
      createP.data.ownerId === idA &&
      createP.data.isPublic === false &&
      createP.data.shareCode &&
      createP.data.shareCode.length >= 8 &&
      createP.data.appearanceMeta.hair === '은발 숏컷' &&
      createP.data.appearanceMeta.seasonalOutfits.winter === '울 코트' &&
      createP.data.expressions.length === 2 &&
      createP.data.outfits[1].season === '겨울' &&
      createP.data.voiceSettings.rate === 1.25 &&
      createP.data.voiceSettings.preset === 'calm_alto' &&
      createP.data.voiceSettings.emotionVoice === true &&
      !!createP.data.appearanceMeta.imagePrompt,
    `status=${createP.status} err=${createP.data?.error ?? ''}`,
  );
  const charP = createP.data;
  const codeP = charP.shareCode;

  /* ── 비공개 캐릭터 격리 ── */
  const bGetP = await req('GET', `/characters/${charP.id}`, { token: tokenB });
  check('B: A의 비공개 캐릭터 조회 404', bGetP.status === 404);
  const bPatchP = await req('PATCH', `/characters/${charP.id}`, { token: tokenB, body: { tagline: '해킹' } });
  check('B: A의 비공개 캐릭터 수정 404', bPatchP.status === 404);
  const bDelP = await req('DELETE', `/characters/${charP.id}`, { token: tokenB });
  check('B: A의 비공개 캐릭터 삭제 404', bDelP.status === 404);
  const bDupP = await req('POST', `/characters/${charP.id}/duplicate`, { token: tokenB });
  check('B: A의 비공개 캐릭터 복제 404', bDupP.status === 404);
  const bFavP = await req('POST', `/characters/${charP.id}/favorite`, { token: tokenB });
  check('B: A의 비공개 캐릭터 즐겨찾기 404', bFavP.status === 404);
  const bMemP = await req('GET', `/characters/${charP.id}/memories`, { token: tokenB });
  check('B: A의 비공개 캐릭터 기억 조회 404', bMemP.status === 404);
  const bShareP = await req('GET', `/characters/share/${codeP}`, { token: tokenB });
  check('B: A의 비공개 공유코드 404', bShareP.status === 404);
  const guestShareP = await req('GET', `/characters/share/${codeP}`);
  check('게스트: A의 비공개 공유코드 404', guestShareP.status === 404);
  const aShareP = await req('GET', `/characters/share/${codeP}`, { token: tokenA });
  check('A: 자기 비공개 공유코드 200', aShareP.status === 200 && aShareP.data.characterId === charP.id);

  const bListDefault = await req('GET', '/characters', { token: tokenB });
  check('B 목록에 A 비공개 캐릭터 없음', !bListDefault.data.characters.some((c) => c.id === charP.id));
  const bListMine = await req('GET', '/characters?mine=1', { token: tokenB });
  check('B 내 캐릭터 목록 비어 있음', bListMine.status === 200 && bListMine.data.characters.length === 0);
  const aListMine = await req('GET', '/characters?mine=1', { token: tokenA });
  check('A 내 캐릭터 목록에 비공개 포함', aListMine.data.characters.some((c) => c.id === charP.id));
  const guestList = await req('GET', '/characters?scope=public');
  check('게스트 공개 목록에 A 비공개 없음', !guestList.data.characters.some((c) => c.id === charP.id));

  /* ── 공개 전환 → B 탐색 가능하되 수정/삭제 불가 ── */
  const aPubP = await req('PATCH', `/characters/${charP.id}`, { token: tokenA, body: { isPublic: true, tagline: '조용한 도서부의 기록자 (수정)' } });
  check('A: 비공개→공개 전환 200', aPubP.status === 200 && aPubP.data.isPublic === true && aPubP.data.tagline.includes('수정'));
  const bGetPub = await req('GET', `/characters/${charP.id}`, { token: tokenB });
  check('B: 공개된 캐릭터 조회 200', bGetPub.status === 200 && bGetPub.data.character.name === '비공개 알파');
  const bPatchPub = await req('PATCH', `/characters/${charP.id}`, { token: tokenB, body: { tagline: '남의 캐릭터 수정' } });
  check('B: 남의 공개 캐릭터 수정 403', bPatchPub.status === 403);
  const bDelPub = await req('DELETE', `/characters/${charP.id}`, { token: tokenB });
  check('B: 남의 공개 캐릭터 삭제 403', bDelPub.status === 403);
  const bDupPub = await req('POST', `/characters/${charP.id}/duplicate`, { token: tokenB });
  check('B: 공개 캐릭터 복제 201 · B 소유 비공개', bDupPub.status === 201 && bDupPub.data.ownerId === idB && bDupPub.data.isPublic === false);
  if (bDupPub.status === 201) {
    check('B 복제본은 A 기억을 복사하지 않음', (bDupPub.data.memoryCounts?.total ?? 0) === 0);
    await req('DELETE', `/characters/${bDupPub.data.id}`, { token: tokenB });
  }
  const guestSharePub = await req('GET', `/characters/share/${codeP}`);
  check('게스트: 공개 공유코드 200', guestSharePub.status === 200 && guestSharePub.data.characterId === charP.id);

  const aPrivateAgain = await req('PATCH', `/characters/${charP.id}`, { token: tokenA, body: { isPublic: false } });
  check('A: 다시 비공개 200', aPrivateAgain.status === 200 && aPrivateAgain.data.isPublic === false);
  const bGetAgain = await req('GET', `/characters/${charP.id}`, { token: tokenB });
  check('B: 다시 비공개 후 조회 404', bGetAgain.status === 404);

  /* ── 공개 캐릭터 Q + 복제(기억 복사) ── */
  const createQ = await req('POST', '/characters', {
    token: tokenA,
    body: {
      worldSlug: 'fantasy',
      name: '공개 알파',
      tagline: '누구나 만날 수 있는 마법사',
      worldSetting: '아르카디아 마법탑',
      playerRelation: '마법탑 신입 견습생',
      isPublic: true,
      voiceSettings: { rate: 0.85, pitch: '낮음', timbre: '낮은 바리톤' },
    },
  });
  check('A 공개 캐릭터 Q 생성 201', createQ.status === 201 && createQ.data.isPublic === true);
  const charQ = createQ.data;
  const bSeeQ = await req('GET', '/characters?scope=public&world=fantasy', { token: tokenB });
  check('B 탐색 목록에 A 공개 캐릭터 노출', bSeeQ.data.characters.some((c) => c.id === charQ.id));

  const aDupQ = await req('POST', `/characters/${charQ.id}/duplicate`, { token: tokenA });
  check(
    'A 복제: 201 · 새 id/코드 · 비공개 · 기억 복사',
    aDupQ.status === 201 &&
      aDupQ.data.id !== charQ.id &&
      aDupQ.data.ownerId === idA &&
      aDupQ.data.name.includes('(복제)') &&
      aDupQ.data.isPublic === false &&
      aDupQ.data.shareCode !== charQ.shareCode &&
      (aDupQ.data.memoryCounts?.total ?? 0) === (charQ.memoryCounts?.total ?? 0) &&
      (aDupQ.data.memoryCounts?.total ?? 0) >= 2,
    `total=${aDupQ.data?.memoryCounts?.total}`,
  );
  if (aDupQ.status === 201) await req('DELETE', `/characters/${aDupQ.data.id}`, { token: tokenA });

  /* ── 공용 시드 캐릭터 대화·기억·감정 격리 ── */
  const seedMemB0 = await req('GET', '/characters/char_seoyun/memories', { token: tokenB });
  check('B: 시드 캐릭터 기억 초기 0개 (local-user 기억 비공유)', seedMemB0.status === 200 && seedMemB0.data.memories.length === 0);
  const seedMemGuest = await req('GET', '/characters/char_seoyun/memories');
  check('게스트: 시드 캐릭터 기억 보유', seedMemGuest.status === 200 && seedMemGuest.data.memories.length >= 8);

  const convA = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_seoyun' } });
  check('A 대화 생성 201', convA.status === 201 && convA.data.userId === idA);
  const convAId = convA.data.id;
  const msgA = await req('POST', `/conversations/${convAId}/messages`, {
    token: tokenA,
    body: { content: '내 이름은 알파이고, 딸기우유를 엄청 좋아해. 매일 아침 마셔.' },
  });
  check(
    'A 메시지 전송 200 · 새 기억 추출',
    msgA.status === 200 && msgA.data.extractedMemories.length >= 1 && msgA.data.extractedMemories.every((m) => m.userId === idA),
    `status=${msgA.status} extracted=${msgA.data?.extractedMemories?.length}`,
  );
  const extractedA = msgA.data.extractedMemories ?? [];

  const convB = await req('POST', '/conversations', { token: tokenB, body: { characterId: 'char_seoyun' } });
  check('B 대화 생성 201 (다른 대화 id)', convB.status === 201 && convB.data.id !== convAId);
  const convBId = convB.data.id;

  const bConvs = await req('GET', '/conversations', { token: tokenB });
  check('B 대화 목록에 A 대화 없음', !bConvs.data.conversations.some((c) => c.id === convAId));
  const bGetConvA = await req('GET', `/conversations/${convAId}`, { token: tokenB });
  check('B: A 대화 상세 403', bGetConvA.status === 403);
  const bSendConvA = await req('POST', `/conversations/${convAId}/messages`, { token: tokenB, body: { content: '침입' } });
  check('B: A 대화에 메시지 전송 403', bSendConvA.status === 403);
  const bReadConvA = await req('POST', `/conversations/${convAId}/read`, { token: tokenB });
  check('B: A 대화 읽음 처리 403', bReadConvA.status === 403);
  const aGetConvB = await req('GET', `/conversations/${convBId}`, { token: tokenA });
  check('A: B 대화 상세 403', aGetConvB.status === 403);

  const bMemAfter = await req('GET', '/characters/char_seoyun/memories', { token: tokenB });
  const bHasAExtracted = (bMemAfter.data.memories ?? []).some((m) => extractedA.some((x) => x.id === m.id));
  check('B 기억 목록에 A 추출 기억 없음', bMemAfter.status === 200 && !bHasAExtracted);
  const bDetailSeo = await req('GET', '/characters/char_seoyun', { token: tokenB });
  check(
    'B 캐릭터 상세: 대화는 B 것만 · A 기억 없음',
    bDetailSeo.status === 200 &&
      bDetailSeo.data.conversations.every((c) => c.id === convBId) &&
      !bDetailSeo.data.memories.some((m) => extractedA.some((x) => x.id === m.id)),
  );

  /* 감정 격리 */
  await req('PATCH', '/characters/char_seoyun/emotions', { token: tokenA, body: { values: { joy: 93 } } });
  const emoA = await req('GET', '/characters/char_seoyun/emotions', { token: tokenA });
  const emoB = await req('GET', '/characters/char_seoyun/emotions', { token: tokenB });
  const emoGuest = await req('GET', '/characters/char_seoyun/emotions');
  check('감정 격리: A joy=93, B·게스트는 93 아님', emoA.data.values.joy === 93 && emoB.data.values.joy !== 93 && emoGuest.data.values.joy !== 93);

  /* ── 직접 기억 추가/수정/삭제 소유권 ── */
  const addMemA = await req('POST', '/characters/char_seoyun/memories', {
    token: tokenA,
    body: { type: 'long_term', content: 'A만의 비밀 기록: 창고 열쇠는 화분 아래에 있다.', importance: 90 },
  });
  check('A 기억 수동 추가 201 · userId=A', addMemA.status === 201 && addMemA.data.userId === idA);
  const memAId = addMemA.data.id;
  const bGetMemA = await req('GET', `/memories/${memAId}`, { token: tokenB });
  check('B: A 기억 조회 404', bGetMemA.status === 404);
  const bPatchMemA = await req('PATCH', `/memories/${memAId}`, { token: tokenB, body: { content: '변조' } });
  check('B: A 기억 수정 404', bPatchMemA.status === 404);
  const bDelMemA = await req('DELETE', `/memories/${memAId}`, { token: tokenB });
  check('B: A 기억 삭제 404', bDelMemA.status === 404);
  const guestGetMemA = await req('GET', `/memories/${memAId}`);
  check('게스트: A 기억 조회 404', guestGetMemA.status === 404);
  const aPatchMem = await req('PATCH', `/memories/${memAId}`, { token: tokenA, body: { pinned: true } });
  check('A: 자기 기억 수정 200', aPatchMem.status === 200 && aPatchMem.data.pinned === true);

  /* ── 즐겨찾기 격리 ── */
  const favA = await req('POST', '/characters/char_seoyun/favorite', { token: tokenA });
  check('A 즐겨찾기 추가 → isFavorite true', favA.status === 200 && favA.data.isFavorite === true);
  const bFavList0 = await req('GET', '/characters?scope=public&favorite=1', { token: tokenB });
  check('B 즐겨찾기 필터에 A 즐겨찾기 없음', !bFavList0.data.characters.some((c) => c.id === 'char_seoyun'));
  const bDetailFav = await req('GET', '/characters/char_seoyun', { token: tokenB });
  check('B 상세 isFavorite=false', bDetailFav.data.character.isFavorite === false);
  await req('POST', '/characters/char_seoyun/favorite', { token: tokenB });
  await req('POST', '/characters/char_seoyun/favorite', { token: tokenB });
  const aFavList = await req('GET', '/characters?scope=public&favorite=1', { token: tokenA });
  check('B 해제 후에도 A 즐겨찾기 유지', aFavList.data.characters.some((c) => c.id === 'char_seoyun' && c.isFavorite === true));

  /* ── 커스텀 세계관 격리 ── */
  const worldA = await req('POST', '/worlds', { token: tokenA, body: { name: '알파 전용 세계', emoji: '🌌' } });
  check('A 커스텀 세계관 생성 201', worldA.status === 201 && worldA.data.createdBy === idA);
  const bWorlds = await req('GET', '/worlds', { token: tokenB });
  check('B 세계관 목록에 A 커스텀 없음', !bWorlds.data.worlds.some((w) => w.id === worldA.data.id));
  const guestWorlds = await req('GET', '/worlds');
  check('게스트 세계관 목록에 A 커스텀 없음', !guestWorlds.data.worlds.some((w) => w.id === worldA.data.id));
  const bWorldDetail = await req('GET', `/worlds/${worldA.data.id}`, { token: tokenB });
  check('B: A 커스텀 세계관 상세 404', bWorldDetail.status === 404);
  const aWorldDetail = await req('GET', `/worlds/${worldA.data.id}`, { token: tokenA });
  check('A: 자기 커스텀 세계관 상세 200', aWorldDetail.status === 200);
  const bCharInWorldA = await req('POST', '/characters', {
    token: tokenB,
    body: { worldSlug: worldA.data.slug, name: '침입자', isPublic: false },
  });
  check('B: A 커스텀 세계관에 캐릭터 생성 400', bCharInWorldA.status === 400);

  /* ── 이벤트 격리 (A 대화 사건이 B에게 안 보임) ── */
  const bAcademy = await req('GET', '/worlds/academy', { token: tokenB });
  check(
    'B 세계관 이벤트에 A 대화(convA) 사건 없음',
    bAcademy.status === 200 && bAcademy.data.events.every((e) => e.conversationId !== convAId),
  );

  /* ── 이미지 업로드 ── */
  const upOk = await req('POST', '/uploads/image', {
    token: tokenA,
    body: { dataUrl: `data:image/png;base64,${TINY_PNG_B64}` },
  });
  check('이미지 업로드 201 · /uploads/ URL', upOk.status === 201 && /^\/uploads\/img_[a-z0-9]+\.png$/.test(upOk.data.url));
  if (upOk.status === 201) {
    const fetched = await fetch(`${BASE}${upOk.data.url}`);
    check('업로드 이미지 정적 서빙 200', fetched.status === 200);
    const patchImg = await req('PATCH', `/characters/${charP.id}`, { token: tokenA, body: { imageUrl: upOk.data.url } });
    check('캐릭터에 업로드 이미지 URL 저장 200', patchImg.status === 200 && patchImg.data.imageUrl === upOk.data.url);
  }
  const upBadMime = await req('POST', '/uploads/image', { token: tokenA, body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' } });
  check('SVG 업로드 400', upBadMime.status === 400);
  const upBadMagic = await req('POST', '/uploads/image', { token: tokenA, body: { dataUrl: `data:image/png;base64,${Buffer.from('not a png').toString('base64')}` } });
  check('매직바이트 불일치 400', upBadMagic.status === 400);
  const bigBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2.7 * 1024 * 1024)]);
  const upBig = await req('POST', '/uploads/image', { token: tokenA, body: { dataUrl: `data:image/png;base64,${bigBuf.toString('base64')}` } });
  check('2.5MB 초과 업로드 413', upBig.status === 413);

  /* ── 계정 변경 (닉네임/비밀번호) ── */
  const guestPatchMe = await req('PATCH', '/auth/me', { body: { displayName: '게스트변경' } });
  check('게스트 닉네임 변경 403 LOGIN_REQUIRED', guestPatchMe.status === 403 && guestPatchMe.data.code === 'LOGIN_REQUIRED');
  const patchMe = await req('PATCH', '/auth/me', { token: tokenA, body: { displayName: '알파 리더' } });
  check('닉네임 변경 200', patchMe.status === 200 && patchMe.data.displayName === '알파 리더');
  const badPwChange = await req('POST', '/auth/password', { token: tokenA, body: { currentPassword: 'nope', newPassword: 'abcdef1' } });
  check('틀린 현재 비밀번호 401', badPwChange.status === 401);
  const pwChange = await req('POST', '/auth/password', { token: tokenA, body: { currentPassword: passwordA, newPassword: newPasswordA } });
  check('비밀번호 변경 200', pwChange.status === 200);
  const oldLogin = await req('POST', '/auth/login', { body: { username: userA, password: passwordA } });
  check('이전 비밀번호 로그인 401', oldLogin.status === 401);
  const newLogin = await req('POST', '/auth/login', { body: { username: userA, password: newPasswordA } });
  check('새 비밀번호 로그인 200', newLogin.status === 200);
  const tokenAnew = newLogin.data.token;

  /* ── 백업 내 계정 범위 ── */
  const backupA = await req('GET', '/backup', { token: tokenAnew });
  const bChars = backupA.data?.data?.characters ?? [];
  check(
    'A 백업: 자기 캐릭터만 포함 (B 캐릭터·시드 없음)',
    backupA.status === 200 &&
      bChars.length >= 2 &&
      bChars.every((c) => c.owner_id === idA) &&
      !bChars.some((c) => c.id === 'char_seoyun'),
    `chars=${bChars.length}`,
  );
  const bConvsBackup = backupA.data?.data?.conversations ?? [];
  check('A 백업: 대화 user_id 모두 A', bConvsBackup.every((c) => c.user_id === idA));
  const bMemsBackup = backupA.data?.data?.memories ?? [];
  check('A 백업: 기억 user_id 모두 A', bMemsBackup.every((m) => m.user_id === idA) && bMemsBackup.length >= 2);

  const guestRestore = await req('POST', '/backup/restore', { body: backupA.data });
  check('게스트 복원 403 LOGIN_REQUIRED', guestRestore.status === 403 && guestRestore.data.code === 'LOGIN_REQUIRED');

  const bStatsBefore = (await req('GET', '/auth/me', { token: tokenB })).data.stats;
  const restoreA = await req('POST', '/backup/restore', { token: tokenAnew, body: backupA.data });
  check('A 백업 복원 200', restoreA.status === 200 && restoreA.data.ok === true, JSON.stringify(restoreA.data?.restored ?? {}));
  const bStatsAfter = (await req('GET', '/auth/me', { token: tokenB })).data.stats;
  check(
    '복원 후 B 데이터(통계) 불변',
    bStatsBefore.characters === bStatsAfter.characters &&
      bStatsBefore.conversations === bStatsAfter.conversations &&
      bStatsBefore.memories === bStatsAfter.memories,
    `${JSON.stringify(bStatsBefore)} → ${JSON.stringify(bStatsAfter)}`,
  );
  const aStatsAfter = (await req('GET', '/auth/me', { token: tokenAnew })).data.stats;
  check('복원 후 A 캐릭터/기억 유지', aStatsAfter.characters >= 2 && aStatsAfter.memories >= 2);
  const bConvStill = await req('GET', `/conversations/${convBId}`, { token: tokenB });
  check('복원 후 B 대화 여전히 접근 가능', bConvStill.status === 200);
  const aConvStill = await req('GET', `/conversations/${convAId}`, { token: tokenAnew });
  check('복원 후 A 대화 유지', aConvStill.status === 200);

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
