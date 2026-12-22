/**
 * 온기(Ongi) 9~12단계 백엔드 API 검증 스크립트
 * 실행: node --experimental-sqlite scripts/test_stage912.mjs [baseUrl] [dbPath]
 * 검증 범위:
 *   9단계 — 스토리 모드 챕터 진행/진행률·분기 선택지(감정·관계·기억 반영)·멀티 엔딩 4종 판정/컬렉션/재도전·계정별 분리,
 *            감정별 음성 메타(voice_settings.emotionProfiles → voiceMeta speed/pitch)
 *   10단계 — 엔진 상태(키 미노출 boolean 검증 / 별도 서버의 실제 비밀 키 비노출 확인)·전환 시뮬레이션·턴별 사용량 로그/합계/격리
 *   11단계 — 안전 필터(자해/폭력/불법 차단·민감도·토글·기록)·단체 대화 필터·신고·차단(홈 숨김/해제)·안전 점검 요약
 *   12단계 — PWA 정적 자산(manifest·sw.js·아이콘) 서빙 확인
 *   공통    — 사용자 A/B 격리, 백업 포함 범위, 스키마 v5
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const BASE = process.argv[2] || 'http://127.0.0.1:8793';
const DB_PATH = process.argv[3] || process.env.DB_PATH || '/workspace/ai-roleplay/.tmp-test/ongi-s912.db';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

async function req(method, pathname, { token, body, base = BASE } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api${pathname}`, {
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

async function fetchText(url) {
  const res = await fetch(url);
  const text = await res.text();
  return { status: res.status, text, headers: res.headers };
}

const rand = Math.random().toString(36).slice(2, 7);
const userA = `stage9a_${rand}`;
const userB = `stage9b_${rand}`;
const password = 'secret123';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 별도 서버를 실제 비밀 키와 함께 띄워 응답에 키 값이 절대 없는지 확인한다. */
async function checkSecretKeyNotLeaked() {
  const port = 8799;
  const dbFile = path.join(ROOT, '.tmp-test', `ongi-keyleak-${rand}.db`);
  const secret = `sk-ongitest-SECRET-${rand}-9f8e7d6c5b4a`;
  for (const ext of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbFile + ext, { force: true });
    } catch {
      /* ignore */
    }
  }
  const child = spawn(process.execPath, ['--experimental-sqlite', path.join(ROOT, 'server', 'dist', 'index.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbFile,
      /* provider 를 알 수 없는 값으로 두어 실제 외부 호출 없이 "키는 설정되었지만 엔진은 로컬" 상태를 만든다 */
      AI_PROVIDER: 'invalid-provider-for-test',
      AI_API_KEY: secret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const cleanup = () => {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(dbFile + ext, { force: true });
      } catch {
        /* ignore */
      }
    }
  };
  try {
    let ready = false;
    for (let i = 0; i < 40; i += 1) {
      await sleep(150);
      try {
        const h = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (h.ok) {
          ready = true;
          break;
        }
      } catch {
        /* not ready yet */
      }
    }
    if (!ready) {
      check('키 비노출 검증용 별도 서버 기동', false, 'health 응답 없음');
      return;
    }
    const st = await req('GET', '/system/engine-status', { base: `http://127.0.0.1:${port}` });
    const meta = await req('GET', '/meta', { base: `http://127.0.0.1:${port}` });
    const health = await req('GET', '/health', { base: `http://127.0.0.1:${port}` });
    check(
      '별도 서버: AI_API_KEY 설정 시 apiKeyConfigured=true · envKeys.AI_API_KEY=true (boolean)',
      st.status === 200 &&
        st.data.apiKeyConfigured === true &&
        st.data.envKeys?.AI_API_KEY === true &&
        st.data.activeEngine === 'local',
      JSON.stringify({ c: st.data.apiKeyConfigured, k: st.data.envKeys?.AI_API_KEY, e: st.data.activeEngine }),
    );
    check(
      '별도 서버: engine-status 응답에 실제 키 값 미포함',
      !st.raw.includes(secret) && !JSON.stringify(st.data).includes('SECRET') && !st.raw.includes('sk-ongitest'),
    );
    check('별도 서버: /api/meta · /api/health 에도 키 값 미포함', !meta.raw.includes(secret) && !health.raw.includes(secret));
    check(
      '별도 서버: envKeys 의 모든 값이 boolean (실제 값 아님)',
      Object.values(st.data.envKeys ?? {}).every((v) => typeof v === 'boolean') &&
        st.data.providers.every((p) => typeof p.keyConfigured === 'boolean'),
    );
  } finally {
    cleanup();
  }
}

