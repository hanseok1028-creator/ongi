# ZETA — AI 캐릭터 대화 · 자유 역할극 플랫폼 아키텍처 (1단계 설계 + 2단계 구현 기준)

> 버전 0.1.0 · 최종 갱신 2026-12-22
> 이 문서는 1단계(전체 구조 설계)·2단계(모바일 우선 다크모드 메인 UI)·핵심 백엔드·DB 골격의 실제 구현을 기준으로 작성되었다.
> **목업이 아니라 지금 바로 실행·저장·검색되는 기반**이며, 이후 3~12단계가 그대로 얹힐 수 있도록 프론트(`web/`)와 서버(`server/`), 공용 타입(`shared/`)을 분리했다.

---

## 1. 한눈에 보기

```
┌──────────────────────────── 브라우저 (모바일 390×844 우선 / PC 1280+ 반응형) ────────────────────────────┐
│  web/  React 19 + TypeScript + Vite  ·  다크모드 기본                                                  │
│   ├─ 홈(탐색)        검색 · 세계관 필터 · 추천 히어로 · 캐릭터 카드 · 즐겨찾기                         │
│   ├─ 대화            최근 대화 · 미접속 선제 연락 배지 · 자유 입력 + *행동 묘사* + 선택지 채팅          │
│   │                   └ 기억 드로어(사용된/자동 추출된 기억 · 검색 가중치 근거)                          │
│   ├─ 기억 관리       7종 필터 · 검색(가중치 랭킹) · 고정/잠금 · 추가/수정/삭제                          │
│   ├─ 제작            14필드 폼 · 한 줄 설명 자동 완성(AI 초안) · 내 캐릭터 관리                         │
│   ├─ 대화 탭          미접속 중 선제 연락/사건 알림                                                    │
│   └─ 더보기(세계관)   세계관별 독립 공간 전환 · 혼합형 시간(실시간/×60 가속/정지) · 오프라인 사건 로그   │
│                       · 캐릭터 일정 · 스토리 아크 · JSON 백업/복원 · 엔진 상태                          │
└───────────────────────────────────────┬────────────────────────────────────────────────────────────────┘
                                        │  HTTP  /api/*  (Vite dev proxy → 127.0.0.1:8787, 프로덕션은 동일 서버 정적 서빙)
┌───────────────────────────────────────▼────────────────────────────────────────────────────────────────┐
│  server/  Node.js 22 + Express 5 + TypeScript (ESM, NodeNext)                                          │
│   ├─ routes/api.ts      REST 라우터 (세계관·캐릭터·감정·기억·대화·스토리·백업·인증·메타)                 │
│   ├─ services/          chat.ts(대화 파이프라인) · memoryStore.ts · store.ts(시계/조회) · offlineEvents  │
│   ├─ ai/                provider.ts(어댑터) · local-engine.ts(규칙 기반 엔진) · memory.ts(검색/추출)     │
│   │                     · emotion.ts(18종 렉시콘) · prompt.ts · text.ts(한국어 토큰/조사 처리)           │
│   ├─ db.ts / mappers.ts SQLite(node:sqlite) 스키마·트랜잭션·행 매핑                                      │
│   ├─ seed.ts            세계관 10 · 샘플 캐릭터 6 · 7종 기억 · 관계 · 일정 · 스토리 · 대화 시드           │
│   └─ data/roleplay.db   영구 SQLite 데이터 (WAL) — .gitignore 처리                                       │
└───────────────────────────────────────┬────────────────────────────────────────────────────────────────┘
                                        │  환경변수 .env (서버 전용 · 프론트 번들에 절대 주입하지 않음)
                 ┌──────────────────────┼──────────────────────────┐
                 ▼                      ▼                          ▼
     LocalMemoryEngineProvider   (선택) 외부 LLM API         (설계) 이미지/TTS 어댑터
     · 기본값 · API 키 0원        OpenAI / Anthropic / Gemini  · 현재: 정적 WebP 이미지 + 기기 웹 음성 합성
     · 응답·기억·감정·초안 즉시    AI_API_KEY 존재 시 활성       · 외부 연동 지점은 인터페이스로 분리
```

### 모노레포 구성

| 워크스페이스 | 스택 | 역할 |
|---|---|---|
| `shared/` | TypeScript (ESM, `tsc` → `dist`) | 캐릭터 14필드 · 7종 기억 · 18종 감정 · 세계관 · 관계 · 시간 · 스토리 · API 요청/응답 공용 타입과 상수 |
| `server/` | Express 5 · TypeScript · `node:sqlite` | REST API, SQLite 영구 저장, AI 어댑터, 세계 시계, 선제 연락, 백업/복원 |
| `web/` | React 19 · TypeScript · Vite 8 | 모바일 우선 다크모드 SPA (하단 탭바 / PC 사이드바 반응형) |
| `scripts/` | Node / Python | `dev.mjs`(서버+웹 동시 실행) · `reset-db.mjs` · `verify.py`(Playwright 실제 브라우저 검증) |

### 실행 흐름 (한 턴의 메시지)

```
사용자 입력(자유 텍스트 + *행동 묘사*)
  │  POST /api/conversations/:id/messages
  ▼
chat.ts sendMessage()
  ├ 1. 세계 시계 tick (실제 경과 × time_scale)
  ├ 2. 기억 자동 추출 (규칙 기반) → 중복 판정 → 충돌 판정(conflict_flag) → SQLite INSERT
  ├ 3. 감정 분석(렉시콘) → 18종 누적 + 베이스라인 4% 회귀 → emotion_states UPDATE
  ├ 4. 사용자 메시지 저장 (messages)
  ├ 5. 7종 기억 검색: 키워드45 + 중요도30 + 최근성15 + 빈도5 + 고정5 → 상위 5개
  ├ 6. LLMProvider.generateReply(ctx)  ← 외부 API 실패 시 로컬 엔진 자동 폴백
  │      · 대사 + 행동 묘사 + 선택지 3개 + 음성 메타 + 사용한 기억 id
  ├ 7. 사용된 기억 접근 기록(access_count++) · 외부 LLM 제안 기억 저장
  ├ 8. 캐릭터 응답 저장 (messages) · 대화 상태 갱신 · 사건 로그 기록 · 세계 시간 소폭 진행
  └ 9. 응답 JSON 반환 → 프론트가 버블·"기억 N개 사용"·"새 기억 N개 저장됨" 칩 렌더
```

---

## 2. SQLite 데이터 모델

`server/src/db.ts`의 `SCHEMA_SQL`이 단일 진실 원천이며, 서버 시작 시 `migrate()`가 멱등 실행(`CREATE TABLE IF NOT EXISTS`)된다. `PRAGMA journal_mode=WAL`, `foreign_keys=ON`.

### 2.1 테이블 목록 (13개 + 메타)

