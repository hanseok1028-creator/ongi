# 온기(Ongi) — AI 캐릭터 대화 · 자유 역할극 플랫폼

> 1단계(아키텍처) + 2단계(모바일 우선 다크모드 UI) + **3단계(회원가입·로그인 · 사용자별 데이터 격리)** + **4단계(캐릭터 스튜디오 고도화)** + **5단계(AI 대화 시스템 고도화)** + **6단계(장기 기억 시스템 고도화)** + **7단계(독립 캐릭터 관계 · 비밀 접근 제어 심화)** + **8단계(혼합형 시간 · 미접속 자율 사건 · 단체 대화)** + **9단계(음성·표정 연동 · 스토리 분기·멀티 엔딩)** + **10단계(외부 AI 연결 대시보드 · 토큰/비용 관리)** + **11단계(안전·모더레이션 · 공유/신고/차단)** + **12단계(PWA · 모바일 최종 마감 · 배포 패키지)** + **13단계(폰 단독 앱 — 서버 없는 APK+PWA 빌드)** — **1~13단계 전체 구현 완료**
> 모노레포: `shared/` (공용 타입) · `server/` (Express 5 + TypeScript + SQLite) · `web/` (React 19 + Vite + PWA)
> 배포 가이드: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** (로컬·Docker·Render·Fly.io·Railway·환경변수·DB 백업)

![온기 홈 다크모드](screenshots/18-ongi-home.png)

## 빠른 시작

```bash
npm install            # Node 22.5+ (node:sqlite 사용 · 스크립트에 --experimental-sqlite 포함)

# 개발 모드: API 서버 8787 + Vite 5173 (프록시)
npm run dev            # → http://127.0.0.1:5173

# 프로덕션: 빌드 후 단일 서버(8787)가 web/dist 정적 서빙
npm run build
npm start              # → http://127.0.0.1:8787

# Docker (멀티스테이지 · /data 볼륨에 SQLite·업로드 영구 저장)
docker build -t ongi-ai-roleplay .
docker run -d -p 8787:8787 -v ongi-data:/data --env-file .env ongi-ai-roleplay

# 폰 단독 앱(서버 없이 정적 파일만으로 100% 동작 · sql.js WASM + IndexedDB)
npm run build:standalone   # web/dist 에 단독 빌드 산출 (base './' → GitHub Pages 하위 경로·Capacitor 대응)
npx cap sync android       # web/dist → android/app/src/main/assets/public 동기화
#   → Android Studio/Gradle 로 APK 빌드, 또는 GitHub Actions(ci-templates/build-apk.yml)로 ongi-debug-apk 아티팩트 생성
python3 scripts/verify_standalone.py   # 단독 빌드 검증 (정적 서버만 띄워 대화·기억·스토리·단체·계정·뒤로가기·하위경로/오프라인)

# 그 밖에
npm run typecheck      # shared · server · web 타입체크
npm run db:reset       # SQLite 삭제 → 다음 시작 시 시드 재생성
python3 scripts/verify.py            # 1~2단계 회귀 브라우저 검증 + 스크린샷
python3 scripts/verify_stage34.py    # 3~4단계 브라우저 검증 (인증·스튜디오·공유·로그아웃/재로그인)
python3 scripts/verify_stage56.py    # 5~6단계 브라우저 검증 (모드·감정 뱃지·재응답·요약·타임라인·충돌 해결)
python3 scripts/verify_stage78.py    # 7~8단계 브라우저 검증 (관계 그래프·비밀 게이트·자율 사건 배너·단체 대화)
python3 scripts/verify_stage912.py   # 9~12단계 브라우저 검증 (스토리 분기·엔딩 → 엔진/토큰 대시보드 → 안전·신고·차단 → PWA)
python3 scripts/verify_ongi.py       # 온기(Ongi) 리브랜딩 브라우저 검증 (홈·모달·manifest/아이콘·SW·localStorage 마이그레이션)
# 백엔드 API 격리 테스트 (테스트용 서버를 따로 띄워 실행)
#   PORT=8791 DB_PATH=/tmp/ongi.db node --experimental-sqlite server/dist/index.js &
#   node --experimental-sqlite scripts/test_stage34.mjs http://127.0.0.1:8791 /tmp/ongi.db
#   node --experimental-sqlite scripts/test_stage56.mjs http://127.0.0.1:8791 /tmp/ongi.db
#   node --experimental-sqlite scripts/test_stage78.mjs http://127.0.0.1:8791 /tmp/ongi.db
#   node --experimental-sqlite scripts/test_stage912.mjs http://127.0.0.1:8791 /tmp/ongi.db
```