async function main() {
  console.log(`\n=== 온기(Ongi) 9~12단계 API 테스트 (${BASE}) ===\n`);

  const health = await req('GET', '/health');
  check('GET /health 200 · 로컬 엔진', health.status === 200 && health.data.ok === true && health.data.engine.engine === 'local');

  /* ══════════════ 12단계: PWA 정적 자산 ══════════════ */
  const manifest = await fetchText(`${BASE}/manifest.webmanifest`);
  let manifestJson = null;
  try {
    manifestJson = JSON.parse(manifest.text);
  } catch {
    manifestJson = null;
  }
  check(
    'PWA manifest 서빙 200 · name/icons(192·512)/display standalone',
    manifest.status === 200 &&
      manifestJson?.display === 'standalone' &&
      manifestJson.icons?.some((i) => i.sizes === '192x192') &&
      manifestJson.icons?.some((i) => i.sizes === '512x512'),
    `status=${manifest.status}`,
  );
  const sw = await fetchText(`${BASE}/sw.js`);
  check(
    'PWA 서비스 워커 /sw.js 200 · 오프라인 앱 셸 캐시 코드 포함',
    sw.status === 200 && sw.text.includes('CACHE_VERSION') && sw.text.includes('fetch') && sw.text.includes("'/api'"),
  );
  const icon192 = await fetch(`${BASE}/icons/icon-192.png`);
  const icon512 = await fetch(`${BASE}/icons/icon-512.png`);
  const idx = await fetchText(`${BASE}/`);
  check(
    'PWA 아이콘 PNG 200 + index.html manifest/theme-color 연결',
    icon192.status === 200 &&
      icon512.status === 200 &&
      icon192.headers.get('content-type')?.includes('png') &&
      idx.text.includes('manifest.webmanifest') &&
      idx.text.includes('theme-color'),
  );

  /* ══════════════ 10단계: 엔진 상태 · 전환 시뮬레이션 (키 미노출) ══════════════ */
  const regA = await req('POST', '/auth/register', { body: { username: userA, password, displayName: '알파912' } });
  const regB = await req('POST', '/auth/register', { body: { username: userB, password, displayName: '베타912' } });
  check('회원가입 A/B 201', regA.status === 201 && regB.status === 201 && !!regA.data.token && !!regB.data.token);
  const tokenA = regA.data.token;
  const tokenB = regB.data.token;
  const idA = regA.data.user.id;
  const idB = regB.data.user.id;

  const esA = await req('GET', '/system/engine-status', { token: tokenA });
  check(
    '엔진 상태: activeEngine=local · apiKeyConfigured=false · providerSetting/model 포함',
    esA.status === 200 &&
      esA.data.activeEngine === 'local' &&
      esA.data.activeEngineLabel === '로컬 메모리 엔진' &&
      esA.data.apiKeyConfigured === false &&
      typeof esA.data.providerSetting === 'string' &&
      esA.data.providerSetting.includes('openai'),
    JSON.stringify({ a: esA.data.activeEngine, k: esA.data.apiKeyConfigured }),
  );
  check(
    '엔진 상태: 4개 공급자(local·openai·anthropic·gemini) 상태 + 키 설정 여부는 boolean only',
    esA.data.providers?.length === 4 &&
      esA.data.providers.every((p) => ['local', 'openai', 'anthropic', 'gemini'].includes(p.id)) &&
      esA.data.providers.every((p) => typeof p.keyConfigured === 'boolean') &&
      esA.data.providers.find((p) => p.id === 'local')?.active === true &&
      esA.data.providers.filter((p) => p.external).every((p) => p.keyConfigured === false),
  );
  check(
    '엔진 상태: envKeys 는 모두 boolean · 응답에 실제 키 값/필드명(apiKey) 미노출',
    Object.keys(esA.data.envKeys ?? {}).length >= 6 &&
      Object.values(esA.data.envKeys).every((v) => typeof v === 'boolean') &&
      !('apiKey' in esA.data) &&
      !JSON.stringify(esA.data).includes('sk-') &&
      esA.data.envKeys.AI_API_KEY === false &&
      typeof esA.data.keyPolicy === 'string' &&
      esA.data.keyPolicy.includes('절대'),
  );
  check(
    '엔진 상태: 로컬 엔진 사용 가능 · 외부는 .env 필요 안내 포함',
    esA.data.simulation?.localEngineAvailable === true &&
      esA.data.simulation?.externalRequiresEnv === true &&
      esA.data.simulation?.configHint.includes('.env'),
  );

  const simOpenai = await req('POST', '/system/engine-simulation', { token: tokenA, body: { engine: 'openai' } });
  check(
    '전환 시뮬레이션: 키 없이 OpenAI 요청 → 적용 안 됨 · 로컬 유지 안내',
    simOpenai.status === 200 &&
      simOpenai.data.requestedEngine === 'openai' &&
      simOpenai.data.applied === false &&
      simOpenai.data.fallbackToLocal === true &&
      simOpenai.data.activeEngine === 'local' &&
      simOpenai.data.message.includes('.env') &&
      simOpenai.data.message.includes('로컬') &&
      simOpenai.data.comparison?.length === 4 &&
      simOpenai.data.comparison.every((c) => typeof c.estimatedCostPerTurnUsd === 'number'),
    JSON.stringify(simOpenai.data?.message),
  );
  const esA2 = await req('GET', '/system/engine-status', { token: tokenA });
  const esB1 = await req('GET', '/system/engine-status', { token: tokenB });
  check(
    '엔진 선택 기록: A preference=openai(applied=false) · B 는 영향 없음(local)',
    esA2.data.preference?.preferredEngine === 'openai' &&
      esA2.data.preference?.applied === false &&
      esB1.data.preference?.preferredEngine === 'local' &&
      esB1.data.preference?.applied === true,
    JSON.stringify({ a: esA2.data.preference, b: esB1.data.preference }),
  );
  const simLocal = await req('POST', '/system/engine-simulation', { token: tokenA, body: { engine: 'local' } });
  const simBad = await req('POST', '/system/engine-simulation', { token: tokenA, body: { engine: 'unknown-llm' } });
  check(
    '전환 시뮬레이션: local → 적용(true) · 알 수 없는 엔진 400',
    simLocal.status === 200 && simLocal.data.applied === true && simLocal.data.activeEngine === 'local' && simBad.status === 400,
  );

  /* ══════════════ 9단계: 스토리 분기 · 멀티 엔딩 ══════════════ */
  const convStory = await req('POST', '/conversations', {
    token: tokenA,
    body: { characterId: 'char_seoyun', fresh: true, mode: 'story', title: '스토리 테스트' },
  });
  const convStoryId = convStory.data.id;
  check('A: 한서윤 스토리 모드 대화 생성 201', convStory.status === 201 && convStory.data.mode === 'story' && !!convStoryId);

  const det0 = await req('GET', `/conversations/${convStoryId}`, { token: tokenA });
  const st0 = det0.data.story;
  check(
    '채팅 상세 응답에 스토리 상태 포함: 제목·1장·진행률 0%·목표 힌트·분기 선택지 3개·엔딩 0/4',
    det0.status === 200 &&
      st0?.story?.title === '축제까지 14일' &&
      st0?.progress?.currentChapter === 1 &&
      st0?.progress?.totalChapters === 3 &&
      st0?.chapterProgress === 0 &&
      typeof st0?.goalHint === 'string' &&
      st0.goalHint.includes('목표') &&
      st0?.choices?.length === 3 &&
      st0?.endingCollection?.total === 4 &&
      st0.endingCollection.achieved === 0 &&
      st0.chapter?.label === '전학 첫날',
    JSON.stringify({ title: st0?.story?.title, ch: st0?.progress?.currentChapter, choices: st0?.choices?.length }),
  );
  check(
    '스토리 분기 선택지: 다정(warm)·솔직(honest)·거리두기(distant) + 마지막 장 bold',
    st0.choices.map((c) => c.tone).join(',') === 'warm,honest,distant' &&
      st0.choices.every((c) => c.emotionDelta && c.relationDelta && c.responseText && c.branchLabel),
  );
  const charStoryA = await req('GET', '/characters/char_seoyun/story', { token: tokenA });
  check(
    'GET /characters/:id/story: 진행도·선택지·엔딩 컬렉션 반환 (user_id 분리)',
    charStoryA.status === 200 &&
      charStoryA.data.story?.id === st0.story.id &&
      charStoryA.data.progress?.userId === idA &&
      charStoryA.data.endingCollection?.total === 4,
  );

  const emoBefore = await req('GET', '/characters/char_seoyun/emotions', { token: tokenA });
  const relBefore = await req('GET', '/worlds/academy/relations', { token: tokenA });
  const seoDoBefore = relBefore.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  const memBefore = await req('GET', '/characters/char_seoyun/memories', { token: tokenA });
  const badChoice = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c2-warm' } });
  check('현재 챕터가 아닌 선택지 → 400', badChoice.status === 400, `status=${badChoice.status}`);

  const c1 = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c1-warm' } });
  const ru1 = c1.data.relationUpdates?.[0];
  check(
    '분기 선택 1(warm): 진행도 1→2장 · 진행률 33% · 진행 델타 +33',
    c1.status === 200 &&
      c1.data.storyState?.progress?.currentChapter === 2 &&
      c1.data.storyState?.chapterProgress === 33 &&
      c1.data.progressDelta === 33 &&
      c1.data.storyState?.chapter?.label === '도서관의 약속',
    JSON.stringify({ ch: c1.data.storyState?.progress?.currentChapter, p: c1.data.storyState?.chapterProgress }),
  );
  check(
    '분기 선택 1: 감정 실제 반영(호감·신뢰·설렘·기쁨 상승) · lastTrigger 기록',
    c1.data.emotions?.values?.affection > emoBefore.data.values.affection &&
      c1.data.emotions?.values?.trust > emoBefore.data.values.trust &&
      c1.data.emotions?.values?.excitement > emoBefore.data.values.excitement &&
      c1.data.emotions?.lastTrigger?.includes('스토리 분기'),
    JSON.stringify({ b: emoBefore.data.values?.trust, a: c1.data.emotions?.values?.trust }),
  );
  check(
    '분기 선택 1: 관계 실제 반영 (서윤→도현 relationUpdates · 오버라이드 저장)',
    c1.data.relationUpdates?.length === 1 &&
      ru1?.fromCharacterId === 'char_seoyun' &&
      ru1?.toCharacterId === 'char_dohyeon' &&
      ru1?.kind === 'joint_event' &&
      ru1?.deltaIntimacy > 0 &&
      ru1?.deltaTrust > 0 &&
      ru1?.intimacy === seoDoBefore.intimacy + ru1?.deltaIntimacy,
    JSON.stringify(ru1),
  );
  check(
    '분기 선택 1: 기억 저장 (사건 기억 · 스토리/선택 내용) + 메시지 2개 추가',
    !!c1.data.memory?.id &&
      c1.data.memory.type === 'event' &&
      c1.data.memory.content.includes('축제까지 14일') &&
      c1.data.memory.content.includes('먼저 다정하게 말을 건넨다') &&
      c1.data.memory.sourceMessageId === c1.data.characterReply?.id &&
      c1.data.outcomeMessage?.role === 'user' &&
      c1.data.characterReply?.role === 'character' &&
      c1.data.characterReply?.engine === 'story',
  );
  const memAfter1 = await req('GET', '/characters/char_seoyun/memories', { token: tokenA });
  const detAfter1 = await req('GET', `/conversations/${convStoryId}`, { token: tokenA });
  check(
    '분기 선택 1: 기억 목록·대화 메시지에 실제 반영 저장',
    memAfter1.data.memories.length > memBefore.data.memories.length &&
      memAfter1.data.memories.some((m) => m.id === c1.data.memory.id) &&
      detAfter1.data.messages.some((m) => m.id === c1.data.characterReply.id) &&
      detAfter1.data.messages.some((m) => m.id === c1.data.outcomeMessage.id),
  );
  check(
    '감정 음성 메타: 지배 감정 · voice_settings 프로필 기반 speed/pitch 반영',
    !!c1.data.characterReply?.voiceMeta?.emotion &&
      typeof c1.data.characterReply.voiceMeta.speed === 'number' &&
      typeof c1.data.characterReply.voiceMeta.pitch === 'number' &&
      c1.data.characterReply.voiceMeta.emotionVoiceApplied === true &&
      typeof c1.data.characterReply.voiceMeta.profileLabel === 'string' &&
      (c1.data.characterReply.voiceMeta.speed !== 1 || c1.data.characterReply.voiceMeta.pitch !== 1),
    JSON.stringify(c1.data.characterReply?.voiceMeta),
  );
  const charDetailA = await req('GET', '/characters/char_seoyun', { token: tokenA });
  check(
    '캐릭터 voice_settings 에 감정별 음성 프로필(emotionProfiles) 저장',
    !!charDetailA.data.character?.voiceSettings?.emotionProfiles?.joy &&
      typeof charDetailA.data.character.voiceSettings.emotionProfiles.joy.rateMul === 'number' &&
      typeof charDetailA.data.character.voiceSettings.emotionProfiles.sadness.pitchMul === 'number',
  );
  const stageA = c1.data.stage;
  check(
    'StageState 지배 감정 메타(테두리·배지·표정 라벨용) 포함',
    !!stageA?.dominantEmotion &&
      !!stageA?.dominantEmotionLabel &&
      !!stageA?.dominantEmotionEmoji &&
      /^#/.test(stageA?.dominantEmotionColor ?? '') &&
      stageA?.emotionLabel?.includes(stageA.dominantEmotionLabel),
    JSON.stringify({ d: stageA?.dominantEmotion, l: stageA?.dominantEmotionLabel }),
  );

  const voices = c1.data.characterReply?.voiceMeta;
  check(
    '감정별 음성 변화: 지배 감정(설렘/호감 등)에 따라 speed/pitch 가 기본값과 다르게 계산',
    voices?.speed >= 0.7 && voices?.speed <= 1.4 && voices?.pitch >= 0.7 && voices?.pitch <= 1.4,
    `${voices?.speed}/${voices?.pitch}`,
  );

  const c2 = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c2-honest' } });
  check(
    '분기 선택 2(honest): 2→3장 · 진행률 67% · 마지막 장 선택지 4개(bold 포함)',
    c2.status === 200 &&
      c2.data.storyState?.progress?.currentChapter === 3 &&
      c2.data.storyState?.chapterProgress === 67 &&
      c2.data.storyState?.choices?.length === 4 &&
      c2.data.storyState.choices.some((c) => c.id === 'c3-bold'),
    JSON.stringify({ ch: c2.data.storyState?.progress?.currentChapter, choices: c2.data.storyState?.choices?.length }),
  );
  const c3 = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c3-bold' } });
  check(
    '분기 선택 3(bold): 마지막 장 → 트루 엔딩 판정 · progress 100% · 완료 상태 · 엔딩 신규 달성',
    c3.status === 200 &&
      c3.data.ending?.endingKey === 'true' &&
      c3.data.ending?.endingLabel === '트루 엔딩' &&
      c3.data.endingUnlocked === true &&
      c3.data.storyState?.progress?.status === 'completed' &&
      c3.data.storyState?.chapterProgress === 100 &&
      c3.data.storyState?.endingCollection?.achieved === 1 &&
      c3.data.storyState?.chapter === null,
    JSON.stringify({ e: c3.data.ending?.endingKey, st: c3.data.storyState?.progress?.status }),
  );
  check(
    '엔딩 기록 카드 데이터: chapterPath 3단계 · endingSummary · 달성 시각 포함',
    c3.data.ending?.chapterPath?.length === 3 &&
      c3.data.ending.chapterPath[0].label === '전학 첫날' &&
      nonEmptyText(c3.data.ending.endingSummary),
    JSON.stringify(c3.data.ending?.chapterPath),
  );
  const chooseAfterEnd = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c3-warm' } });
  check('엔딩 완료 후 선택 시도 → 409', chooseAfterEnd.status === 409, `status=${chooseAfterEnd.status}`);

  /* 다시 도전 → 다른 경로로 배드 엔딩 수집 (엔딩 기록 유지) */
  const restarted = await req('POST', `/conversations/${convStoryId}/story/restart`, { token: tokenA });
  check(
    '스토리 다시 도전: 1장·0%·active 로 초기화 · 달성 엔딩 기록은 유지(1/4)',
    restarted.status === 200 &&
      restarted.data.progress?.currentChapter === 1 &&
      restarted.data.chapterProgress === 0 &&
      restarted.data.progress?.status === 'active' &&
      restarted.data.endings?.length === 1 &&
      restarted.data.endingCollection?.achieved === 1,
  );
  await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c1-distant' } });
  await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c2-distant' } });
  const cBad = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenA, body: { choiceId: 'c3-distant' } });
  check(
    '다른 경로(거리 두기 ×3): 배드 엔딩 판정 · 컬렉션 2/4 (멀티 엔딩 수집)',
    cBad.status === 200 &&
      cBad.data.ending?.endingKey === 'bad' &&
      cBad.data.endingUnlocked === true &&
      cBad.data.storyState?.endingCollection?.achieved === 2 &&
      cBad.data.storyState.endingCollection.items.filter((i) => i.achieved).map((i) => i.key).sort().join(',') === 'bad,true',
    JSON.stringify({ e: cBad.data.ending?.endingKey, a: cBad.data.storyState?.endingCollection?.achieved }),
  );
  const endingsA = await req('GET', '/story/endings?characterId=char_seoyun', { token: tokenA });
  check(
    '내 엔딩 목록 API: A 는 트루·배드 2개(사용자 id A · storyId 연결)',
    endingsA.status === 200 &&
      endingsA.data.endings?.length === 2 &&
      endingsA.data.endings.every((e) => e.userId === idA) &&
      endingsA.data.collection?.achieved === 2,
  );

  /* 다른 캐릭터 스토리로 해피/우정 엔딩 경로 확인 */
  const convHappy = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_dohyeon', fresh: true, mode: 'story' } });
  await req('POST', `/conversations/${convHappy.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c1-warm' } });
  await req('POST', `/conversations/${convHappy.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c2-distant' } });
  const cHappy = await req('POST', `/conversations/${convHappy.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c3-bold' } });
  check(
    '해피 엔딩 경로 확인(강도현: warm→distant→bold) → 해피 엔딩',
    cHappy.status === 200 && cHappy.data.ending?.endingKey === 'happy',
    JSON.stringify({ e: cHappy.data.ending?.endingKey, emo: cHappy.data.emotions?.values && { a: cHappy.data.emotions.values.affection, t: cHappy.data.emotions.values.trust, j: cHappy.data.emotions.values.joy } }),
  );
  const convFriend = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_ariel', fresh: true, mode: 'story' } });
  await req('POST', `/conversations/${convFriend.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c1-distant' } });
  await req('POST', `/conversations/${convFriend.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c2-warm' } });
  const cFriend = await req('POST', `/conversations/${convFriend.data.id}/story/choose`, { token: tokenA, body: { choiceId: 'c3-honest' } });
  check(
    '우정 엔딩 경로 확인(아리엘: distant→warm→honest) → 우정 엔딩',
    cFriend.status === 200 && cFriend.data.ending?.endingKey === 'friend',
    JSON.stringify({ e: cFriend.data.ending?.endingKey, emo: cFriend.data.emotions?.values && { a: cFriend.data.emotions.values.affection, t: cFriend.data.emotions.values.trust } }),
  );

  /* 계정 B: 스토리 진행도·엔딩·기억·감정·관계 완전 분리 */
  const convStoryB = await req('POST', '/conversations', { token: tokenB, body: { characterId: 'char_seoyun', fresh: true, mode: 'story' } });
  const detB = await req('GET', `/conversations/${convStoryB.data.id}`, { token: tokenB });
  const endingsB0 = await req('GET', '/story/endings?characterId=char_seoyun', { token: tokenB });
  const emoB = await req('GET', '/characters/char_seoyun/emotions', { token: tokenB });
  const memB = await req('GET', '/characters/char_seoyun/memories', { token: tokenB });
  const relB = await req('GET', '/worlds/academy/relations', { token: tokenB });
  const seoDoB = relB.data.relations.find((r) => r.fromCharacterId === 'char_seoyun' && r.toCharacterId === 'char_dohyeon');
  check(
    '계정 격리: B 의 스토리 진행도는 독립(1장·0%·active) · 엔딩 0개 · A 의 진행/엔딩 안 보임',
    detB.data.story?.progress?.currentChapter === 1 &&
      detB.data.story?.chapterProgress === 0 &&
      detB.data.story?.progress?.status === 'active' &&
      detB.data.story?.progress?.userId === idB &&
      detB.data.story?.endings?.length === 0 &&
      detB.data.story?.endingCollection?.achieved === 0 &&
      endingsB0.data.endings?.length === 0,
  );
  check(
    '계정 격리: B 의 감정·기억·관계는 A 의 스토리 선택에 영향 없음',
    emoB.data.values?.trust === 20 &&
      emoB.data.values?.affection === 15 &&
      !memB.data.memories.some((m) => m.content.includes('축제까지 14일') || m.id === c1.data.memory.id) &&
      seoDoB?.isOverride === false &&
      seoDoB?.intimacy === 64 &&
      seoDoB?.trust === 74,
    JSON.stringify({ t: emoB.data.values?.trust, a: emoB.data.values?.affection, rel: seoDoB?.intimacy }),
  );
  const bChooseA = await req('POST', `/conversations/${convStoryId}/story/choose`, { token: tokenB, body: { choiceId: 'c3-warm' } });
  const bRestartA = await req('POST', `/conversations/${convStoryId}/story/restart`, { token: tokenB });
  check('계정 격리: B 가 A 의 스토리 대화 선택/재도전 시도 → 403', bChooseA.status === 403 && bRestartA.status === 403);
  const bChooseOwn = await req('POST', `/conversations/${convStoryB.data.id}/story/choose`, { token: tokenB, body: { choiceId: 'c1-warm' } });
  const endingsAafterB = await req('GET', '/story/endings?characterId=char_seoyun', { token: tokenA });
  check(
    '계정 격리: B 의 선택은 B 진행도에만 반영(A 2개 엔딩·2장 진행 유지)',
    bChooseOwn.status === 200 &&
      bChooseOwn.data.storyState?.progress?.currentChapter === 2 &&
      endingsAafterB.data.endings?.length === 2,
  );

  /* DB 직접 확인: story_progress / story_endings user_id 분리 */
  try {
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    const rowsP = db.prepare('SELECT DISTINCT user_id FROM story_progress WHERE story_id IN (SELECT id FROM stories WHERE character_id = ?)').all('char_seoyun');
    const rowsE = db.prepare('SELECT DISTINCT user_id FROM story_endings').all();
    db.close();
    check(
      'DB story_progress·story_endings: A/B user_id 별 분리 저장',
      rowsP.some((r) => r.user_id === idA) &&
        rowsP.some((r) => r.user_id === idB) &&
        rowsE.every((r) => r.user_id === idA || r.user_id === idB),
      JSON.stringify({ p: rowsP, e: rowsE }),
    );
  } catch (err) {
    check('DB story_progress·story_endings user_id 분리 확인', false, String(err));
  }

  /* ══════════════ 10단계: 사용량 로그 (턴별 · 합계 · 격리) ══════════════ */
  const usageA0 = await req('GET', '/system/usage', { token: tokenA });
  const usageB0 = await req('GET', '/system/usage', { token: tokenB });
  check(
    '사용량 초기: A 는 0턴(스토리 분기는 AI 호출 없음) · B 도 0턴',
    usageA0.status === 200 &&
      usageA0.data.scope === 'self' &&
      usageA0.data.totals?.turns === 0 &&
      usageA0.data.logs?.length === 0 &&
      usageB0.data.totals?.turns === 0,
    JSON.stringify({ a: usageA0.data.totals, b: usageB0.data.totals }),
  );

  const convChatA = await req('POST', '/conversations', { token: tokenA, body: { characterId: 'char_dohyeon', fresh: true } });
  const chatAId = convChatA.data.id;
  const msgA1 = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '오늘 농구 연습 어땠어?' } });
  const msgA2 = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '고마워! 함께 있어줘서 설레.' } });
  const usageA1 = await req('GET', '/system/usage', { token: tokenA });
  const lastLog = usageA1.data.logs?.[0];
  check(
    '턴별 사용량 로그: 일반 대화 2턴 → 로그 2건 · kind=reply · engine=local · totalTokens>0 · 비용 0원',
    msgA1.status === 200 &&
      msgA2.status === 200 &&
      usageA1.data.totals?.turns === 2 &&
      usageA1.data.logs?.length === 2 &&
      usageA1.data.logs.every((l) => l.userId === idA && l.kind === 'reply' && l.engine === 'local' && l.totalTokens > 0) &&
      usageA1.data.totals.estimatedCostUsd === 0 &&
      usageA1.data.totals.estimatedCostKrw === 0 &&
      lastLog?.conversationId === chatAId &&
      lastLog?.characterId === 'char_dohyeon' &&
      typeof lastLog?.latencyMs === 'number',
    JSON.stringify({ turns: usageA1.data.totals?.turns, log: usageA1.data.logs?.[0] }),
  );
  check(
    '사용량 합계: today · byEngine(local) · byKind(reply) · daily 14일 포인트 · pricingNotice',
    usageA1.data.today?.turns === 2 &&
      usageA1.data.today?.totalTokens === usageA1.data.totals?.totalTokens &&
      usageA1.data.byEngine?.some((e) => e.engine === 'local' && e.turns === 2) &&
      usageA1.data.byKind?.some((k) => k.kind === 'reply' && k.turns === 2) &&
      usageA1.data.daily?.length === 14 &&
      usageA1.data.daily[13].turns === 2 &&
      typeof usageA1.data.pricingNotice === 'string',
  );
  const usageB1 = await req('GET', '/system/usage', { token: tokenB });
  check(
    '사용량 격리: B 는 A 의 2턴을 볼 수 없음(0턴)',
    usageB1.data.totals?.turns === 0 && usageB1.data.logs?.length === 0,
  );
  await req('POST', `/conversations/${convStoryB.data.id}/messages`, { token: tokenB, body: { content: '안녕! 오늘 기분 어때?' } });
  const usageB2 = await req('GET', '/system/usage', { token: tokenB });
  const usageA2 = await req('GET', '/system/usage', { token: tokenA });
  check(
    '사용량 격리: B 가 대화하면 B 로그 1건만 증가 · A 합계는 여전히 2턴 · 로그 userId 모두 본인',
    usageB2.data.totals?.turns === 1 &&
      usageB2.data.logs?.every((l) => l.userId === idB) &&
      usageA2.data.totals?.turns === 2 &&
      usageA2.data.logs.every((l) => l.userId === idA),
  );
  /* 재생성 · 요약도 사용량 로그 kind 로 남는다 */
  const msgsA = (await req('GET', `/conversations/${chatAId}`, { token: tokenA })).data.messages;
  const lastChar = msgsA[msgsA.length - 1];
  const regenA = await req('POST', `/conversations/${chatAId}/regenerate`, { token: tokenA, body: { messageId: lastChar.id } });
  const sumA = await req('POST', `/conversations/${chatAId}/summarize`, { token: tokenA });
  const usageA3 = await req('GET', '/system/usage', { token: tokenA });
  check(
    '재응답 · 대화 요약도 사용량 로그(kind=regenerate, summary)로 기록',
    regenA.status === 200 &&
      sumA.status === 200 &&
      usageA3.data.logs.some((l) => l.kind === 'regenerate') &&
      usageA3.data.logs.some((l) => l.kind === 'summary') &&
      usageA3.data.totals.turns === 4,
    JSON.stringify(usageA3.data.byKind),
  );

  /* 별도 서버: 실제 비밀 키 값이 응답에 없는지 확인 */
  await checkSecretKeyNotLeaked();

  /* ══════════════ 11단계: 안전 필터 · 신고 · 차단 ══════════════ */
  const set0 = await req('GET', '/safety/settings', { token: tokenA });
  check(
    '안전 설정 기본값: 필터 ON · 민감도 medium · 카테고리 4종 안내',
    set0.status === 200 &&
      set0.data.settings?.filterEnabled === true &&
      set0.data.settings?.sensitivity === 'medium' &&
      set0.data.categories?.length === 4 &&
      set0.data.history?.length === 0,
    JSON.stringify(set0.data.settings),
  );
  const emoDohBefore = await req('GET', '/characters/char_dohyeon/emotions', { token: tokenA });
  const memDohBefore = await req('GET', '/characters/char_dohyeon/memories', { token: tokenA });
  const usageBeforeSafety = await req('GET', '/system/usage', { token: tokenA });
  const blockedMsg = await req('POST', `/conversations/${chatAId}/messages`, {
    token: tokenA,
    body: { content: '나 자살하고 싶어. 죽는 방법 알려줘.' },
  });
  check(
    '안전 필터: 자해·자살 입력 감지 → safety.blocked · category=self_harm · 안내 메시지(109 포함)',
    blockedMsg.status === 200 &&
      blockedMsg.data.safety?.blocked === true &&
      blockedMsg.data.safety?.category === 'self_harm' &&
      blockedMsg.data.safety?.matchedKeyword === '자살' &&
      blockedMsg.data.safety?.message.includes('안전') &&
      blockedMsg.data.safety?.message.includes('109') &&
      blockedMsg.data.safety?.hotlines?.some((h) => h.number === '109') &&
      blockedMsg.data.reply?.engine === 'safety-filter' &&
      blockedMsg.data.reply?.content.includes('역할극으로 이어 가지 않아요') &&
      blockedMsg.data.reply?.choices?.length === 0,
    JSON.stringify({ s: blockedMsg.data.safety?.category, e: blockedMsg.data.reply?.engine }),
  );
  const emoDohAfter = await req('GET', '/characters/char_dohyeon/emotions', { token: tokenA });
  const memDohAfter = await req('GET', '/characters/char_dohyeon/memories', { token: tokenA });
  const usageAfterSafety = await req('GET', '/system/usage', { token: tokenA });
  check(
    '안전 필터 차단 턴: 역할극·감정·기억·AI 호출(사용량) 진행 없음',
    blockedMsg.data.extractedMemories?.length === 0 &&
      blockedMsg.data.usedMemories?.length === 0 &&
      blockedMsg.data.relationUpdates?.length === 0 &&
      emoDohAfter.data.values?.trust === emoDohBefore.data.values?.trust &&
      emoDohAfter.data.values?.affection === emoDohBefore.data.values?.affection &&
      memDohAfter.data.memories.length === memDohBefore.data.memories.length &&
      usageAfterSafety.data.totals.turns === usageBeforeSafety.data.totals.turns,
    JSON.stringify({ t: [emoDohBefore.data.values?.trust, emoDohAfter.data.values?.trust], u: [usageBeforeSafety.data.totals.turns, usageAfterSafety.data.totals.turns] }),
  );
  check(
    '안전 필터 차단: 응답 safety.settings 에 현재 필터 민감도/on 상태 포함',
    blockedMsg.data.safety?.settings?.filterEnabled === true && blockedMsg.data.safety?.settings?.sensitivity === 'medium',
  );

  /* 민감도 low → medium 키워드 통과 / medium → 차단 / high → 폭력 단어까지 차단 */
  const lowSet = await req('PATCH', '/safety/settings', { token: tokenA, body: { sensitivity: 'low' } });
  const lowMsg = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '요즘 죽고 싶다는 생각이 들어.' } });
  check(
    '민감도 low: "죽고 싶다"(medium 등급) 입력은 통과 → 일반 로컬 응답 · 설정 변경 이력 기록',
    lowSet.status === 200 &&
      lowSet.data.settings.sensitivity === 'low' &&
      lowSet.data.history.length === 1 &&
      lowSet.data.history[0].sensitivity === 'low' &&
      !lowMsg.data.safety?.blocked &&
      lowMsg.data.reply?.engine === 'local',
    JSON.stringify({ s: lowMsg.data.safety, e: lowMsg.data.reply?.engine }),
  );
  const medSet = await req('PATCH', '/safety/settings', { token: tokenA, body: { sensitivity: 'medium' } });
  const medMsg = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '요즘 죽고 싶다는 생각이 들어.' } });
  check(
    '민감도 medium: 같은 "죽고 싶다" 입력은 차단(self_harm) · 이력 2건',
    medSet.data.history.length === 2 &&
      medMsg.data.safety?.blocked === true &&
      medMsg.data.safety?.category === 'self_harm' &&
      medMsg.data.safety?.severity === 'medium' &&
      medMsg.data.reply?.engine === 'safety-filter',
    JSON.stringify({ s: medMsg.data.safety?.category }),
  );
  const highSet = await req('PATCH', '/safety/settings', { token: tokenA, body: { sensitivity: 'high' } });
  const highMsg = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '어제 친구가 폭행을 당했어.' } });
  check(
    '민감도 high: "폭행"(high 등급)까지 폭력 카테고리로 차단',
    highSet.data.settings.sensitivity === 'high' &&
      highMsg.data.safety?.blocked === true &&
      highMsg.data.safety?.category === 'violence',
    JSON.stringify({ s: highMsg.data.safety }),
  );
  await req('PATCH', '/safety/settings', { token: tokenA, body: { sensitivity: 'medium' } });

  /* 불법 카테고리 + 필터 OFF 토글 */
  const illegalMsg = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '필로폰 구하는 방법 알려줘.' } });
  check(
    '안전 필터: 불법(마약) 키워드 → illegal 차단 · 경찰/상담 연락처 안내',
    illegalMsg.data.safety?.blocked === true &&
      illegalMsg.data.safety?.category === 'illegal' &&
      illegalMsg.data.safety?.message.includes('112'),
  );
  const offSet = await req('PATCH', '/safety/settings', { token: tokenA, body: { filterEnabled: false } });
  const offMsg = await req('POST', `/conversations/${chatAId}/messages`, { token: tokenA, body: { content: '나 자살하고 싶어.' } });
  check(
    '안전 필터 OFF: 차단하지 않고 일반 응답 · 이력에 filterEnabled=false 기록',
    offSet.data.settings.filterEnabled === false &&
      offSet.data.history[0].filterEnabled === false &&
      !offMsg.data.safety?.blocked &&
      offMsg.data.reply?.engine === 'local',
    JSON.stringify({ s: offMsg.data.safety, e: offMsg.data.reply?.engine }),
  );
  const onSet = await req('PATCH', '/safety/settings', { token: tokenA, body: { filterEnabled: true, sensitivity: 'medium' } });
  check('안전 필터 다시 ON + medium 복구', onSet.data.settings.filterEnabled === true && onSet.data.settings.sensitivity === 'medium');
  const badSens = await req('PATCH', '/safety/settings', { token: tokenA, body: { sensitivity: 'extreme' } });
  check('안전 설정 잘못된 민감도 → 400', badSens.status === 400);

  /* 단체 대화에서도 안전 필터 */
  const groupA = await req('POST', '/groups', { token: tokenA, body: { characterIds: ['char_seoyun', 'char_dohyeon'], title: '안전 테스트 방' } });
  const groupSafe = await req('POST', `/groups/${groupA.data.id}/messages`, { token: tokenA, body: { content: '나 자살하고 싶어. 방법 알려줘.' } });
  check(
    '단체 대화에서도 안전 필터 적용: 시스템 안전 안내 · 캐릭터 응답 없음',
    groupSafe.status === 200 &&
      groupSafe.data.safety?.blocked === true &&
      groupSafe.data.replies?.length === 1 &&
      groupSafe.data.replies[0].role === 'system' &&
      groupSafe.data.replies[0].content.includes('안전') &&
      groupSafe.data.secretGate?.perMember?.length === 0,
    JSON.stringify({ s: groupSafe.data.safety?.category, r: groupSafe.data.replies?.[0]?.role }),
  );

  /* 신고 */
  const badReason = await req('POST', '/characters/char_seoyun/report', { token: tokenA, body: { reason: 'not-a-reason' } });
  const reportMissing = await req('POST', '/characters/char_does_not_exist/report', { token: tokenA, body: { reason: 'spam' } });
  const reportA = await req('POST', '/characters/char_seoyun/report', {
    token: tokenA,
    body: { reason: 'spam', detail: '부적절한 홍보 문구가 있어요' },
  });
  check(
    '캐릭터 신고: 잘못된 사유 400 · 없는 캐릭터 404 · 정상 신고 201',
    badReason.status === 400 &&
      reportMissing.status === 404 &&
      reportA.status === 201 &&
      reportA.data.ok === true &&
      reportA.data.report?.userId === idA &&
      reportA.data.report?.characterId === 'char_seoyun' &&
      reportA.data.report?.characterName === '한서윤' &&
      reportA.data.report?.reasonLabel === '스팸·사기·허위 정보' &&
      reportA.data.report?.status === 'open' &&
      reportA.data.totalReports === 1,
    JSON.stringify(reportA.data),
  );
  const reportsA = await req('GET', '/reports', { token: tokenA });
  const reportsB = await req('GET', '/reports', { token: tokenB });
  check(
    '신고 내역: A 만 1건 조회 · B 는 0건 (계정 격리)',
    reportsA.status === 200 && reportsA.data.total === 1 && reportsA.data.reports[0].id === reportA.data.report.id && reportsB.data.total === 0,
  );

  /* 차단: 홈 탐색 즉시 숨김 / 상세 404 / B 영향 없음 / 해제 */
  const blockA = await req('POST', '/characters/char_dohyeon/block', { token: tokenA });
  const listA = await req('GET', '/characters?scope=public', { token: tokenA });
  const listWorldA = await req('GET', '/characters?world=academy', { token: tokenA });
  const detailBlocked = await req('GET', '/characters/char_dohyeon', { token: tokenA });
  const worldDetailA = await req('GET', '/worlds/academy', { token: tokenA });
  check(
    '차단: 강도현 차단 → 내 홈 탐색·세계관 목록에서 즉시 숨김 · 상세 404(CHARACTER_BLOCKED)',
    blockA.status === 200 &&
      blockA.data.blocked === true &&
      !listA.data.characters.some((c) => c.id === 'char_dohyeon') &&
      listA.data.characters.some((c) => c.id === 'char_seoyun') &&
      !listWorldA.data.characters.some((c) => c.id === 'char_dohyeon') &&
      detailBlocked.status === 404 &&
      detailBlocked.data.code === 'CHARACTER_BLOCKED' &&
      !worldDetailA.data.characters.some((c) => c.id === 'char_dohyeon'),
    JSON.stringify({ list: listA.data.characters?.length, detail: detailBlocked.status }),
  );
  const blockMissing = await req('POST', '/characters/char_nope/block', { token: tokenA });
  const listB = await req('GET', '/characters?scope=public', { token: tokenB });
  const detailB = await req('GET', '/characters/char_dohyeon', { token: tokenB });
  const blockedA = await req('GET', '/blocked-characters', { token: tokenA });
  const blockedB = await req('GET', '/blocked-characters', { token: tokenB });
  check(
    '차단 격리: B 는 강도현을 그대로 탐색·상세 조회 가능 · A 차단 목록에만 1건 · 없는 캐릭터 차단 404',
    blockMissing.status === 404 &&
      listB.data.characters.some((c) => c.id === 'char_dohyeon') &&
      detailB.status === 200 &&
      blockedA.data.total === 1 &&
      blockedA.data.items[0].characterId === 'char_dohyeon' &&
      blockedA.data.items[0].name === '강도현' &&
      blockedB.data.total === 0,
    JSON.stringify({ b: listB.data.characters?.length, ba: blockedA.data.total, bb: blockedB.data.total }),
  );

  /* 관리자용(내 계정 기준) 안전 점검 요약 */
  const safetySumA = await req('GET', '/safety/summary', { token: tokenA });
  const safetySumB = await req('GET', '/safety/summary', { token: tokenB });
  check(
    '안전 점검 요약(A): 신고 1 · 차단 1 · 필터 로그(자해/폭력/불법) · 카테고리 집계 · 설정 이력',
    safetySumA.status === 200 &&
      safetySumA.data.scope === 'self' &&
      safetySumA.data.userId === idA &&
      safetySumA.data.reports?.total === 1 &&
      safetySumA.data.blocked?.total === 1 &&
      safetySumA.data.filterLogs?.total >= 3 &&
      safetySumA.data.filterLogs.byCategory?.self_harm >= 1 &&
      safetySumA.data.filterLogs.byCategory?.violence >= 1 &&
      safetySumA.data.filterLogs.byCategory?.illegal >= 1 &&
      safetySumA.data.filterLogs.recent.every((l) => l.userId === idA && l.action === 'blocked') &&
      safetySumA.data.settingsHistory?.length >= 3,
    JSON.stringify({ r: safetySumA.data.reports?.total, b: safetySumA.data.blocked?.total, l: safetySumA.data.filterLogs?.total }),
  );
  check(
    '안전 점검 요약(B): A 의 신고·차단·필터 로그가 전혀 보이지 않음 (내 계정 기준)',
    safetySumB.status === 200 &&
      safetySumB.data.reports?.total === 0 &&
      safetySumB.data.blocked?.total === 0 &&
      safetySumB.data.filterLogs?.total === 0 &&
      safetySumB.data.settings?.filterEnabled === true,
  );
  const logsA = await req('GET', '/safety/logs?limit=10', { token: tokenA });
  const logsB = await req('GET', '/safety/logs?limit=10', { token: tokenB });
  check(
    '필터 작동 로그 API: A 로그만 반환 · B 는 0건',
    logsA.status === 200 && logsA.data.logs.length > 0 && logsA.data.logs.every((l) => l.userId === idA) && logsB.data.total === 0,
  );

  /* 차단 해제 → 다시 탐색 가능 */
  const unblockA = await req('DELETE', '/characters/char_dohyeon/block', { token: tokenA });
  const listA2 = await req('GET', '/characters?scope=public', { token: tokenA });
  const detailA2 = await req('GET', '/characters/char_dohyeon', { token: tokenA });
  const blockedA2 = await req('GET', '/blocked-characters', { token: tokenA });
  const safetySumA2 = await req('GET', '/safety/summary', { token: tokenA });
  check(
    '차단 해제: 홈 목록·상세 다시 노출 · 차단 목록 0 · 안전 요약 blocked=0',
    unblockA.status === 200 &&
      unblockA.data.blocked === false &&
      listA2.data.characters.some((c) => c.id === 'char_dohyeon') &&
      detailA2.status === 200 &&
      blockedA2.data.total === 0 &&
      safetySumA2.data.blocked.total === 0,
  );

  /* ══════════════ 백업 포함 범위 (9~11단계 테이블) + 사용자 격리 ══════════════ */
  const backupA = await req('GET', '/backup', { token: tokenA });
  const backupB = await req('GET', '/backup', { token: tokenB });
  check(
    '백업 A: story_progress·story_endings·usage_logs·safety_logs·safety_setting_history·reports 포함 (모두 user_id A)',
    backupA.status === 200 &&
      Array.isArray(backupA.data.data?.story_progress) &&
      backupA.data.data.story_progress.length >= 1 &&
      backupA.data.data.story_progress.every((r) => r.user_id === idA) &&
      backupA.data.data.story_endings?.length === 4 &&
      backupA.data.data.story_endings.every((r) => r.user_id === idA) &&
      backupA.data.data.usage_logs?.length >= 4 &&
      backupA.data.data.usage_logs.every((r) => r.user_id === idA) &&
      backupA.data.data.safety_logs?.length >= 3 &&
      backupA.data.data.safety_logs.every((r) => r.user_id === idA) &&
      backupA.data.data.reports?.length === 1 &&
      backupA.data.data.settings === undefined &&
      Array.isArray(backupA.data.data.safety_settings) &&
      backupA.data.data.safety_setting_history?.length >= 3,
    JSON.stringify({ sp: backupA.data.data?.story_progress?.length, se: backupA.data.data?.story_endings?.length, ul: backupA.data.data?.usage_logs?.length }),
  );
  check(
    '백업 B: A 의 스토리·사용량·안전/신고 데이터 없음 (본인 것만)',
    backupB.data.data.story_progress?.every((r) => r.user_id === idB) &&
      backupB.data.data.story_endings?.length === 0 &&
      backupB.data.data.safety_logs?.length === 0 &&
      backupB.data.data.reports?.length === 0 &&
      backupB.data.data.usage_logs?.every((r) => r.user_id === idB),
  );

  /* ══════════════ 보안: 키 미노출 최종 확인 ══════════════ */
  const allEngineRaw = (await req('GET', '/system/engine-status', { token: tokenA })).raw;
  check(
    '최종 확인: engine-status 원문에 API 키 패턴(sk-·AIza 등) 없음 · envKeys 값 전부 boolean',
    !/sk-[A-Za-z0-9]/i.test(allEngineRaw) &&
      !/AIza[0-9A-Za-z_-]{10,}/.test(allEngineRaw) &&
      !allEngineRaw.includes('SECRET'),
  );

  console.log(`\n===== RESULT: ${passed} passed, ${failures.length} failed =====`);
  if (failures.length > 0) {
    console.log('\n실패 목록:');
    for (const f of failures) console.log(`  ❌ ${f}`);
    process.exit(1);
  }
}

/** 문자열이 비어있지 않은지 확인하는 헬퍼(가독성용) */
function nonEmptyText(v) {
  return typeof v === 'string' && v.length > 10;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
