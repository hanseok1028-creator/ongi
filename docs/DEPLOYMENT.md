# 온기(Ongi) 배포 가이드 (로컬 · Docker · Render · Fly.io · Railway)

> 대상: `ai-roleplay` (Express 5 API + SQLite `node:sqlite` + React/Vite 정적 프론트 + PWA)
> 단일 서버(`server/dist/index.js`)가 `/api` API와 `web/dist` 정적 파일(앱 셸·manifest·서비스 워커·아이콘)을 함께 서빙합니다.

---

## 1. 요구 사항

| 항목 | 내용 |
|---|---|
| Node.js | **22.5+** (`node:sqlite` 사용 · Node 22.12는 `--experimental-sqlite` 플래그 필요, 스크립트에 포함됨) |
| DB | SQLite 파일 1개 (`DB_PATH`, 기본 `server/data/roleplay.db`) · WAL 모드 |
| 저장 볼륨 | SQLite DB(`DB_PATH`) + 업로드 이미지(`UPLOADS_DIR`)를 반드시 영구 볼륨에 두세요 |
| 포트 | `PORT` (기본 `8787`) |
| PWA | 서비스 워커·설치 프롬프트는 **HTTPS**(또는 localhost)에서만 동작합니다 |

---

## 2. 로컬 실행

```bash
# 1) 의존성 설치 (Node 22.5+)
npm install

# 2-1) 개발 모드 — API 8787 + Vite 5173 (프록시)
npm run dev
#   → http://127.0.0.1:5173  (개발 모드에서는 서비스 워커 등록 생략)

# 2-2) 프로덕션 모드 — 빌드 후 단일 서버(8787)가 web/dist 정적 서빙
npm run build
npm start
#   → http://127.0.0.1:8787
```

- 첫 기동 시 시드가 자동 생성됩니다(세계관 10 · 샘플 캐릭터 6 · 기억/관계/스토리/대화 등).
- 타입체크/검증:
  ```bash
  npm run typecheck
  node --experimental-sqlite scripts/test_stage34.mjs http://127.0.0.1:8787 server/data/roleplay.db
  # (테스트는 되도록 별도 DB_PATH·PORT 로 띄운 서버에서 실행하세요)
  python3 scripts/verify_stage912.py http://127.0.0.1:8787
  ```
- DB 초기화: `npm run db:reset` (SQLite 파일 삭제 → 다음 기동 시 재시드)

---

## 3. 환경변수

`.env.example` 을 복사해 `.env` 로 만든 뒤 서버 프로세스에만 주입하세요. **`.env` 는 절대 커밋하지 않습니다.** (`.gitignore` 처리됨)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `8787` | HTTP 서버 포트 |
| `DB_PATH` | `server/data/roleplay.db` | SQLite 파일 경로 (클라우드에서는 `/data/roleplay.db` 권장) |
| `UPLOADS_DIR` | `server/uploads` | 사용자 업로드 이미지 디렉터리 (`/data/uploads` 권장) |
| `SESSION_TTL_DAYS` | `30` | 로그인 세션 토큰 만료 일수 |
| `AI_PROVIDER` | `openai` | 외부 LLM 공급자 선택: `openai` \| `anthropic` \| `gemini` |
| `AI_API_KEY` | (없음) | 공통 외부 LLM 키. 없으면 **로컬 메모리 엔진**으로 동작 |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | (없음) | 공급자 전용 키(선택). `AI_API_KEY` 대신 사용 가능 |
| `AI_MODEL` | 공급자 기본값 | `openai: gpt-4.1-mini` · `anthropic: claude-sonnet-4-5` · `gemini: gemini-2.5-flash` |

### 키 보안 원칙
- 키는 서버(`server/src/config.ts`)만 읽습니다. `web/` 번들에는 어떤 키도 주입하지 않습니다.
- `GET /api/system/engine-status` 는 `.env` 키의 **설정 여부(boolean)** 와 공급자 상태만 반환하며 실제 키 값은 어떤 응답에도 포함하지 않습니다.
- 키를 바꾼 뒤에는 서버를 재시작하세요. (사용자별 "전환 시뮬레이션"은 키가 없으면 안전하게 로컬 엔진을 유지합니다.)

---

## 4. Docker

```bash
# 이미지 빌드
docker build -t ongi-ai-roleplay .

# 실행 (SQLite·업로드를 /data 볼륨에 영구 저장)
docker run -d --name ongi \
  -p 8787:8787 \
  -v ongi-data:/data \
  -e TZ=Asia/Seoul \
  --env-file .env \
  ongi-ai-roleplay

# 상태 확인
curl http://127.0.0.1:8787/api/health
docker logs -f ongi
```