첫 실행 시 SQLite(`server/data/roleplay.db`)에 자동 시드된다: 세계관 10종, 샘플 캐릭터 6명(학원물 2 · 판타지 2 · 로맨스 1 · SF 1), 7종 기억 42개, 18종 감정, 캐릭터 간 관계, 일정, 스토리 아크, 대화 2개(미접속 선제 연락 배지 포함).

## 이번 범위에서 실제로 되는 것

- **9단계 · 스토리 모드 분기 & 멀티 엔딩**: 기존 `stories`의 챕터·선택 분기를 대화와 실제로 연결했습니다. 스토리 모드 채팅 상단에 **현재 챕터 · 진행률 바 · 목표 힌트 · 엔딩 수집(0/4)** 이 표시되고, 분기 선택지(다정 `warm` / 솔직 `honest` / 마지막 장 `bold` / 거리 두기 `distant`)를 클릭하면 `story_progress(world는 user_id별 분리)` 진행도가 갱신되며 **실제 감정(`emotion_states`) · 관계(`character_relations` + `relation_events`, source=story) · 기억(`memories` event)** 에 반영됩니다. 마지막 장에서 **트루/해피/우정/배드 4종 엔딩**을 판정해 `story_endings`에 기록하고 **엔딩 기록 카드**(달성 경로·컬렉션)를 띄웁니다. `다시 도전`은 진행도만 초기화하고 달성 엔딩은 유지해 멀티 엔딩을 수집할 수 있습니다. API: `GET /api/characters/:id/story`, `POST /api/conversations/:id/story/choose|restart`, `GET /api/story/endings`.
- **9단계 · 감정별 표정·음성 메타 고도화**: `StageState`에 지배 감정 메타(`dominantEmotion*`, `emotionLabel`)를 추가해 채팅 헤더 아바타 테두리(**emotion ring**)·지배 감정 배지·표정 라벨이 감정에 따라 동적으로 바뀌고, 메시지마다 아바타 테두리·감정 배지가 붙습니다. `voice_settings.emotionProfiles`에 감정별 속도/피치 배율(기본 18종 프로필)을 저장하고 `resolveEmotionVoice()`가 이를 **기기 Web Speech 재생 파라미터(rate/pitch)** 로 실제 반영하며, 음성 칩에 감정 라벨·속도·피치를 표시합니다.
- **10단계 · AI 엔진 & 토큰 대시보드**: `더보기`에 현재 엔진(로컬 메모리 엔진/OpenAI/Anthropic/Gemini)·공급자 4종 상태·**.env 키 설정 여부(boolean만 — 실제 키 값은 응답·화면에 절대 미노출)** · 로컬↔외부 LLM **전환 시뮬레이션/안내**(키 없으면 안전하게 로컬 유지) 패널을 추가했습니다. 일반 응답·재생성·요약·선제 연락·초안·단체 대화 턴마다 `usage_logs`에 토큰·추정 비용·지연을 기록하고 일/누적 합계·엔진별/종류별·14일 막대·최근 로그를 표시합니다. API: `GET /api/system/engine-status`, `GET /api/system/usage`(본인 `user_id` 범위만), `POST /api/system/engine-simulation`.
- **11단계 · 안전 · 모더레이션 · 신고/차단**: 규칙 기반 콘텐츠 안전 필터(자해·자살 / 폭력·위협 / 불법·마약 / 위험물, 민감도 low·medium·high, ON/OFF 토글과 변경 이력)가 위험 입력을 감지하면 1:1·단체 대화 모두에서 역할극을 멈추고 **안전 안내 카드**(도움 연락처 109·1577-0199·1388·112·119)를 반환합니다(감정·기억·AI 호출 진행 없음, `safety_logs` 기록). 캐릭터 상세에서 **신고**(`POST /api/characters/:id/report`, 사유 6종)와 **차단**(`POST/DELETE /api/characters/:id/block`)을 지원하며 차단한 캐릭터는 내 홈 탐색·세계관 목록에서 **즉시 숨김**(상세 404 `CHARACTER_BLOCKED`)되고 더보기에서 해제할 수 있습니다. `더보기`의 **안전 점검 요약**(`GET /api/safety/summary` — 내 계정 기준 신고·차단·필터 로그·카테고리 집계·설정 이력)에서 확인합니다.
- **12단계 · PWA · 배포 패키지**: `web/public/manifest.webmanifest`(standalone·테마 `#07070c`·192/512 PNG 아이콘), `web/public/sw.js`(오프라인 앱 셸 캐시, `/api`·`/uploads`는 미캐시), `web/public/icons/icon-192.png`·`icon-512.png`·`apple-touch-icon.png`, `index.html` 메타태그, 프로덕션 빌드에서 서비스 워커 등록(`web/src/pwa.ts`), `더보기`의 **홈 화면 앱 설치 안내 카드**(SW/manifest/아이콘 상태·설치 프롬프트·Android/iOS 안내). 배포: **멀티스테이지 `Dockerfile`**(build → runtime, `/data` 볼륨, non-root, healthcheck), `.dockerignore`, `.env.example`, **`docs/DEPLOYMENT.md`**(로컬·Docker·Render·Fly.io·Railway·환경변수·DB 백업/복원).
- **8단계 · 혼합형 시간 · 미접속 자율 사건 · 단체 대화** (요약): 사용자별 격리 세계 시계(`realtime/fast/paused/+시간`), 시간대 일정/장소/기분, 미접속 12세계시간 후 자율 사건 엔진(사건·기억·관계·선제 연락), `부재 중 일어난 일 N건` 배너, 같은 세계관 2~3명 단체 대화(Secret Gate 유지).
- **7단계 · 독립 캐릭터 관계 심화**: 대화 속 다른 캐릭터 칭찬·험담·갈등·약속 언급과 공동 사건에 따라 `character_relations`의 친밀도·신뢰·갈등이 동적으로 갱신되고, 시드 기본 행(`user_id NULL`)은 보호한 채 **사용자별 오버라이드 행**으로 분리 저장됩니다(`relation_events` 로그 포함). `더보기`의 **관계 그래프 & 비밀 금고**에서 같은 세계관 캐릭터 간 관계선·수치·배지(절친/라이벌/어색/연인 후보/신뢰하는 동료/긴장/지인)·최근 공동 사건 로그·관계 직접 편집/시드 복원을 제공합니다.
- **7단계 · 비밀 접근 제어(Secret Gate) 심화**: `memories.shared_with` 허용 목록과 `secret_reveals` 공개 로그를 도입했습니다. 다른 캐릭터 시점의 API 응답(`/characters/:id/secrets?viewerCharacterId=`)과 단체 대화 프롬프트·응답 양쪽에서 비밀 원문을 엄격 차단(마스킹)하며, 1:1 대화에서 **직접 질문 + 신뢰도 45 이상** 또는 **키워드 일치 + 신뢰도 50 이상** 조건을 충족하면 `"비밀이 드러났어요!"` 알림 칩과 공개 로그를 남깁니다.
- **8단계 · 혼합형 시간 시스템 강화**: 세계 시계(`realtime`/`fast`/`paused`/`+시간`)가 **`(user_id, world_id)` 사용자별로 격리**되어 동작합니다(기존 DB는 비파괴 이관). 시간이 흐르면 현재 시간대 일정·장소·시간대 기분(`stage`)이 자동으로 바뀌고 선제 연락이 생성됩니다.
- **8단계 · 미접속 자율 사건 엔진**: 마지막 접속 후 세계 시간 12시간 이상 경과하거나 `+1시간/+6시간/+하루 시뮬레이션` 버튼을 누르면 같은 세계관 캐릭터들의 일상 사건(우연한 만남·다툼·약속·고민·소문)을 생성해 `world_events(autonomous_event)` + `memories(사건 기억)` + 관계 변화(`relation_events`) + 선제 연락 메시지로 남깁니다. 홈/대화 목록에 **"부재 중 일어난 일 N건"** 요약 배너가 표시됩니다.
- **8단계 · 단체 대화(Group Chat)**: 같은 세계관 2~3명 캐릭터를 골라 한 방에서 대화합니다. 각 캐릭터는 **자신의 기억·감정·다른 멤버와의 관계만** 참조해 순서대로 반응하며, 비밀은 `shared_with` 허용 전까지 타 멤버에게 전혀 새지 않습니다(API 안전망 포함).
- **5단계 · AI 대화 시스템 고도화**: 대화 모드 전환(`자유 대화 / 스토리 모드 / 자유 역할극` — 모드별 시스템 프롬프트·로컬 응답 풀·모드별 선택지·외부 LLM 지시문), 리치 렌더링(`*행동 묘사*` · `"대사"` · `(속마음)`)과 입력 칩 버튼, 응답 다시 생성(재응답) · 이전 턴 되돌리기 · 사용자 메시지 편집 후 재전송 · 새 세션 분기, 대화 새 세션 시작/제목 변경/삭제/고정/보관함, 응답 길이(짧게·보통·길게)와 말투 유지(캐릭터에 맞춤·존댓말·반말) 토글, 턴마다 실제 감정 변화 뱃지(`호감 +15 · 기쁨 +11 · 설렘 +8`)와 현재 표정·장소·기분 슬롯, SSE 청크 스트리밍 엔드포인트(`POST /api/conversations/:id/messages/stream`) + 타이핑 효과 토글.
- **6단계 · 장기 기억 시스템 고도화**: 12메시지마다 자동 또는 `지금 요약하기` 버튼으로 핵심 사건·약속·관계 변화·핵심 사실을 압축해 장기/사건/관계/인물 기억으로 저장(로컬 규칙 요약기 + 외부 LLM 요약 확장 지점), 하이브리드 기억 검색(기존 키워드 + BM25 + 로컬 해시/n-gram 임베딩 코사인 유사도, `retrieval_mode`·`score_breakdown` 반환·모드 전환 UI), 기억 충돌 검토 탭(기존 유지 / 새 기억으로 교체 / 둘 다 유지·병합 실제 DB 처리), 날짜별 기억 타임라인 탭(단기·장기·인물·사건·관계·세계관·비밀 + 대화 요약, 원본 대화 메시지로 점프), 단기→장기 자동 승격 규칙 개선(중요도·접근 횟수·잠금 보호), 내 기억만 JSON 내보내기.
- **3단계 · 회원가입/로그인 + 사용자별 데이터 격리**: 헤더 계정 버튼 · 로그인/회원가입 모달(게스트로 바로 시작 유지) · `더보기` 내 계정 카드(닉네임/비밀번호 변경, 로그아웃, 계정 전환) · localStorage 토큰 자동 유지 및 새로고침 세션 복원 · 만료/무효 토큰 401 `SESSION_EXPIRED` 처리. 대화·메시지·기억·18종 감정·즐겨찾기(`favorites` 테이블)·비공개 캐릭터·커스텀 세계관·이벤트·백업/복원이 모두 `user_id`/`owner_id` 로 격리되며, 공용 시드 캐릭터·기본 세계관은 모든 사용자가 탐색·대화할 수 있습니다. 게스트의 공개 캐릭터 등록/백업 복원은 로그인 모달로 안내합니다.
- **4단계 · 캐릭터 스튜디오**: 14필드 + 한 줄 설명 AI 초안 · 이미지 업로드(브라우저에서 최대 1024px WebP/JPEG 변환 → 서버 `uploads/` 저장, 매직바이트·2.5MB 제한) / URL / 프리셋 · 표정·복장·헤어·배경·자세·계절별 의상 슬롯과 일관성 프롬프트 · 음성 프리셋/기기 Web Speech 음성 선택/속도 0.7x~1.4x 슬라이더/감정별 음성 변화 on·off/미리듣기 · 공개·비공개 설정과 공유 링크·8자 코드 복사 · 내 캐릭터 목록(수정·복제·삭제·공유) · 필수값/길이 검증
- **홈(탐색)**: 검색 · 세계관 필터 칩(10종) · 추천 히어로(실제 AI 생성 포트레이트 6장 WebP) · 정렬(추천/인기/최신) · 즐겨찾기(사용자별) · 세계관 독립 배지
- **캐릭터 상세**: 14필드 프로필 · **18종 감정** 바 그리드 · 캐릭터 간 **독립 관계**(친밀도/신뢰/갈등) · 7종 기억 요약 · 스토리 아크 · 일정 · 목소리 미리듣기(기기 웹 음성 합성)
- **대화**: 최근 대화 이어하기 · 미접속 중 선제 연락/사건 배지 · 자유 입력 + `*행동 묘사*` + 선택지 3개 · 메시지 → SQLite 저장 → **기억 자동 추출** → **7종 기억 검색** → **감정 누적** → 응답 · "기억 N개 사용" / "새 기억 N개 저장됨" 칩 → 기억 드로어(점수·가중치 근거)
- **기억 관리**: 7종 필터 · 검색(파이프라인 단계 설명) · 중요 고정(`pinned`) · 잠금(`locked`, 자동 수정/삭제 보호) · 추가/수정/삭제 · 충돌(`conflict_flag`) 표시
- **제작**: 14필드 직접 제작 폼 · 한 줄 설명으로 **캐릭터 자동 초안**(AI 초안) · 외형/음성 메타 슬롯 · 내 캐릭터 수정/복제/삭제/공유
- **세계관/더보기**: 내 계정 카드 · 세계관별 독립 공간 전환 · **혼합형 세계 시계**(실시간 ×1 / 가속 ×60 / 정지, +1시간/+6시간/+하루) · 오프라인 사건 로그 · 일정 · 스토리 아크 · **내 계정 범위 JSON 백업/복원** · 엔진 상태
- **백엔드**: REST API 87개 핸들러, SQLite 33테이블(`user_id` 격리: memories/emotion_states/world_events/story_progress/story_endings/usage_logs/safety_*/reports/blocked_characters/engine_preferences 등), scrypt+30일 만료 세션 토큰 인증, 이미지 업로드 검증 저장, 공유 코드 조회, 캐릭터 복제, 세계관·사용자 이중 격리. 기존 DB는 시작 시 비파괴 자동 마이그레이션(스키마 v5)

