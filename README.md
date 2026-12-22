# ZETA — AI 캐릭터 대화 · 자유 역할극 플랫폼

> 1단계(아키텍처) + 2단계(모바일 우선 다크모드 UI) + **3단계(회원가입·로그인 · 사용자별 데이터 격리)** + **4단계(캐릭터 스튜디오 고도화)**
> 모노레포: `shared/` (공용 타입) · `server/` (Express 5 + TypeScript + SQLite) · `web/` (React 19 + Vite)

![홈 다크모드](screenshots/01-home-dark.png)

## 빠른 시작

```bash
npm install            # Node 22.5+ (node:sqlite 사용 · 스크립트에 --experimental-sqlite 포함)

# 개발 모드: API 서버 8787 + Vite 5173 (프록시)
npm run dev            # → http://127.0.0.1:5173

# 프로덕션: 빌드 후 단일 서버(8787)가 web/dist 정적 서빙
npm run build
npm start              # → http://127.0.0.1:8787

# 그 밖에
npm run typecheck      # shared · server · web 타입체크
npm run db:reset       # SQLite 삭제 → 다음 시작 시 시드 재생성
python3 scripts/verify.py            # 1~2단계 회귀 브라우저 검증 + 스크린샷
python3 scripts/verify_stage34.py    # 3~4단계 브라우저 검증 (인증·스튜디오·공유·로그아웃/재로그인)
# 백엔드 API 격리 테스트 (테스트용 서버를 따로 띄워 실행)
#   PORT=8791 DB_PATH=/tmp/zeta.db node --experimental-sqlite server/dist/index.js &
#   node --experimental-sqlite scripts/test_stage34.mjs http://127.0.0.1:8791 /tmp/zeta.db
```

첫 실행 시 SQLite(`server/data/roleplay.db`)에 자동 시드된다: 세계관 10종, 샘플 캐릭터 6명(학원물 2 · 판타지 2 · 로맨스 1 · SF 1), 7종 기억 42개, 18종 감정, 캐릭터 간 관계, 일정, 스토리 아크, 대화 2개(미접속 선제 연락 배지 포함).

## 이번 범위에서 실제로 되는 것

- **3단계 · 회원가입/로그인 + 사용자별 데이터 격리**: 헤더 계정 버튼 · 로그인/회원가입 모달(게스트로 바로 시작 유지) · `더보기` 내 계정 카드(닉네임/비밀번호 변경, 로그아웃, 계정 전환) · localStorage 토큰 자동 유지 및 새로고침 세션 복원 · 만료/무효 토큰 401 `SESSION_EXPIRED` 처리. 대화·메시지·기억·18종 감정·즐겨찾기(`favorites` 테이블)·비공개 캐릭터·커스텀 세계관·이벤트·백업/복원이 모두 `user_id`/`owner_id` 로 격리되며, 공용 시드 캐릭터·기본 세계관은 모든 사용자가 탐색·대화할 수 있습니다. 게스트의 공개 캐릭터 등록/백업 복원은 로그인 모달로 안내합니다.
- **4단계 · 캐릭터 스튜디오**: 14필드 + 한 줄 설명 AI 초안 · 이미지 업로드(브라우저에서 최대 1024px WebP/JPEG 변환 → 서버 `uploads/` 저장, 매직바이트·2.5MB 제한) / URL / 프리셋 · 표정·복장·헤어·배경·자세·계절별 의상 슬롯과 일관성 프롬프트 · 음성 프리셋/기기 Web Speech 음성 선택/속도 0.7x~1.4x 슬라이더/감정별 음성 변화 on·off/미리듣기 · 공개·비공개 설정과 공유 링크·8자 코드 복사 · 내 캐릭터 목록(수정·복제·삭제·공유) · 필수값/길이 검증
- **홈(탐색)**: 검색 · 세계관 필터 칩(10종) · 추천 히어로(실제 AI 생성 포트레이트 6장 WebP) · 정렬(추천/인기/최신) · 즐겨찾기(사용자별) · 세계관 독립 배지
- **캐릭터 상세**: 14필드 프로필 · **18종 감정** 바 그리드 · 캐릭터 간 **독립 관계**(친밀도/신뢰/갈등) · 7종 기억 요약 · 스토리 아크 · 일정 · 목소리 미리듣기(기기 웹 음성 합성)
- **대화**: 최근 대화 이어하기 · 미접속 중 선제 연락/사건 배지 · 자유 입력 + `*행동 묘사*` + 선택지 3개 · 메시지 → SQLite 저장 → **기억 자동 추출** → **7종 기억 검색** → **감정 누적** → 응답 · "기억 N개 사용" / "새 기억 N개 저장됨" 칩 → 기억 드로어(점수·가중치 근거)
- **기억 관리**: 7종 필터 · 검색(파이프라인 단계 설명) · 중요 고정(`pinned`) · 잠금(`locked`, 자동 수정/삭제 보호) · 추가/수정/삭제 · 충돌(`conflict_flag`) 표시
- **제작**: 14필드 직접 제작 폼 · 한 줄 설명으로 **캐릭터 자동 초안**(AI 초안) · 외형/음성 메타 슬롯 · 내 캐릭터 수정/복제/삭제/공유
- **세계관/더보기**: 내 계정 카드 · 세계관별 독립 공간 전환 · **혼합형 세계 시계**(실시간 ×1 / 가속 ×60 / 정지, +1시간/+6시간/+하루) · 오프라인 사건 로그 · 일정 · 스토리 아크 · **내 계정 범위 JSON 백업/복원** · 엔진 상태
- **백엔드**: REST API 45여 개, SQLite 15테이블(사용자별 favorites, memories/emotion_states/world_events `user_id`), scrypt+30일 만료 세션 토큰 인증, 이미지 업로드 검증 저장, 공유 코드 조회, 캐릭터 복제, 세계관·사용자 이중 격리. 기존 1단계 DB는 시작 시 비파괴 자동 마이그레이션(스키마 v2)