| 테이블 | 목적 | 핵심 컬럼 |
|---|---|---|
| `users` | 회원가입/로그인 (3단계 구현) | `id, username UNIQUE, display_name, password_hash(scrypt), password_salt, is_guest, created_at` |
| `favorites` | 사용자별 즐겨찾기 (3단계 구현) | `user_id + character_id PK, created_at` — 기존 전역 `is_favorite` 대체 |
| `sessions` | 세션 토큰 인증 | `token PK, user_id FK, expires_at` |
| `worlds` | 세계관 10종 + 사용자 제작 | `id, slug UNIQUE, name, emoji, accent, tagline, description, is_builtin, created_by` |
| `characters` | 캐릭터 (직접 제작 14필드 + 메타) | 아래 2.2 참고 |
| `memories` | **7종 기억** | `id, character_id, world_id, conversation_id, type, content, keywords(JSON), importance(0~100), pinned, locked, access_scope, conflict_flag, source_message_id, created_at, updated_at, last_accessed_at, access_count` |
| `emotion_states` | **18종 감정** (캐릭터당 1행) | 18개 감정 컬럼(0~100 정수) + `baseline(JSON), last_trigger, updated_at` |
| `character_relations` | 캐릭터↔캐릭터 **독립 관계** | `from_character_id, to_character_id, relation_type, summary, intimacy, trust, conflict, recent_event` |
| `conversations` | 대화방 (사용자·캐릭터당 재사용) | `character_id, world_id, user_id, title, unread_count, last_message_at, last_user_at, last_proactive_at` |
| `chat/sessions` | 세션 토큰 | `sessions: token PK, user_id, created_at, expires_at(30일)` · 만료·무효 토큰은 401 `SESSION_EXPIRED` |
| `memories` | 사용자별 기억 | `user_id(3단계 격리), character_id, world_id …` — 같은 캐릭터라도 계정별 기억 분리 |
| `emotion_states` | 감정 18종 | PK `(user_id, character_id)` — 계정별 감정 누적 분리 |
| `characters` | 제작·관리 고도화 (4단계) | `share_code UNIQUE(8자), appearance_meta(JSON: hair/background/pose/seasonalOutfits/imagePrompt)` 추가 · `owner_id` 소유자만 수정/삭제 · `is_public=0` 비공개 |
| `messages` | 대화 기록 영구 저장 | `role(user/character/system), content, action_text(*행동*), choices(JSON), emotion_delta, memories_used(JSON), memories_extracted(JSON), voice_meta(JSON), proactive, engine, created_at` |
| `world_events` | 오프라인 사건 로그 · 선제 연락 · 새 기억 | `type(proactive_message/offline_event/world_event/schedule/story), title, description, occurred_at, acknowledged, conversation_id` |
| `world_clock` | 혼합형 시간 (세계당 1행) | `mode(realtime/fast/paused), time_scale, current_time, last_tick_at` |
| `character_schedules` | 캐릭터 일정 | `time_start, time_end, activity, location, days` |
| `stories` | 스토리 아크 · 선택 분기 · 결말 | `title, premise, status(active/completed/paused), current_chapter, branches(JSON), ending_state` |

### 2.2 `characters` 의 직접 제작 14필드 매핑

| # | 14필드 | 컬럼 | # | 14필드 | 컬럼 |
|---|---|---|---|---|---|
| 1 | 이름 | `name` | 8 | 가족관계 | `family` |
| 2 | 나이 | `age` | 9 | 배경 | `background` |
| 3 | 성별 | `gender` | 10 | 취미 | `hobbies` |
| 4 | 외모 | `appearance` | 11 | 호불호 | `likes_dislikes` |
| 5 | 성격 | `personality` | 12 | 세계관 | `world_setting` |
| 6 | 말투 | `speech_style` | 13 | 플레이어 관계 | `player_relation` |
| 7 | 목소리 | `voice` | 14 | 직업 | `occupation` |

메타데이터: `tagline, tags(JSON), greeting, color, image_url, expressions(JSON 표정), outfits(JSON 복장), voice_settings(JSON pitch/speed/timbre/sampleLine), popularity, recommend_score, is_public, is_favorite, owner_id, world_id, created_at, updated_at`
→ 인기/추천/공개여부/즐겨찾기 + 이미지/표정/복장 + 음성 설정 완비.

### 2.3 격리 원칙 (기억 섞임 방지)

- 모든 기억·관계·일정·스토리·시계·사건은 `world_id` 를 가진다.
- 기억 검색은 항상 `character_id` 로 조회한 목록 안에서만 수행 → 다른 캐릭터·다른 세계관의 기억은 구조적으로 섞일 수 없다.
- `access_scope`: `character`(해당 캐릭터 전용) / `shared`(같은 세계관 공유 가능) / `secret`(비밀 — 강한 키워드 일치 시에만 검색 결과에 노출).
- 시드 데이터에서 `world_academy`(서윤·도현), `world_fantasy`(아리엘·카이렌)만 2인 이상이며, 각 세계관 안에서만 관계가 연결된다.

---

## 3. 7종 기억 검색 파이프라인

구현: `server/src/ai/memory.ts → searchMemories()` / `GET /api/characters/:id/memories/search?q=` 로 점수 근거(breakdown)까지 확인 가능.

### 3.1 7종 기억

| 키 | 라벨 | 기본 중요도 | 기본 범위 | 예시 |
|---|---|---|---|---|
| `short_term` | 단기 기억 | 30 | character | "오늘 아침 매점에 딸기우유를 사러 갔는데 품절이었다." |
| `long_term` | 장기 기억 | 70 | character | "한서윤은 딸기우유와 추리소설을 좋아한다." |
| `person` | 인물 기억 | 65 | character | "플레이어의 이름은 한석이다." |
| `event` | 사건 기억 | 60 | character | "지난 가을 축제에서 대사를 잊어버렸다." |
| `relation` | 관계 기억 | 65 | character | "도현은 이웃 오빠이자 라이벌이다." |
| `world` | 세계관 기억 | 55 | shared | "한빛고등학교 3층 끝에 옥상 정원이 있다." |
| `secret` | 비밀 기억 | 80 | secret | "사실 무대 공포증이 있어 손이 떨린다." |

### 3.2 단계별 처리

1. **후보 로드**: `character_id` 로 조회 (세계관 격리는 조회 결과가 이미 해당 `world_id` 로 고정).
2. **토큰화**: 소문자화 → 구두점 제거 → 불용어 제거 → 한국어 조사/어미 근사 제거(`은/는/이/가/을/를/에서/…`, `하는/한다/하고/…`) + 한글 2-gram.
3. **키워드 겹침 점수**
   - `wordCoverage = 일치 단어 수 / min(질의 단어 수, 4)`
   - `bigramCoverage = 일치 2-gram / 질의 2-gram`
   - `keyword = clamp(0.7·min(1, wordCoverage) + 0.2·bigramCoverage + (키워드 직접 일치 시 0.1), 0, 1)`
   - 질의에 `내/나/내가/플레이어` 같은 본인 지칭이 있으면 `플레이어…` 로 시작하는 기억에 `+0.15` 우대.
4. **가중 합산** (`shared`의 `MEMORY_SEARCH_WEIGHTS`)
   ```
   score = 0.45·keyword
         + 0.30·(importance / 100)
         + 0.15·exp(-ageDays / 14)          // 최근성: 14일 반감기
         + 0.05·min(1, ln(1+accessCount)/ln(11))  // 접근 빈도
         + 0.05·pinned                      // 중요 고정
   ```
5. **비밀 게이트**: `access_scope='secret'` 은 `keyword < 0.35` 이면 후보에서 제외.
6. **정렬·반환**: 점수 내림차순 상위 K(대화 턴 5개, 검색 UI 10개/200개)와 `scoreBreakdown` 반환.
7. **사용 추적**: 응답에 실제로 쓰인 기억은 `access_count++`, `last_accessed_at` 갱신.
8. **단기→장기 승격**: `short_term` 중 2일 경과 & 중요도 ≥45 & `locked=0` 이면 `long_term` 으로 자동 승격.
9. **충돌 표시**: 같은 주제(이름·나이 등)의 기존 기억과 내용이 다르면 기존·신규 모두 `conflict_flag=1` (덮어쓰지 않고 UI에 ⚠ 표시).

### 3.3 자동 추출 규칙 (`extractMemoriesFromText`)

사용자 메시지 + 행동 묘사에서 규칙으로 후보를 만든다. (외부 LLM 연결 시 LLM이 제안한 `newMemories`를 합산)

- 이름(`내 이름은 X…`) → `person`, 중요도 88, 주제 `이름`
- 나이(`17살`) → `person`, 70 / 직업·학교(`고등학교`, `반장`, `개발자`…) → `person`, 62
- 좋아함/싫어함(`X를 좋아해/싫어해`, `좋아하는 건 X`) → `long_term`, 60~64 (질문·기억 소환 문장은 제외)
- 비밀/고백 문장 → `secret`, 82, scope `secret`
- 약속(`약속`, `다음에 …하자`) → `event`, 72
- 관계(`내 친구`, `선배`, `동생`…) → `relation`, 68
- 세계관 정보(`이 세계`, `마법`, `우주정거장`…) → `world`, 56, scope `shared`
- 사건(축제·시험·생일·발표…) → `event`, 66 / 일상 서술 → `short_term`, 36