## 최종 1~12단계 완성 체크리스트

| 단계 | 내용 | 상태 | 실제 동작 vs 외부 의존 |
|---|---|---|---|
| 1 | 아키텍처 · 모노레포 · SQLite 스키마 | ✅ | 구현·검증 완료 |
| 2 | 모바일 우선 다크모드 UI | ✅ | 구현·검증 완료(390×844 · PC 1280×800) |
| 3 | 회원가입/로그인 · 사용자별 데이터 격리 | ✅ | scrypt + 30일 세션 · 전 데이터 `user_id` 격리 |
| 4 | 캐릭터 스튜디오(14필드·이미지·표정·복장·음성·공유) | ✅ | 업로드/공유/복제 로컬 동작 · 외부 이미지 생성 API는 미연결 |
| 5 | AI 대화 시스템(모드·리치 렌더·재응답·편집·분기·SSE) | ✅ | 로컬 엔진 end-to-end · 외부 LLM은 키 필요 |
| 6 | 장기 기억(하이브리드 검색·요약·충돌·타임라인·내보내기) | ✅ | BM25+로컬 임베딩 결정적 동작 |
| 7 | 독립 캐릭터 관계 · Secret Gate | ✅ | 관계 동적 갱신/오버라이드/비밀 차단·공개 로그 |
| 8 | 혼합형 시간 · 미접속 자율 사건 · 단체 대화 | ✅ | 사용자별 시계·자율 사건·단체방 + Secret Gate |
| 9 | 음성·표정 연동 · 스토리 분기/멀티 엔딩 | ✅ | 챕터·진행률·분기 선택→감정/관계/기억 반영 · 엔딩 4종/컬렉션/재도전 · Web Speech 파라미터 반영 |
| 10 | AI 엔진·토큰/비용 대시보드 | ✅ | 엔진 상태·키 boolean·전환 시뮬레이션·`usage_logs`/합계/격리 · 외부 LLM 실제 호출은 키 필요(미검증) |
| 11 | 안전·모더레이션·신고/차단 | ✅ | 규칙 기반 필터·민감도/토글·이력·신고·차단/해제·안전 요약 · 외부 모더레이션 API는 미연결 |
| 12 | PWA · 모바일 최종 마감 · 배포 패키지 | ✅ | manifest·SW·아이콘·설치 카드·Dockerfile·DEPLOYMENT.md · 실제 클라우드 배포/도커 빌드는 외부 환경 필요 |