## AI 엔진 — 솔직한 현재 상태

| 모드 | 조건 | 동작 |
|---|---|---|
| **로컬 메모리 엔진 (기본)** | 외부 키 없음 | 규칙 기반·결정적 시뮬레이션. 대화·기억 자동 추출·가중 검색·감정 누적·선택지·캐릭터 초안·선제 연락이 **즉시 end-to-end** 동작. UI에 항상 "로컬 메모리 엔진"으로 표시. |
| **외부 LLM (선택)** | `.env` 의 `AI_API_KEY` | OpenAI / Anthropic / Gemini 어댑터가 동일한 `LLMProvider` 인터페이스로 응답 생성. 실패 시 로컬 엔진으로 자동 폴백. |

```dotenv
# .env (서버 전용 · 절대 커밋/프론트 노출 금지 — .env.example 참고)
AI_PROVIDER=openai        # openai | anthropic | gemini
AI_API_KEY=sk-...
AI_MODEL=gpt-4.1-mini
```

- API 키는 서버(`server/src/config.ts`)만 읽으며 `/api/meta`는 엔진 이름·모델명·안내문만 노출한다.
- 외부 LLM 경로는 키가 없는 환경이라 실제 호출 검증은 하지 못했다(구현·타입체크·폴백 경로만 검증).
- 이미지: 샘플 6장은 생성해 넣었고, 사용자 캐릭터는 **프로필 이미지 업로드(서버 `uploads/` 저장)** / URL / 프리셋 / 그라디언트 아바타를 지원한다. 표정·복장·계절별 변형 이미지를 만드는 외부 이미지 생성 API(`ImageProvider`)는 아직 미연결이며, 슬롯 메타와 일관성 프롬프트만 저장·표시한다.
- 음성: 외부 TTS 대신 **기기(브라우저) 웹 음성 합성**으로 실제 재생 가능(프리셋·기기 음성 선택·속도 0.7~1.4x·감정별 변화 적용). `messages.voice_meta` 메타 저장. ElevenLabs 등 외부 TTS(`VoiceProvider`)는 미연결.

자세한 아키텍처·DB 스키마·기억 검색 공식·감정 시스템·비용/한계·3~12단계 로드맵은 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** 참고.

## 검증 스크린샷

| | |
|---|---|
| ![홈](screenshots/01-home-dark.png) 홈 (390×844 다크) | ![상세](screenshots/02-character-detail.png) 캐릭터 상세 · 18종 감정/관계 |
| ![대화](screenshots/03-chat-memory.png) 대화 · 기억 추출/검색 | ![기억](screenshots/04-memory-manager.png) 기억 관리 (7종) |
| ![PC](screenshots/05-pc-home.png) PC 1280×800 반응형 | ![검색](screenshots/04b-memory-search.png) 기억 검색 파이프라인 |
| ![인증](screenshots/06-auth-modal.png) 로그인/회원가입 모달 (3단계) | ![스튜디오](screenshots/07-character-studio.png) 캐릭터 스튜디오 (4단계) |
| ![계정](screenshots/08-account-profile.png) 로그인된 내 계정 · 데이터 분리 상태 | |

추가: `03b-memory-extracted-drawer.png`, `03c-memory-used-drawer.png`, `02b-character-emotions.png`.

검증 결과: Playwright 실제 브라우저 검증(1~2단계 + 3~4단계) 전 단계 통과 · **콘솔 에러 0 · 페이지 에러 0** · 백엔드 API 스모크 34개 항목 + **3~4단계 API 격리 테스트 99개 항목 통과** · `shared`/`server`/`web` 타입체크·빌드 오류 0.

## 디렉터리

```
shared/   공용 타입 (7종 기억 · 18종 감정 · 14필드 캐릭터 · 세계관 · 관계 · 스토리 · API)
server/   Express 5 + TypeScript + node:sqlite (routes · services · ai · seed · db · uploads/)
web/      React 19 + TypeScript + Vite (views · components/AuthModal · auth.tsx · styles.css · public/characters)
docs/     ARCHITECTURE.md
scripts/  dev.mjs · reset-db.mjs · verify.py · verify_stage34.py · test_stage34.mjs
screenshots/
```

> 기존 `REAL LIFE` 프로젝트는 손대지 않았다. 이 프로젝트는 `/workspace/ai-roleplay` 에 독립적으로 존재한다.