중복 판정: 같은 타입 + 내용 토큰 Jaccard > 0.82 (또는 동일 문자열) → 저장하지 않음.
잠금(`locked=1`) 기억은 자동 승격·충돌 덮어쓰기·삭제 대상에서 보호된다.

### 3.4 잠금(`locked`) vs 고정(`pinned`)

- **고정(pinned)**: 검색 점수 +5%, 목록 상단 정렬, 잠겨 있지 않으면 자동 수정 가능.
- **잠금(locked)**: AI 자동 승격/충돌 수정 보호 + UI 삭제 차단(409). 직접 수정은 사용자가 가능하며, 삭제하려면 먼저 잠금을 해제해야 한다.

---

## 4. 18종 감정 누적 시스템

구현: `server/src/ai/emotion.ts` · `emotion_states` 테이블 · `PATCH /api/characters/:id/emotions`.

18종: 기쁨·슬픔·분노·놀람·호감·질투·서운함·외로움·불안·두려움·설렘·자존심·후회·죄책감·신뢰·실망·그리움·안도감 (0~100 정수).

- 각 캐릭터는 `baseline`(기본 성향)을 JSON으로 보관하고, 매 턴:
  ```
  next[k] = clamp( round( cur[k] + (baseline[k] - cur[k]) * 0.04 + delta[k] ), 0, 100 )
  ```
  즉 델타 누적 + 베이스라인으로 4% 완만 회귀.
- `delta` 는 19개 규칙 렉시콘(감사·애정·칭찬·거친 말·사과·위로·두려움·시험·축제·비밀·작별·만남·기억 소환·서운함·질문·웃음·신뢰·질투)으로 계산.
- 현재 기분(`moodFromEmotions`): 분노≥48 → `angry`, 서운함≥45 → `hurt`, 두려움/불안≥45/55 → `afraid`, 슬픔≥45 → `sad`, 호감/설렘≥55 → `happy`, 호감≥35 → `shy`, 그 외 `calm`. 기분은 로컬 엔진 응답 톤과 `chatSub` 표시, 음성 메타에 반영된다.
- 외부 LLM 모드에서는 LLM이 반환한 `emotionDelta`(±20 제한)를 같은 누적식에 합산한다.
- UI: 상세 화면 18종 바 그리드 + 상위 감정 칩 + 최근 자극 라벨, 채팅 헤더에 대표 감정 표시.

---

## 5. 세계관 · 혼합형 시간 · 선제 연락

### 5.1 혼합형 시간 (`world_clock`)
- `realtime`(×1): 실제 시간과 1:1.
- `fast`(×60): 실제 1분 = 세계 1시간 (학원물·SF 시드 기본).
- `paused`: 정지 — 선제 연락이 발생하지 않음.
- `tickClock(worldId)`: 요청 시 `(now - last_tick_at) × time_scale`(최대 6시간) 만큼 `current_time` 진행.
- 수동 진행: `+1시간/+6시간/+하루` 버튼 → `world_events`에 시간 진행 로그 기록.
- 프론트는 모든 시각을 `Asia/Seoul` 기준으로 표시.

### 5.2 미접속 선제 연락 · 오프라인 사건 (`processProactive`)
- 대화 목록/상세 조회 시 실행. 대화별로 `세계 경과 시간 = (실제 경과) × time_scale`.
- 조건: 마지막 사용자 메시지 이후 ≥ 6세계시간 AND 마지막 선제 연락 이후 ≥ 6세계시간.
- 충족 시 캐릭터·시간대(아침/낮/저녁/한밤)에 맞는 선제 메시지를 결정적으로 생성해 `messages(proactive=1)` 저장, `conversations.unread_count++`, `world_events(proactive_message)` 기록 → 대화 탭 배지·핑크 테두리·"미접속 중 먼저 연락" 라벨.
- 24세계시간 이상 비어 있었다면 `offline_event` 템플릿(세계관별)을 하루 1회까지 사건 로그에 추가.
- 대화를 열면 `POST /api/conversations/:id/read` 로 `unread_count=0`, 사건 확인 처리.

### 5.3 스토리 아크
- `stories`: 아크 제목·전제·현재 챕터·선택 분기(`branches`: chapter/label/description/taken)·결말 상태(`status`, `ending_state`).
- 6명 샘플 모두 3장 분기 시드 보유, 상세/더보기에서 확인·`PATCH /api/stories/:id`로 진행 상태 갱신 가능.
- 7단계(스토리 분기·결말)에서 분기 선택을 대화 선택지와 연결하는 확장 지점이 마련되어 있다.

---

## 6. AI 어댑터 설계

### 6.1 인터페이스 (`server/src/ai/types.ts`)

```ts
interface LLMProvider {
  kind: 'local' | 'openai' | 'anthropic' | 'gemini';
  label: string; model: string | null; external: boolean; notice: string;
  generateReply(ctx: ReplyContext): Promise<ReplyResult>;
  generateProactive(ctx: ProactiveContext): Promise<ProactiveResult>;
  draftCharacter(description: string, worldSlug?: string): Promise<CharacterDraft>;
}
```

`getProvider()` (`server/src/ai/provider.ts`)가 `AI_API_KEY` 유무로 선택한다.

### 6.2 기본: `LocalMemoryEngineProvider` (로컬 메모리 엔진 · 규칙 기반 · 결정적)

- **가짜 "무한 기억 LLM"이 아니다.** 외부 유료 API 키 없이도 실제 end-to-end 가 동작하도록 만든 규칙 기반 시뮬레이션 엔진이며, UI에 항상 `로컬 메모리 엔진 · 외부 AI API 연결 시 고도화` 로 투명하게 표시한다.
- 캐릭터의 성격·말투에서 6가지 아키타입(`tsundere/cool/logical/noble/playful/warm`)과 3가지 어법(`casual/polite/archaic`)을 판별해 템플릿 풀을 고르고, 의도 12종(인사·애정·칭찬·욕설·사과·위로·기억 소환·질문·부탁·작별·유머·일반) × 감정 무드 5종으로 응답을 조립한다.
- `seed = hash(conversationId:userMessageId)` 기반 결정적 선택 → 같은 입력은 같은 결과(테스트·검증 재현 가능).
- 검색된 기억을 **자연스럽게 한 가지만** 인용: 기억 내용의 `플레이어`/캐릭터 이름을 어법에 맞게 1·2인칭으로 변환, 새로 추출된 기억은 "이제 기억할게" 틀, 과거 기억은 "그러고 보니 기억나" 틀, 직전 응답에서 이미 쓴 기억은 반복 인용하지 않음.
- 선택지 3개(의도별 라벨·이모지·대사), 음성 메타(톤·속도·피치·길이) 생성.
- `draftCharacterLocal`: 설명에서 세계관·성별·나이·직업·성향·말투를 감지하고 이름·외모·배경·첫 인사를 결정적으로 초안화 (`reasoning`에 감지 근거를 명시).

### 6.3 외부 LLM 어댑터 (구현되어 있으나 키 미보유로 미검증)

- `ExternalLLMProvider` 가 OpenAI Chat Completions(`response_format: json_object`), Anthropic Messages API, Gemini `generateContent`(`responseMimeType: application/json`)를 호출한다.
- `.env` 예시:
  ```dotenv
  AI_PROVIDER=openai      # openai | anthropic | gemini
  AI_API_KEY=sk-...       # 서버 전용, 절대 커밋·프론트 노출 금지
  AI_MODEL=gpt-4.1-mini   # 생략 시 공급자별 기본값
  ```
- 시스템 프롬프트(`ai/prompt.ts`)에 캐릭터 14필드·세계관·현재 세계 시각·18종 감정 수치·검색된 기억(점수/중요도/고정 여부)·최근 대화를 주입하고, JSON 스키마(`content, actionText, choices[], emotionDelta{}, voiceTone, newMemories[]`)를 강제한다.
- 응답은 25초 타임아웃, HTTP 오류·JSON 파싱 실패 시 **로컬 엔진으로 자동 폴백**(콘솔 경고) → 외부 API 장애에도 대화가 끊기지 않는다.
- 기억 추출·감정 렉시콘·세계 시계는 외부 모드에서도 로컬 규칙이 안전망으로 함께 동작한다.
- **검증 상태**: 키가 없는 환경이므로 실제 외부 호출은 테스트하지 못했다. 키를 넣은 뒤 `GET /api/health`의 `engine.externalConnected=true` 와 한 턴 응답으로 확인해야 한다.