> **솔직한 구분**: 위 1~12단계는 이 환경에서 **로컬 메모리 엔진 + 로컬 SQLite + 실제 브라우저 Playwright + API 테스트**로 end-to-end 검증했습니다. 다만 **외부 LLM 실제 호출(OpenAI/Anthropic/Gemini)**, **외부 이미지/TTS API**, **실제 Render/Fly.io/Railway 배포·Docker 데몬 빌드**는 키/클라우드 계정이 없어 실행하지 못했고, 어댑터·Dockerfile·문서·로컬 런타임 스테이지 검증까지만 마쳤습니다.

## AI 엔진 — 솔직한 현재 상태

| 모드 | 조건 | 동작 |
|---|---|---|
| **로컬 메모리 엔진 (기본)** | 외부 키 없음 | 규칙 기반·결정적 시뮬레이션. 대화(모드·길이·말투별)·기억 자동 추출·하이브리드 검색(BM25+로컬 임베딩)·감정 누적·선택지·캐릭터 초안·선제 연락·대화 요약·스토리 분기/엔딩·안전 필터·SSE 청크 타이핑이 **즉시 end-to-end** 동작. UI에 항상 "로컬 메모리 엔진"으로 표시되며 토큰/비용은 0원으로 기록. |
| **외부 LLM (선택)** | `.env` 의 `AI_API_KEY`(또는 공급자 전용 키) + `AI_PROVIDER` | OpenAI / Anthropic / Gemini 어댑터가 동일한 `LLMProvider` 인터페이스로 응답 생성·대화 요약. 응답의 실제 토큰 usage를 `usage_logs`에 우선 반영. 모드/길이/말투 지시문과 `thought`(속마음) 필드가 시스템 프롬프트·JSON 스키마에 반영. 실패 시 로컬 엔진으로 자동 폴백. **키가 없으면 대시보드에서 전환 시뮬레이션만 제공하고 로컬을 유지.** |