- **멀티스테이지 구조**: `build`(전체 의존성 + `npm run build`) → `runtime`(프로덕션 의존성만 + `shared/dist` · `server/dist` · `web/dist`).
- 런타임 기본값: `DB_PATH=/data/roleplay.db`, `UPLOADS_DIR=/data/uploads`, `VOLUME /data`, `USER node`, `HEALTHCHECK /api/health`.
- `.dockerignore` 로 `node_modules` · `dist` · `server/data` · `.env` · 스크린샷을 제외하므로 이미지에 시크릿/로컬 DB가 들어가지 않습니다.
- 컨테이너는 단일 인스턴스로 운영하세요(SQLite 파일 잠금·WAL 특성상 다중 인스턴스 공유 DB는 권장하지 않음).

---

## 5. Render

Render Web Service(또는 Docker)로 배포할 수 있습니다.

1. 저장소를 연결하고 **Environment: Docker** 를 선택합니다(`Dockerfile` 자동 사용).
2. **Disk** 를 추가합니다: Mount Path `/data`, Size 1GB 이상.
3. Environment Variables:
   - `PORT` 는 Render 가 주입하는 값을 사용하도록 두거나 `8787` 로 두면 됩니다(서버는 `process.env.PORT` 를 읽음).
   - `DB_PATH=/data/roleplay.db`
   - `UPLOADS_DIR=/data/uploads`
   - `TZ=Asia/Seoul`
   - (선택) `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`
4. Health Check Path: `/api/health`
5. 배포 후 브라우저에서 `https://<서비스>.onrender.com` 접속 → 더보기에서 PWA 설치 카드·서비스 워커 등록 확인.

> Render 무료 플랜은 디스크/슬립 정책이 다르므로, SQLite 영구 보존이 필요하면 Disk가 포함된 인스턴스를 사용하세요.

---

## 6. Fly.io

`fly.toml` 예시:

```toml
app = "ongi-roleplay"
primary_region = "nrt"

[build]
  dockerfile = "Dockerfile"

[env]
  PORT = "8787"
  DB_PATH = "/data/roleplay.db"
  UPLOADS_DIR = "/data/uploads"
  TZ = "Asia/Seoul"

[http_service]
  internal_port = 8787
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 1

[[http_service.checks]]
  grace_period = "15s"
  interval = "30s"
  method = "GET"
  path = "/api/health"

[[mounts]]
  source = "ongi_data"
  destination = "/data"
```

```bash
fly launch --no-deploy          # fly.toml 생성/확인
fly volumes create ongi_data --size 1 --region nrt
fly secrets set AI_PROVIDER=openai AI_API_KEY=sk-...   # 선택 (없으면 로컬 엔진)
fly deploy
```

- **단일 머신**으로 운영하세요 (`min_machines_running = 1`, `fly scale count 1`). SQLite 파일을 여러 머신이 공유하지 않습니다.
- `force_https = true` 로 PWA(서비스 워커)가 HTTPS에서 동작하게 합니다.

---

## 7. Railway

1. GitHub 저장소를 Railway 프로젝트에 연결 → 서비스가 `Dockerfile` 을 감지합니다.
2. **Settings → Volumes**: 볼륨을 서비스에 연결하고 Mount Path 를 `/data` 로 지정합니다.
3. **Variables**:
   - `DB_PATH=/data/roleplay.db`
   - `UPLOADS_DIR=/data/uploads`
   - `TZ=Asia/Seoul`
   - (선택) `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`
   - `PORT` 는 Railway 가 주입하는 값을 그대로 사용하게 두세요.
4. **Settings → Networking → Generate Domain** 으로 HTTPS 도메인을 발급합니다.
5. Healthcheck Path `/api/health` (Railway가 자동 감지하거나 설정).

> Railway 볼륨은 한 번에 한 인스턴스에만 붙으므로 **Replicas = 1** 로 두세요.

---

## 8. DB 백업 / 복원

### 8.1 앱 내 백업 (권장 · JSON)
- `더보기 → 데이터 백업 / 복원 → JSON 백업 내려받기` (`GET /api/backup`, 현재 로그인 계정의 데이터만 포함)
- 복원: `백업 파일 선택… → 복원 실행` (`POST /api/backup/restore`, 로그인 계정 데이터만 교체, 트랜잭션)
- 포함 범위: 세계관·캐릭터·기억·감정·관계·대화·메시지·일정·스토리·즐겨찾기·요약·충돌·관계 로그·비밀 공개 로그·단체 대화·**스토리 진행/엔딩 · 사용량 로그 · 안전 설정/로그 · 신고 · 차단** 등 본인 계정 데이터.

### 8.2 SQLite 파일 백업 (서버 운영자용)
```bash
# WAL 안전 백업 (sqlite3 CLI 가 있을 때)
sqlite3 /data/roleplay.db ".backup '/data/backup-$(date +%F).db'"

# 또는 서버를 잠시 멈추고 파일 복사 (WAL/SHM 포함)
docker stop ongi
docker cp ongi:/data/roleplay.db ./roleplay-$(date +%F).db
docker start ongi
```
- 복원은 서버 중지 후 `roleplay.db` (+ `-wal`, `-shm` 제거) 교체 → 재기동.
- 정기 백업 예: Render/Fly/Railway 스케줄 작업 또는 호스트 cron 에서 위 명령 실행.