### 6.4 키 보안
- `.env` 는 프로젝트 루트(또는 `server/.env`)에서 `server/src/config.ts` 만 `dotenv` 로 읽는다.
- `web/` 번들은 `VITE_*` 환경변수도 사용하지 않으며, 서버는 `/api/health`·`/api/meta` 로 `engine, model, notice` 같은 비민감 상태만 노출한다. API 키·프롬프트·내부 설정은 응답에 포함되지 않는다.
- `.gitignore` 에 `.env`, `.env.*`, `server/data/`, `*.db` 포함.

---

## 7. 이미지 · 음성 어댑터 (설계와 현재 구현)

| 영역 | 현재 구현 (0원) | 외부 API 연결 시 확장 지점 |
|---|---|---|
| **캐릭터 이미지** | 샘플 6명 포트레이트를 `images` 명령으로 생성 → `web/public/characters/*.webp`(864×1152 → 900px 폭 WebP, 장당 83~177KB). 사용자 제작 캐릭터는 이미지 URL 입력 또는 그라디언트 이니셜 아바타 자동 생성. | `CharacterImageProvider` 를 추가해 OpenAI `gpt-image-1` / Google Imagen / Replicate SDXL 등을 호출하고 결과를 `web/public/generated/` 또는 오브젝트 스토리지에 저장. `characters.image_url`·`expressions[]`(JSON)·`outfits[]`(JSON) 필드가 이미 준비되어 있어 생성 결과를 그대로 채울 수 있다. |
| **표정/복장** | `expressions`, `outfits` 메타데이터 JSON 저장 (시드에 2~3종). | 표정별 이미지 변형 생성(`--edit` 기반) 후 `expressions[].imageUrl` 추가. |
| **음성 (TTS)** | **기기(브라우저) Web Speech API** 로 대사 읽기(한국어 보이스, `voice_meta.speed/pitch` 반영). 외부 TTS 미연결 시에도 음성 재생이 실제로 된다. `messages.voice_meta` 에 톤·감정·속도·피치·예상 길이 저장. | `VoiceProvider` 인터페이스로 ElevenLabs / OpenAI TTS / Google Cloud TTS / Azure Speech 연결 → 오디오 파일을 저장하고 `voice_meta.audioUrl` 로 재생. 비용은 글자 수/크레딧 과금. |
| **프론트 노출** | 없음 (키 자체가 없음). | 오디오·이미지도 서버가 프록시하거나 서명 URL을 발급해 키가 브라우저에 노출되지 않도록 한다. |

---

## 8. API 요약

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/health`, `/api/meta` | 상태 · AI 엔진 메타(키 비노출) · 통계 |
| GET/POST | `/api/worlds` | 세계관 목록(캐릭터 수 포함) / 새 세계관 |
| GET | `/api/worlds/:idOrSlug` | 세계관 상세(시계·캐릭터·사건·일정·스토리) |
| PATCH / POST | `/api/worlds/:idOrSlug/clock`, `/clock/advance` | 시간 모드/배속 변경, 시간 진행 |
| GET / POST | `/api/worlds/:idOrSlug/events`, `/api/events/:id/ack` | 사건 로그, 확인 처리 |
| GET | `/api/characters?world=&q=&sort=&favorite=` | 목록(추천/인기/최신, 세계관, 검색, 즐겨찾기) |
| POST | `/api/characters/draft` | 한 줄 설명 → 캐릭터 자동 초안 |
| GET/POST/PATCH/DELETE | `/api/characters`, `/api/characters/:id` | 상세 / 생성 / 수정(내 캐릭터만) / 삭제(내 캐릭터만) |
| POST | `/api/characters/:id/favorite` | 즐겨찾기 토글 |
| GET/PATCH | `/api/characters/:id/emotions` | 18종 감정 조회 / 직접 수정·리셋 |
| GET/POST | `/api/characters/:id/memories` | 7종 기억 목록(타입·검색) / 추가 |
| GET | `/api/characters/:id/memories/search?q=` | 검색 파이프라인 결과 + 점수 근거 |
| PATCH/DELETE | `/api/memories/:id` | 수정 / 삭제(잠금 시 409) |
| GET/POST | `/api/conversations` | 목록(선제 연락 처리 포함, unreadTotal) / 시작(첫 인사 생성) |
| GET | `/api/conversations/:id` | 대화 상세(메시지·캐릭터·세계관·감정·시계) |
| POST | `/api/conversations/:id/messages` | **핵심 대화 파이프라인** |
| POST | `/api/conversations/:id/read` | 읽음 처리 |
| GET/POST/PATCH | `/api/stories` | 스토리 아크 조회/생성/수정 |
| GET/POST | `/api/backup`, `/api/backup/restore` | JSON 전체 백업 / 복원(트랜잭션, FK 순서 재삽입) |
| POST/GET | `/api/auth/register`, `/login`, `/me`, `/logout` | scrypt 해시 + 세션 토큰(3단계 대비). 토큰 없으면 로컬 사용자 `local-user` 로 동작 |

---

## 9. 비용 · 한계 및 정직한 구현 범위

### 9.1 지금 실제로 동작하는 것 (외부 API 키 0원)

- 10개 세계관(현대·학원물·로맨스·판타지·이세계·미래·SF·스릴러·역사·직접 제작)과 `world_id` 격리된 영구 SQLite 저장
- 샘플 캐릭터 6명(학원물 2·판타지 2·로맨스 1·SF 1) — 14필드, 6장 AI 생성 WebP 포트레이트, 7종 기억 42개, 18종 감정, 캐릭터 간 관계 4개, 일정 16개, 스토리 아크 6개, 대화 시드 2개
- 홈 탐색(검색·세계관 칩·추천 히어로 3·정렬·즐겨찾기), 캐릭터 상세(프로필·18종 감정·관계·기억 요약·스토리·일정·음성 미리듣기)
- 실제 대화: 자유 입력 + `*행동 묘사*` 분리 + 선택지 3개 전송, 메시지·선택지·음성 메타 SQLite 저장
- 기억 자동 추출 → 저장 → 키워드/중요도/최근성/빈도/고정 가중 검색 → 응답 인용 → "기억 N개 사용"·"새 기억 N개 저장됨" 칩과 드로어에 근거 표시
- 18종 감정 누적·회귀, 분노/서운함/호감 등에 따른 응답 톤 변화
- 기억 관리: 7종 필터, 검색(파이프라인 설명 포함), 고정/잠금, 추가·수정·삭제(잠금 보호), 충돌 표시
- 제작: 14필드 폼 + 한 줄 설명 기반 자동 초안 + 내 캐릭터 수정·삭제
- 혼합형 시간(실시간/×60 가속/정지/+시간 진행), 미접속 선제 연락 + unread 배지, 오프라인 사건 로그, 캐릭터 일정, 스토리 아크
- JSON 백업 다운로드 / 복원(트랜잭션)
- 회원가입·로그인·세션(scrypt + Bearer 토큰) API — UI는 단일 로컬 사용자 모드
- 모바일 390×844 다크모드 우선 + PC 1280×800 사이드바 그리드 반응형
- 기기 내장 웹 음성 합성으로 대사 읽기

### 9.2 외부 API·유료 서버가 필요한 것 (솔직한 한계)

| 항목 | 현재 상태 | 필요한 것 | 비용 감각(추정 · 실제 가격표 확인 필요) |
|---|---|---|---|
| **자연어 응답 품질** | 규칙 기반 로컬 엔진 — 템플릿 조합이라 자유로운 장문·맥락 추론은 제한적 | `AI_API_KEY` (OpenAI/Anthropic/Gemini). 어댑터·프롬프트·폴백은 이미 구현됨 | 텍스트 LLM: 턴당 입력 1~3천 토큰·출력 200~500 토큰. 경량 모델(GPT-4.1-mini/Flash 급)은 대화 수백~수천 턴에 수천 원~수만 원 수준, 고급 모델(Sonnet/GPT-4급)은 턴당 수십 원~수백 원 수준으로 추정 |
| **기억 추출의 의미 이해** | 한국어 규칙·정규식 기반(이름·나이·취향·사건·비밀·약속·관계·세계관) — 비유·복문·긴 문맥은 놓칠 수 있음 | 외부 LLM 모드에서 `newMemories` 제안을 합산(구현됨) 또는 임베딩 검색 도입 | 임베딩: 1천 토큰당 매우 저렴(수십 원 미만 수준), 벡터 DB는 SQLite-vec/로컬 무료 가능 |
| **고급 감정·관계 추론** | 렉시콘 델타 + LLM emotionDelta | LLM 모드 | 텍스트 LLM 비용에 포함 |
| **캐릭터 표정/복장 이미지 생성** | 샘플 6장 정적 WebP, 사용자 캐릭터는 URL/그라디언트 | 이미지 생성 API | 이미지 1장당 약 $0.01~$0.08(모델·해상도별) 수준으로 추정 |
| **고품질 음성(TTS)** | 브라우저 Web Speech API(기기 보이스) | ElevenLabs/OpenAI TTS/Google TTS | 대사 1줄(약 50자)당 수 원~수십 원, 월 구독형은 별도 |
| **다중 사용자·소셜·실시간** | 단일 로컬 사용자 + Bearer 토큰 구조 | Postgres/서버 호스팅, OAuth, 푸시 알림 서버 | 호스팅 월 수만 원~, 푸시(FCM) 무료 |
| **장기 기억 벡터 검색** | 키워드+2-gram+가중치 랭킹(투명·결정적) | 임베딩 + 하이브리드 검색 | 저비용~무료(로컬 모델) |
| **콘텐츠 안전/연령 제한** | 시드·프롬프트 수준의 건전성, 필터 없음 | 운영 단계 모더레이션 API·정책 | 별도 |

> 이 프로젝트는 **로컬 엔진 모드에서 "무한 기억 LLM"이라고 주장하지 않는다.** UI(홈 상단 pill, 채팅 헤더, 더보기 엔진 카드)에 항상 `로컬 메모리 엔진` 과 한계를 표시하고, 외부 키를 넣으면 같은 인터페이스로 자동 고도화된다.

---

## 10. 검증 (2단계 완료 기준)

`scripts/verify.py` — 실제 서버(`web/dist` 정적 서빙) + Playwright Chromium.

- 모바일 390×844 (dsf 2, 터치, 다크모드, ko-KR) · PC 1280×800
- 검증 항목: 홈 로드(6카드·히어로3) → 세계관 필터 → 즐겨찾기 토글·필터 → 상세(18감정·관계) → 대화 시작 → 메시지 전송(추출·검색·선택지) → 기억 드로어 → 기억 관리(7종 필터·검색·파이프라인·수정·추가·고정) → 제작 자동 초안 → 더보기(시계 모드·사건) → 대화 탭
- 콘솔 에러 0 · 페이지 에러 0
- 스크린샷: `screenshots/01-home-dark.png`, `02-character-detail.png`(+`02b-character-emotions.png`), `03-chat-memory.png`(+`03b`, `03c` 드로어), `04-memory-manager.png`(+`04b-memory-search.png`), `05-pc-home.png`
- 별도 API 스모크 34개 항목 통과(세계관·시계·캐릭터·대화·기억·스토리·백업/복원·인증·필터)
- 빌드: `shared`·`server`·`web` 타입체크·빌드 오류 0

### 실행 방법

```bash
# 1) 설치 (Node 22.5+ 필요 · SQLite node:sqlite 실험 플래그 사용)
npm install