```dotenv
# .env (서버 전용 · 절대 커밋/프론트 노출 금지 — .env.example 참고)
AI_PROVIDER=openai        # openai | anthropic | gemini
AI_API_KEY=sk-...
AI_MODEL=gpt-4.1-mini
```

- API 키는 서버(`server/src/config.ts`)만 읽으며 `/api/meta`는 엔진 이름·모델명·안내문만 노출한다.
- 외부 LLM 경로는 키가 없는 환경이라 실제 호출 검증은 하지 못했다(구현·타입체크·폴백 경로만 검증). SSE 스트리밍은 청크 엔드포인트와 로컬 타이핑 효과까지 검증했고, 외부 LLM 토큰 단위 스트리밍 어댑터(`generateReplyStream`)는 확장 지점으로 남아 있다.
- 임베딩은 외부 임베딩 API 없이 **로컬 해시/n-gram 코사인 유사도**로 동작한다. 어순·띄어쓰기·부분 일치 회상은 개선되지만, 진짜 동의어 의미 검색은 외부 임베딩 API(`server/src/ai/retrieval.ts` 의 `embedText()` 교체)가 필요하다.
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
| ![계정](screenshots/08-account-profile.png) 로그인된 내 계정 · 데이터 분리 상태 | ![모드·감정](screenshots/09-chat-modes-emotion.png) 대화 모드 · 감정 델타 뱃지 · 역할극 리치 버블 (5단계) |
| ![타임라인](screenshots/10-memory-timeline.png) 기억 타임라인 뷰 (6단계) | ![충돌](screenshots/11-memory-conflicts.png) 기억 충돌 검토·해결 (6단계) |
| ![관계·비밀](screenshots/12-relations-secrets.png) 관계 그래프·비밀 접근 제어 (7단계) | ![자율 사건](screenshots/13-offline-events.png) 부재 중 일어난 일 배너 (8단계) |
| ![단체 대화](screenshots/14-group-chat.png) 같은 세계관 단체 대화 (8단계) | ![스토리·엔딩](screenshots/15-story-branch-ending.png) 스토리 챕터/분기/엔딩 카드 (9단계) |
| ![엔진·토큰](screenshots/16-engine-usage-dashboard.png) AI 엔진·토큰 대시보드 (10단계) | ![안전·PWA](screenshots/17-safety-pwa-more.png) 안전/신고/차단 + PWA 설치 카드 (11~12단계) |
| ![온기 홈](screenshots/18-ongi-home.png) 온기 리브랜딩 홈 | ![온기 로그인](screenshots/19-ongi-auth.png) 온기 계정 만들기 모달 |
| ![단독 홈](screenshots/20-ongi-standalone-home.png) 폰 단독 앱 홈 (서버 없음 · 온기 단독 엔진) | ![단독 대화](screenshots/21-ongi-standalone-chat.png) 폰 단독 앱 대화 · 기억 유지 (IndexedDB) |