---

## 9. 배포 후 점검 체크리스트

- [ ] `GET /api/health` → `{ ok: true, db: "sqlite", engine: ... }`
- [ ] `GET /api/system/engine-status` → `activeEngine` · `apiKeyConfigured`(boolean) 확인, 실제 키 값이 응답에 없는지 확인
- [ ] `GET /manifest.webmanifest` 200 · `/sw.js` 200 · `/icons/icon-192.png` · `/icons/icon-512.png` 200
- [ ] HTTPS 접속 후 브라우저 개발자도구 → Application → Manifest / Service Workers 등록 확인
- [ ] 더보기 → AI 엔진 & 토큰 대시보드 · 안전 점검 · PWA 설치 카드 표시 확인
- [ ] 대화 1턴 전송 → 사용량 로그에 `reply` 기록 · 스토리 모드 분기 선택 시 진행률/엔딩 반영 확인
- [ ] 볼륨 재배포 후 DB 데이터(대화/기억/스토리 엔딩) 유지 확인

---

## 10. 참고 · 한계

- **단일 인스턴스 전제**: SQLite 파일 DB 라 수평 확장(다중 레플리카)에는 부적합합니다. 다중 인스턴스가 필요하면 Postgres 등 외부 DB로 이전이 필요합니다.
- **외부 LLM**: `.env` 키가 없으면 로컬 메모리 엔진이 동작합니다. 키를 넣은 외부 LLM 호출 품질/스트리밍은 실제 키로 별도 검증이 필요합니다(어댑터·자동 폴백은 구현됨).
- **PWA 오프라인 셸**: 정적 앱 셸만 캐시하며 `/api` 응답(대화·기억 데이터)은 캐시하지 않습니다.
- **안전 필터**: 기본 규칙 기반(키워드) 필터입니다. 운영 단계에서 외부 모더레이션 API를 붙이려면 `server/src/services/safety.ts` 의 `checkSafety()` 를 교체/확장하세요.


## 9. 폰 단독 앱 (서버 없음 — PWA · Android APK)

서버·DB·외부 AI 없이 **정적 파일만으로** 온기가 100% 동작하는 빌드다. 데이터는 사용자 기기의 브라우저 IndexedDB(SQLite WASM, `sql.js`)에만 저장된다.

```bash
npm run build:standalone   # web/dist 에 단독 빌드 (VITE_STANDALONE=1 · base './')
python3 -m http.server 8790 --directory web/dist   # 아무 정적 서버로나 서빙 가능 (/api 불필요)
python3 scripts/verify_standalone.py               # 정적 서버만으로 전 기능·하위경로(/ongi/)·오프라인 검증
```

### 9.1 PWA (GitHub Pages)
- `ci-templates/deploy-pages.yml` 을 저장소 GitHub 웹에서 `.github/workflows/deploy-pages.yml` 로 추가하면 `main` 푸시마다 `web/dist` 가 Pages 에 배포된다.
- 단독 빌드는 `base: './'` 라 `https://<user>.github.io/<repo>/` 하위 경로에서도 JS/CSS/캐릭터 이미지/manifest/서비스 워커가 모두 동작한다.
- 폰 브라우저에서 해당 주소를 연 뒤 "홈 화면에 추가" → 앱처럼 설치(오프라인 앱 셸 캐시).

### 9.2 Android APK (Capacitor 8)
- `capacitor.config.json`: `appId: com.hanseok.ongi` · `appName: 온기` · `webDir: web/dist`.
- `ci-templates/build-apk.yml` 을 `.github/workflows/build-apk.yml` 로 추가하면 Actions 가 `npm ci → npm run build:standalone → npx cap sync android → ./gradlew assembleDebug` 를 실행하고 `ongi-debug-apk` 아티팩트를 올린다.
  - 러너 기본 `sdkmanager` 로 `platform-tools` · `platforms;android-36` · `build-tools;36.0.0` 만 설치한다(`android/variables.gradle` 의 compileSdk/targetSdk 36 과 일치, `android-actions/setup-android@v3` 미사용).
- 로컬에서 APK 를 만들려면 JDK 21 + Android SDK(API 36)가 필요하다:
  ```bash
  npm run build:standalone && npx cap sync android && (cd android && ./gradlew assembleDebug)
  # 결과: android/app/build/outputs/apk/debug/app-debug.apk
  ```
- 아이콘·다크 스플래시·테마 리소스는 `python3 scripts/gen_android_icons.py` 로 `web/public/icons/icon-512.png` 에서 다시 생성할 수 있다.
- 하드웨어 뒤로가기: `@capacitor/app` 의 `backButton` 이벤트(네이티브) / `popstate` 센티널(웹) → 모달·하위 화면 → 이전 단계 → 홈에서 두 번 누르면 종료 토스트 후 종료.