# 2) 개발 모드 (서버 8787 + Vite 5173 프록시)
npm run dev
#   → http://127.0.0.1:5173

# 3) 프로덕션 빌드 + 단일 서버 실행 (web/dist 정적 서빙)
npm run build
npm start
#   → http://127.0.0.1:8787

# 4) 타입체크 / DB 초기화 / 브라우저 검증
npm run typecheck
npm run db:reset
npm run build && npm start &   # 또는 별도 터미널
python3 scripts/verify.py      # LD_LIBRARY_PATH 필요 시 환경에 맞게 지정
```

> 참고: 이 환경의 Node 22.12.0 은 `node:sqlite` 를 `--experimental-sqlite` 플래그로 제공한다. `better-sqlite3` 는 현재 환경에서 세그멘테이션 폴트가 발생해 사용하지 않았다. `npm run dev`·`npm start`·`db:reset` 스크립트에 플래그가 포함되어 있고, `server/src/db.ts` 한 곳에서만 SQLite를 감싸므로 Node 22.13+ 에서는 플래그 없이도 동작한다.

---

## 11. 다음 단계 계획 (3~12단계)

| 단계 | 내용 | 현재 기반 위에서 할 일 |
|---|---|---|
| 3 | 회원가입/로그인 UI · 내 계정 | ✅ 구현: `/auth/register·login·me·logout·password`, 로그인/회원가입 모달, localStorage 토큰·만료 처리, 전 데이터 `user_id`/`owner_id` 격리 |
| 4 | 캐릭터 제작 고도화 | ✅ 구현: 이미지 업로드(`uploads/` 검증 저장), 표정·복장·헤어·배경·자세·계절 의상 슬롯, 음성 프리셋·속도·감정 변화·미리듣기, 공개/비공개·공유 코드, 복제. 외부 이미지 생성 API(`ImageProvider`)는 미연결(프롬프트·슬롯 메타까지) |
| 5 | 기억 시스템 고도화 | ✅ 구현: 하이브리드 검색(키워드+BM25+로컬 임베딩), 자동 요약, 타임라인, 충돌 해결 |
| 6 | 감정·관계 심화 | ✅ 구현: 18종 감정 누적·표정 매핑, 요약·기억 인출 고도화 |
| 7 | 독립 캐릭터 관계 · 비밀 보호 심화 | ✅ 구현: 관계 동적 갱신(사용자별 오버라이드·relation_events), 관계 그래프/카드/직접 편집/배지, Secret Gate(shared_with·API/프롬프트 차단·공개 조건·공개 로그) |
| 8 | 혼합형 시간 · 미접속 자율 사건 · 단체 대화 | ✅ 구현: 사용자별 격리 시계·시간대 일정/장소/기분, 자율 사건 엔진(world_events+memories+관계+선제연락), 부재 중 요약 배너, 같은 세계관 2~3명 단체 대화 |
| 9 | 음성 TTS 고품질화 | `VoiceProvider`(ElevenLabs/OpenAI TTS), 음성 메시지 재생·다운로드, 대사별 감정 톤 |
| 10 | 외부 LLM 실연결·검증 | `.env` 키로 OpenAI/Anthropic/Gemini 스트리밍 응답, 토큰 사용량 대시보드, 모더레이션 |
| 11 | 소셜·공유·수익화 | 캐릭터 공유 링크, 사용자 제작 마켓, 크레딧 과금 |
| 12 | 모바일 앱 패키징·출시 | Capacitor(기존 REAL LIFE 와 동일 방식) 안드로이드 래핑, 푸시 알림(선제 연락), 오프라인 캐시 |

---

## 12. 디렉터리 맵

```
ai-roleplay/
├─ package.json                 npm workspaces + scripts(dev/build/start/typecheck/db:reset/verify)
├─ .env.example                 서버 전용 환경변수 예시 (실제 .env 는 gitignore)
├─ shared/src/index.ts          공용 도메인 타입·상수 (7종 기억, 18 감정, 세계관 10종, API 타입)
├─ server/
│  ├─ src/index.ts              Express 진입점 (API + web/dist 정적 서빙)
│  ├─ src/config.ts             .env 로드 · 포트 · DB 경로 · AI 설정
│  ├─ src/db.ts                 스키마 DDL · 마이그레이션 · 트랜잭션
│  ├─ src/seed.ts               세계관 10 · 캐릭터 6 · 기억 42 · 관계 · 일정 · 스토리 · 대화 시드
│  ├─ src/routes/api.ts         REST 라우트 전체
│  ├─ src/services/             chat.ts · memoryStore.ts · store.ts · offlineEvents.ts
│  ├─ src/ai/                   provider.ts · local-engine.ts · memory.ts · emotion.ts · prompt.ts · text.ts · types.ts
│  ├─ src/mappers.ts            snake_case row ↔ shared 타입
│  └─ data/roleplay.db          (런타임 생성 · gitignore)
├─ web/
│  ├─ src/App.tsx               화면 전환 스택 · 하단 탭바/사이드바 · 메타/배지
│  ├─ src/views/                Home · CharacterDetail · Conversations · Chat · Memory · Create · More
│  ├─ src/components/           Avatar/Portrait · CharacterCard · icons
│  ├─ src/api.ts · utils.ts · styles.css
│  └─ public/characters/*.webp  AI 생성 캐릭터 포트레이트 6장
├─ scripts/                     dev.mjs · reset-db.mjs · verify.py
├─ docs/ARCHITECTURE.md         이 문서
├─ screenshots/                 검증 스크린샷
└─ README.md
```

---

## 8. 5~6단계 구현 메모 (2026-12-22)

### 8.1 스키마 v3 추가분 (`server/src/db.ts`)
- `conversations`: `mode(free|story|roleplay)`, `reply_length(short|normal|long)`, `formality_mode(auto|polite|casual)`, `pinned`, `archived`, `summary_covered_count`, `last_summary_at`
- `messages`: `thought_text` — `(속마음)` 독백 저장
- `memory_conflicts`: `id, user_id, character_id, old_memory_id, new_memory_id, status(open|kept_old|replaced|merged), created_at, resolved_at`
- `conversation_summaries`: `id, user_id, conversation_id, character_id, world_id, content, highlights(JSON), message_count, from_message_count, created_memory_ids(JSON), created_at`
- 기존 DB는 `migrate()`에서 `addColumnIfMissing` 로 비파괴 마이그레이션된다. 백업/복원은 새 두 테이블도 같은 `user_id` 범위로 포함한다.

### 8.2 5단계 — 대화 파이프라인 확장
- `ReplyContext` 에 `mode · replyLength · formalityMode` 추가. 로컬 엔진은 모드별 선택지(`STORY_CHOICES` / `ROLEPLAY_CHOICES`)·행동 풀·스토리 훅·길이 애드덤·속마음 풀을 사용하고, 외부 LLM 프롬프트(`prompt.ts`)는 같은 설정을 지시문으로 반영한다.
- 응답 메시지 `emotion_delta` 에는 이번 턴의 실제 감정 변화량(분석 델타 + 베이스라인 회귀 반영)을 저장해 UI 뱃지(`호감 +15 · 기쁨 +11 · 설렘 +8`)로 표시한다.
- `stage.ts` 가 지배 감정·기분·캐릭터 `expressions` 슬롯·현재 `character_schedules` 시간대 장소로 표정/장소/기분 슬롯을 계산한다.
- 대화 관리 API: `PATCH/DELETE /conversations/:id`, `POST /conversations/:id/regenerate`, `POST /conversations/:id/undo`, `POST /conversations/:id/messages/:messageId/edit|branch`, `POST /conversations/:id/summarize`, `POST /conversations/:id/messages/stream`(SSE: accepted → chunk → done). 모든 경로는 대화 소유자 `user_id` 를 검증한다.

### 8.3 6단계 — 하이브리드 검색 · 요약 · 충돌 · 타임라인
- `ai/retrieval.ts`: BM25(k1=1.2, b=0.75, 조사 제거 단어 + 한글 2-gram)와 로컬 해시/n-gram 임베딩(128차원, L2 정규화, 코사인 유사도)을 제공. `searchMemories(memories, query, { mode })` 는 `hybrid|keyword|embedding` 모드별 가중치로 `score_breakdown`(keyword·bm25·embedding·importance·recency·frequency·pinned)을 반환한다.
  - hybrid: 키워드 25% · BM25 20% · 임베딩 15% · 중요도 20% · 최근성 10% · 빈도 5% · 고정 5%
  - embedding: 임베딩 50% · BM25 15% · 키워드 10% · 중요도 13% · 최근성 7% · 빈도 3% · 고정 2%
  - keyword: 기존 키워드 45% · 중요도 30% · 최근성 15% · 빈도 5% · 고정 5%
- `ai/summarizer.ts` + `services/summaryService.ts`: 12메시지마다 자동 또는 수동 요약 → `conversation_summaries` 저장 + `대화 요약`(long_term), `사건`·`약속`(event), `관계 변화`(relation), `핵심 사실`(person) 기억으로 압축 저장. 외부 LLM 은 `buildSummaryPrompt` 로 같은 구조의 요약을 요청하고 실패 시 로컬 요약기로 폴백한다.
- 충돌 해결: `GET /api/memories/conflicts`, `POST /api/memories/conflicts/:id/resolve` (`keep_old`: 새 기억 삭제 / `replace`: 기존 삭제 / `merge`: 두 내용·키워드·중요도 병합). 잠긴 기억은 삭제·교체가 409로 차단된다.
- 타임라인: `GET /api/memories/timeline?characterId=` — KST 날짜 그룹, 기억 + 대화 요약 항목, `sourceMessageId`·`conversationId` 로 원본 대화 점프.
- 내보내기: `GET /api/memories/export` — 현재 사용자 소유 기억만 `zeta-memory-export` JSON 으로 반환.
- 단기→장기 승격: `shouldPromoteShortTerm` — 잠금 기억 제외, 1일 이상 + (중요도 45 이상 OR 접근 2회 이상 OR 2일 이상+중요도 35 이상+접근 1회), 승격 시 중요도 +5.

---

## 13. 7~8단계 구현 메모 (2026-12-22 · 스키마 v4)

### 13.1 스키마 v4 추가분 (기존 DB 비파괴 자동 마이그레이션)
- `memories.shared_with TEXT DEFAULT '[]'` — 비밀을 알려도 되는 다른 캐릭터 id 허용 목록.
- `character_relations`: `user_id NULL(시드 기본) | 사용자 id(오버라이드)`, `base_relation_id`, `is_override` + 유니크 인덱스 `(user_id, world_id, from_character_id, to_character_id)`. 시드 기본 행은 절대 UPDATE 하지 않는다.
- `relation_events`: 관계 변화·공동 사건 로그(`kind, summary, delta_intimacy, delta_trust, delta_conflict, source(conversation|autonomous|manual|system)`).
- `secret_reveals`: 비밀 공개 로그(`memory_id, owner_character_id, revealed_to_character_id NULL=플레이어, condition_type, condition_detail, message_excerpt`).
- `group_conversations` · `group_members` · `group_messages` — 단체 대화(방·멤버·메시지, 모두 `user_id`/`world_id` 격리).
- `user_presence` · `offline_state` — 마지막 접속 시각·세계별 자율 사건 생성 상태.
- `world_clock` 을 `(user_id, world_id)` 복합 PK 로 비파괴 재구축(기존 전역 행은 `local-user` 로 이관, 사용자별 시계는 첫 접근 시 지연 생성).

### 13.2 7단계 — 관계 심화 · Secret Gate
- `services/relations.ts`: `listEffectiveRelations` 가 시드 기본(user_id NULL)과 사용자 오버라이드(user_id=me)를 방향쌍 기준으로 병합하고 배지(`RELATION_BADGE_META`: 절친·연인 후보·라이벌·어색·신뢰하는 동료·긴장 관계·지인)·최근 사건 로그를 붙인다.
- 대화 동적 갱신: `applyConversationRelationUpdates` 가 같은 세계관 다른 캐릭터 이름(별칭 포함) 언급 + 칭찬/험담·갈등/약속/중립 신호를 감지해 `character_relations` 오버라이드 수치와 `relation_events` 를 갱신하고, 응답 `relationUpdates` 로 UI 칩에 표시한다.
- 직접 편집/복원: `PATCH /api/relations/:id`(오버라이드 upsert, 시드 보호), `POST /api/relations/:id/reset`(오버라이드 삭제 → 시드 복원). 다른 사용자의 오버라이드 id 는 404.
- Secret Gate: `services/secrets.ts` — 다른 캐릭터 시점 `GET /api/characters/:id/secrets?viewerCharacterId=` 는 허용되지 않은 비밀의 `content` 를 `null` 로 마스킹(원문·키워드 미노출). `canCharacterKnowSecret` 은 `shared_with` 포함 또는 비-explicit 명시 공개 로그만 허용. 1:1 대화 공개 조건은 `(직접 질문 AND 신뢰도 ≥ 45)` 또는 `(키워드 일치 AND 신뢰도 ≥ 50)` 이며, 충족 시 `secret_reveals` + `world_events(secret_reveal)` 로그와 `secretReveals` 알림 칩 데이터를 반환한다. `prompt.ts` 도 `secretSection`/`groupSection` 으로 차단 개수와 허용 비밀만 명시한다.
- UI: `web/src/components/RelationsPanel.tsx` — SVG 관계 그래프·관계 카드(수치·배지·최근 사건 로그·직접 편집/시드 복원)·Secret Gate 뷰어 전환(본인/다른 캐릭터 시점)·shared_with 토글·비밀 공개 로그. 1:1 `ChatView` 는 `비밀이 드러났어요!` / 관계 변화 칩을 표시한다.

### 13.3 8단계 — 사용자별 시간 · 자율 사건 · 단체 대화
- `services/store.ts`: 모든 시계 함수가 `userId` 를 받아 `(user_id, world_id)` 행만 갱신하며, 비정상 시각 데이터 자가 복구.
- `services/stage.ts`: 현재 시간대 일정(자정 넘김 포함)·다음 일정·시간대 기분·활동을 `StageState` 에 반환.
- `services/autonomous.ts`: 마지막 접속 후 세계 시간 12시간 이상 경과(`processOfflineForUser`) 또는 `POST /api/worlds/:idOrSlug/offline/simulate`(시간 시뮬레이션)·`POST /clock/advance` 시 같은 세계관 캐릭터들의 일상 사건(우연한 만남·다툼·약속·고민·소문)을 생성한다. 각 사건은 `world_events(autonomous_event, acknowledged=0)` + 참여 캐릭터별 `memories(event)` + 양방향 관계 변화(`relation_events`, source=autonomous) + 대화가 있으면 `proactive_message` 메시지/사건으로 저장된다. `GET /api/offline-summary` 는 "부재 중 일어난 일 N건" 요약·세계별 집계·이벤트 목록을 반환하고 `POST /api/offline-summary/ack` 로 모두 확인한다.
- `services/groups.ts`: `POST /api/groups`(같은 세계관 2~3명 검증), `GET /api/groups`, `GET/PATCH/DELETE /api/groups/:id`, `POST /api/groups/:id/messages`. 응답 생성 시 멤버별로 자신의 비밀이 아닌 기억 + `shared_with`/명시 공유된 비밀만 검색 풀에 넣고, 다른 멤버의 비밀·사적 기억은 제외한다. 응답 후 금지 비밀 문자열이 섞였는지 안전망 검사까지 수행하며, `secretGate.perMember` 로 멤버별 차단·허용 개수와 참조 기억 id·관계 힌트를 반환한다. 로컬 엔진은 각 멤버의 감정 상태·관계 배지·자기 기억만 참조해 순서대로 반응하고, 외부 LLM 프롬프트에도 같은 단체 컨텍스트와 차단 지시를 넣는다.
- UI: `OfflineBanner`(홈·대화 목록 상단 배너), `GroupChatView`(멤버 아바타·Secret Gate 칩·관계 칩·멤버별 응답), `ConversationsView` 단체방 생성 모달/목록.

### 13.4 정직한 한계 (로컬 엔진 vs 외부 LLM)
- 위 기능은 **외부 AI 키 없이 로컬 규칙 기반 엔진만으로 end-to-end 동작하며 검증되었다**. 관계 감지·관계 갱신·자율 사건 템플릿·단체 대화 반응·비밀 공개 판정은 모두 결정적 규칙/렉시콘 기반이라 미묘한 풍자·복문 관계 추론은 제한적이다.
- 외부 LLM(`AI_API_KEY`) 연결 시에도 같은 제한·비밀 게이트가 프롬프트(`prompt.ts`)에 반영되지만, 이 환경에는 키가 없어 외부 모델의 실제 호출·품질은 검증하지 못했다(폴백 경로만 검증).

### 13.5 검증 스크립트
- `scripts/test_stage78.mjs` — 68개 API 검증 항목(관계 동적 갱신/직접 편집/시드 보호, 비밀 차단/공개 조건/shared_with/로그, 사용자별 시계/일정 변화, 자율 사건·부재 요약, 단체 대화 독립 기억 참조/비밀 미유출, A/B 격리, 백업 범위).
- `scripts/verify_stage78.py` — Playwright 390×844 다크모드: 관계 칩·비밀 공개 칩 → 더보기 관계 그래프/직접 편집/Secret Gate → +하루 시뮬레이션/부재 배너 → 단체 대화 2턴(비밀 미유출), 콘솔·페이지 에러 0, 스크린샷 `12-relations-secrets.png` · `13-offline-events.png` · `14-group-chat.png`.

---

## 14. 9~12단계 구현 메모 (2026-12-22 · 스키마 v5)

### 14.1 스키마 v5 추가분 (기존 DB 비파괴 자동 마이그레이션)
- `story_progress` — `(user_id, story_id)` 유니크. `current_chapter, total_chapters, progress, chosen_branches(JSON), status(active|completed), ending_key, conversation_id, started_at, updated_at, completed_at`. **진행도·선택 분기는 계정별 분리**된다.
- `story_endings` — `(user_id, story_id, ending_key)` 유니크. 달성한 엔딩 기록(`ending_label, ending_type, ending_summary, chapter_path(JSON), achieved_at`) → 멀티 엔딩 컬렉션.
- `usage_logs` — 턴별 토큰/추정 비용 로그(`user_id, conversation_id, character_id, group_id, kind, engine, model, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, latency_ms, created_at`).
- `engine_preferences` — 사용자별 전환 시뮬레이션 선택 기록(`user_id PK, preferred_engine, updated_at`).
- `safety_logs` · `safety_settings` · `safety_setting_history` — 안전 필터 차단 로그(카테고리·민감도·매칭 키워드·발췌)와 사용자별 필터 ON/OFF·민감도(low/medium/high) 설정 및 변경 이력.
- `reports` — 캐릭터 신고(`user_id, character_id, reason, detail, status, created_at`).
- `blocked_characters` — 사용자별 차단 목록(`user_id + character_id PK`).
- 기존 v4 DB 사본(.tmp-test/zeta-s78-final.db)으로 v5 자동 마이그레이션 검증: `schema_meta.version=5`, 기존 worlds/characters/memories/conversations/stories/relations 보존, 새 9개 테이블 생성.

### 14.2 9단계 — 스토리 분기·멀티 엔딩 · 감정 음성/표정
- `services/story.ts`: `buildChapterChoices()` 가 각 장면(챕터)마다 분기 선택지 3개(마지막 장 4개, `bold` 포함)를 결정적으로 생성한다. 각 선택지는 `emotionDelta`(실제 `emotion_states` 반영) · `relationDelta`(같은 세계관 다른 캐릭터와의 관계에 `applyRelationDelta` + `relation_events`, source=`story`) · `responseText`(캐릭터 응답 메시지) · 사건 기억(`memories`)을 만든다.
- 엔딩 판정 `evaluateEnding()`: **트루**(거리 두기 0회 + 신뢰≥40 + 호감≥34 + 진심 분기≥2) / **해피**(호감≥28 또는 기쁨≥26·설렘≥10) / **우정**(신뢰≥30) / **배드**(거리 두기≥2 또는 위 조건 미달) 4종. `다시 도전`은 진행도만 초기화하고 `story_endings` 기록은 유지한다.
- API: `GET /api/characters/:id/story`, `GET /api/story/endings`, `POST /api/conversations/:id/story/choose`, `POST /api/conversations/:id/story/restart`. 대화 상세(`GET /api/conversations/:id`)는 `mode=story`일 때 `story`(현재 챕터·진행률·목표 힌트·분기 선택지·엔딩 컬렉션)를 함께 반환한다.
- UI(`ChatView`): 스토리 모드 상단 `story-panel` — 스토리 제목, `N장 / M장` 배지, **진행률 바(%)**, `🎯 목표 힌트`, 분기 선택지 가로 스크롤 카드, 완료 시 엔딩 요약·컬렉션·`다시 도전`. 엔딩 달성 시 **엔딩 기록 카드 시트**(달성 경로 3단계·4종 컬렉션·다시 도전).
- 감정 연동: 공용 `EMOTION_VOICE_PROFILES`(18종 rateMul/pitchMul) + `resolveEmotionVoice(voiceSettings, emotion)` → `voiceMeta.speed/pitch`로 저장되어 기기 Web Speech `SpeechSynthesisUtterance.rate/pitch`에 실제 반영. `voice_settings.emotionProfiles` 로 사용자 캐릭터별 덮어쓰기 가능. `StageState`에 `dominantEmotion*`/`emotionLabel` 추가 → 채팅 헤더 아바타 테두리(emotion ring)·배지·표정 라벨, 메시지별 아바타 테두리·감정 배지, 음성 칩(감정·속도·피치)에 표시.

### 14.3 10단계 — 엔진/토큰 대시보드
- `services/usage.ts`: `logUsage()`가 응답·재생성·요약·선제 연락·초안·단체 대화 턴마다 `usage_logs`에 기록(외부 LLM은 응답의 실제 usage 우선, 로컬은 글자 수 기반 어림 토큰·비용 0원). `getUsageSummary(userId)`는 본인 범위의 totals/today/byEngine/byKind/14일 daily/최근 로그를 반환한다.
- `getEngineStatus(userId)`는 `activeEngine`, `providers` 4종(local/OpenAI/Anthropic/Gemini: active·keyConfigured boolean·selectedByEnv·model·비용 추정), `envKeys`(`AI_API_KEY`, `AI_PROVIDER`, `AI_MODEL`, 공급자 전용 키 — 모두 boolean), `preference`, `simulation.configHint`, `keyPolicy`만 노출한다. **키 값은 어떤 필드에도 포함하지 않는다** (별도 테스트 서버에서 실제 비밀 키를 주입해 응답 원문 미포함 검증).
- `simulateEngine(userId, engine)`: 전환 시뮬레이션 — 키 미설정 시 `applied=false, fallbackToLocal=true`, 로컬 유지 안내 + 4종 비교표 반환. 선택은 사용자별 `engine_preferences`에 기록.
- UI(`MoreView`): AI 엔진 & 토큰 대시보드 카드 — 활성 엔진·키 boolean 칩·공급자 카드·오늘/누적 턴·토큰·원화 추정 비용·14일 막대·전환 시뮬레이션 결과·턴별 로그.

### 14.4 11단계 — 안전·신고·차단
- `services/safety.ts`: 규칙 기반 `checkSafety(text, settings)`. 카테고리 `self_harm / violence / illegal / dangerous`, 등급 `low/medium/high` 규칙을 민감도 설정에 따라 적용(기본 medium). 차단 시 `safety_logs` 기록 + `buildSafetyBlockNotice()`가 안전 안내(도움 연락처 포함)를 반환한다.
- `chat.ts sendMessage()`/`groups.ts sendGroupMessage()`는 필터 차단 시 역할극 생성·감정/관계/기억 처리·AI 호출(사용량 로그)을 모두 건너뛰고 `safety` 안내를 반환한다(`reply.engine='safety-filter'`, 단체 대화는 system 메시지).
- 신고·차단: `POST /api/characters/:id/report`(사유 6종), `GET /api/reports`, `POST/DELETE /api/characters/:id/block`, `GET /api/blocked-characters`. `GET /api/characters` 목록·세계관 상세 캐릭터·상세 조회에서 차단한 캐릭터를 사용자별로 즉시 제외/404(`CHARACTER_BLOCKED`).
- 안전 설정·요약: `GET/PATCH /api/safety/settings`(변경 이력), `GET /api/safety/summary`(내 계정 기준 신고·차단·필터 로그/카테고리 집계·설정 이력), `GET /api/safety/logs`.
- UI: 캐릭터 상세의 `🚩 신고`/`🚫 차단` 모달, `더보기`의 안전 점검 카드(필터 토글·민감도·통계·로그·신고 내역·차단 목록/해제·설정 이력).

### 14.5 12단계 — PWA · 배포
- `web/public/manifest.webmanifest`, `web/public/sw.js`(앱 셸 precache + navigation network-first fallback + 정적 자산 stale-while-revalidate, `/api`·`/uploads` 제외), `web/public/icons/icon-192.png`·`icon-512.png`·`apple-touch-icon.png`, `web/index.html` 메타 태그, `web/src/pwa.ts`(prod에서 SW 등록·beforeinstallprompt 캡처·상태 구독).
- `MoreView`의 PWA 설치 카드(서비스 워커/manifest/아이콘 상태·설치 버튼·Android/iOS 안내).
- `Dockerfile` 멀티스테이지(build: npm ci + npm run build → runtime: npm ci --omit=dev + dist만 복사, `USER node`, `/data` 볼륨, HEALTHCHECK), `.dockerignore`, `.env.example`, `docs/DEPLOYMENT.md`. Docker 데몬이 없는 환경이므로 동일한 runtime 스테이지 디렉터리를 만들어 `server/dist/index.js` 기동·`/api/health`·`/`·manifest/SW/아이콘 200을 검증했다.

### 14.6 정직한 한계 (9~12단계)
- 위 기능은 모두 **로컬 메모리 엔진 + 로컬 SQLite**로 end-to-end 검증되었다. 스토리 분기 서사·선택지 효과·엔딩 판정·안전 필터는 결정적 규칙/템플릿 기반이며, 외부 LLM 연결 시에도 같은 규칙 안전망이 유지된다(외부 LLM 실제 호출 품질은 키가 없어 미검증).
- 안전 필터는 키워드·정규식 기반 기본 필터로, 우회 표현·맥락적 위험(은유 등)은 놓칠 수 있다. 운영 단계에서는 `checkSafety()`를 외부 모더레이션 API로 교체·보강하는 것이 좋다.
- 사용량 비용은 공개 단가 기준 **추정치**(1M 토큰당 USD·환율 1,400원 가정)이며 실제 청구액과 다를 수 있다.
- Docker 이미지 빌드·클라우드(Render/Fly.io/Railway) 실배포는 이 환경에 Docker 데몬/계정이 없어 실행하지 못했고, Dockerfile·문서와 로컬 runtime 스테이지 레이아웃 검증까지 마쳤다.

### 14.7 검증 스크립트
- `scripts/test_stage912.mjs` — 73개 API 검증 항목(스토리 분기·4종 엔딩 경로·재도전·컬렉션·A/B 격리, 감정 음성 프로필/StageState, 사용량 로그/합계/격리, 엔진 상태 boolean/키 비노출(비밀 키 주입 별도 서버 포함)/전환 시뮬레이션, 안전 필터 카테고리/민감도/토글/이력/단체 대화, 신고/차단/해제/안전 요약, 백업 범위, PWA 정적 자산).
- `scripts/verify_stage912.py` — Playwright 390×844 다크모드: 스토리 1~3장 진행·분기·트루 엔딩 카드·재도전 → 감정 링/배지/음성 메타 → 일반 대화 1턴 → 안전 필터 안내 카드 → 엔진/토큰 대시보드·전환 시뮬레이션 → 신고·차단(홈 숨김)·안전 점검·해제 → PWA manifest/SW 등록·설치 카드, 콘솔·페이지 에러 0, 스크린샷 `15-story-branch-ending.png` · `16-engine-usage-dashboard.png` · `17-safety-pwa-more.png`.