추가: `03b-memory-extracted-drawer.png`, `03c-memory-used-drawer.png`, `02b-character-emotions.png`.

검증 결과: Playwright 실제 브라우저 검증(1~2단계 + 3~4단계 + 5~6단계 + 7~8단계 + **9~12단계**) 전 단계 통과 · **콘솔 에러 0 · 페이지 에러 0** · 백엔드 API 스모크 34개 항목 + **3~4단계 API 격리 테스트 99개 항목** + **5~6단계 API 테스트 73개 항목** + **7~8단계 API 테스트 68개 항목** + **9~12단계 API 테스트 73개 항목 통과** · `shared`/`server`/`web` 타입체크·빌드 오류 0 · 기존 v3 DB→v4, **v4 DB→v5 비파괴 마이그레이션 확인**.

## 13단계 — 폰 단독 앱 (APK + PWA, 서버 없음)

- **단독 실행 구조**: `VITE_STANDALONE=1` 빌드에서 `web/src/api.ts` 의 fetch 가 네트워크 `/api` 대신 브라우저 내장 로컬 백엔드(`web/src/standalone/bridge.ts`)로 향한다.
  - `sql.js`(SQLite WASM)로 서버의 실제 백엔드 코드(`server/dist/routes/api.js` · `services/*` · `seed.js` · `db.js`)를 브라우저 안에서 그대로 실행한다
    (`node:sqlite`→`sql.js`, `express`→미니 라우터, `node:crypto`/`fs`/`path`/`dotenv`→경량 셰임으로 alias, `vite.config.ts` 의 `standaloneServerPlugin`).
  - DB 전체 바이트를 요청마다 IndexedDB(`ongi-standalone/kv/sqlite`)에 영구 저장 → 새로고침·앱 재시작 후에도 대화·기억·감정·관계·스토리·엔딩·계정·신고·차단이 유지된다.
  - 기존 서버 모드(`npm run build && npm start`, Express + `node:sqlite`)는 그대로 유지된다 (`IS_STANDALONE` 은 브라우저에서만 true).
