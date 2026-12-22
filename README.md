# ZETA — AI 캐릭터 대화 · 자유 역할극 플랫폼

> 1단계(전체 아키텍처 설계) + 2단계(모바일 우선 다크모드 메인 UI) + 실제 작동하는 핵심 백엔드·SQLite 골격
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
python3 scripts/verify.py   # 실제 브라우저(Playwright) 검증 + 스크린샷
```

첫 실행 시 SQLite(`server/data/roleplay.db`)에 자동 시드된다: 세계관 10종, 샘플 캐릭터 6명(학원물 2 · 판타지 2 · 로맨스 1 · SF 1), 7종 기억 42개, 18종 감정, 캐릭터 간 관계, 일정, 스토리 아크, 대화 2개(미접속 선제 연락 배지 포함).

## 이번 범위에서 실제로 되는 것

- **홈(탐색)**: 검색 · 세계관 필터 칩(10종) · 추천 히어로(실제 AI 생성 포트레이트 6장 WebP) · 정렬(추천/인기/최신) · 즐겨찾기 · 세계관 독립 배지
- **캐릭터 상세**: 14필드 프로필 · **18종 감정** 바 그리드 · 캐릭터 간 **독립 관계**(친밀도/신뢰/갈등) · 7종 기억 요약 · 스토리 아크 · 일정 · 목소리 미리듣기(기기 웹 음성 합성)
- **대화**: 최근 대화 이어하기 · 미접속 중 선제 연락/사건 배지 · 자유 입력 + `*행동 묘사*` + 선택지 3개 · 메시지 → SQLite 저장 → **기억 자동 추출** → **7종 기억 검색** → **감정 누적** → 응답 · "기억 N개 사용" / "새 기억 N개 저장됨" 칩 → 기억 드로어(점수·가중치 근거)
- **기억 관리**: 7종 필터 · 검색(파이프라인 단계 설명) · 중요 고정(`pinned`) · 잠금(`locked`, 자동 수정/삭제 보호) · 추가/수정/삭제 · 충돌(`conflict_flag`) 표시
- **제작**: 14필드 직접 제작 폼 · 한 줄 설명으로 **캐릭터 자동 초안**(AI 초안) · 내 캐릭터 수정/삭제
- **세계관/더보기**: 세계관별 독립 공간 전환 · **혼합형 세계 시계**(실시간 ×1 / 가속 ×60 / 정지, +1시간/+6시간/+하루) · 오프라인 사건 로그 · 일정 · 스토리 아크 · **JSON 백업/복원** · 엔진 상태
- **백엔드**: REST API 30여 개, SQLite 13테이블, scrypt+세션 토큰 인증(3단계 대비), scrypt 회원가입/로그인, 세계관 `world_id` 격리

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
- 이미지: 샘플 6장은 생성해 넣었고, 사용자 제작 캐릭터는 이미지 URL/그라디언트 아바타. 외부 이미지 생성 API는 어댑터 확장 지점으로 설계.
- 음성: 외부 TTS 대신 **기기(브라우저) 웹 음성 합성**으로 실제 재생 가능. `messages.voice_meta` 메타 저장.

자세한 아키텍처·DB 스키마·기억 검색 공식·감정 시스템·비용/한계·3~12단계 로드맵은 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** 참고.

## 검증 스크린샷

| | |
|---|---|
| ![홈](screenshots/01-home-dark.png) 홈 (390×844 다크) | ![상세](screenshots/02-character-detail.png) 캐릭터 상세 · 18종 감정/관계 |
| ![대화](screenshots/03-chat-memory.png) 대화 · 기억 추출/검색 | ![기억](screenshots/04-memory-manager.png) 기억 관리 (7종) |
| ![PC](screenshots/05-pc-home.png) PC 1280×800 반응형 | ![검색](screenshots/04b-memory-search.png) 기억 검색 파이프라인 |

추가: `03b-memory-extracted-drawer.png`, `03c-memory-used-drawer.png`, `02b-character-emotions.png`.

검증 결과: Playwright 실제 브라우저 검증 전 단계 통과 · **콘솔 에러 0 · 페이지 에러 0** · 백엔드 API 스모크 34개 항목 통과 · `shared`/`server`/`web` 타입체크·빌드 오류 0.

## 디렉터리

```
shared/   공용 타입 (7종 기억 · 18종 감정 · 14필드 캐릭터 · 세계관 · 관계 · 스토리 · API)
server/   Express 5 + TypeScript + node:sqlite (routes · services · ai · seed · db)
web/      React 19 + TypeScript + Vite (views · components · styles.css · public/characters)
docs/     ARCHITECTURE.md
scripts/  dev.mjs · reset-db.mjs · verify.py
screenshots/
```

> 기존 `REAL LIFE` 프로젝트는 손대지 않았다. 이 프로젝트는 `/workspace/ai-roleplay` 에 독립적으로 존재한다.