- **단독 모드 UI**: 홈/사이드바/대화 헤더/더보기 대시보드에 `온기 단독 엔진 · 기기 내 저장` 표시, 업로드 이미지는 DataURL 로 로컬 저장(2.5MB·매직바이트 검증 동일).
- **뒤로가기**: Android Capacitor `@capacitor/app` 의 `backButton` 이벤트 + 웹 `popstate` 센티널 → 모달/하위 화면 → 이전 단계 → 홈에서 두 번 누르면 종료 토스트 후 종료.
- **정적 경로**: 단독 빌드는 `base: './'` → GitHub Pages 하위 경로(`/ongi/`, `/ai-roleplay/`)와 Capacitor WebView(`https://localhost/`) 모두에서 JS/CSS/이미지/manifest/서비스 워커가 동작하고, 오프라인 재열기도 검증했다.
- **Capacitor 8 Android 프로젝트**: `capacitor.config.json`(appId `com.hanseok.ongi` · appName `온기` · webDir `web/dist`), `android/` (아이콘·다크 스플래시·상태바 `#07070c` — `scripts/gen_android_icons.py` 로 재생성 가능).
- **GitHub Actions 템플릿**: `ci-templates/build-apk.yml`(디버그 APK → `ongi-debug-apk` 아티팩트) · `ci-templates/deploy-pages.yml`(단독 PWA Pages 배포) — 토큰 권한 제약으로 저장소 `.github/workflows/` 대신 GitHub 웹에서 붙여넣어 추가하는 방법은 `ci-templates/README.md`.
- 로컬에는 Java/Android SDK 가 없어 APK 컴파일 자체는 GitHub Actions 러너에서 수행된다. 로컬 검증은 `node scripts/verify_standalone.py`(정적 서버만으로 21단계 통과 · 콘솔/페이지 에러 0 · `/api` 요청 0건)으로 마쳤다.

## 디렉터리

```
shared/   공용 타입 (7종 기억 · 18종 감정 · 14필드 캐릭터 · 세계관 · 관계 · 스토리/엔딩 · 음성 프로필 · 사용량/엔진 · 안전/신고/차단 · API)
server/   Express 5 + TypeScript + node:sqlite (routes · services/story·usage·safety·chat·relations·secrets·autonomous·groups · ai · seed · db · uploads/)
web/      React 19 + TypeScript + Vite + PWA (views · components · pwa.ts · auth.tsx · styles.css · public/characters · public/icons · public/manifest.webmanifest · public/sw.js · standalone/ 단독 브리지·셰임·IndexedDB)
android/  Capacitor 8 Android 프로젝트 (com.hanseok.ongi · 온기 아이콘/다크 스플래시 · @capacitor/app 뒤로가기)
ci-templates/  build-apk.yml · deploy-pages.yml · README.md (GitHub 웹에서 .github/workflows 로 추가)
docs/     ARCHITECTURE.md · DEPLOYMENT.md
scripts/  dev.mjs · reset-db.mjs · verify.py · verify_stage34.py · verify_stage56.py · verify_stage78.py · verify_stage912.py · verify_ongi.py · verify_standalone.py · gen_android_icons.py · test_stage34.mjs · test_stage56.mjs · test_stage78.mjs · test_stage912.mjs
screenshots/  (01~21)
Dockerfile · .dockerignore · .env.example
```

> 기존 `REAL LIFE` 프로젝트는 손대지 않았다. 이 프로젝트는 `/workspace/ai-roleplay` 에 독립적으로 존재한다.
