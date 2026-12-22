# ci-templates — GitHub 웹에서 직접 추가할 Actions 워크플로 (온기 단독 앱)

Pickle GitHub App 토큰에는 `workflows` 권한이 없어 `.github/workflows/*.yml` 이 포함된 커밋을 푸시할 수 없습니다.
아래 두 파일을 GitHub 웹에서 저장소(`hanseok1028-creator/ai-roleplay`)에 추가하세요.

1. GitHub에서 `hanseok1028-creator/ai-roleplay` 저장소를 엽니다.
2. **Add file → Create new file**을 누릅니다.
3. 파일 이름 칸에 `.github/workflows/build-apk.yml`을 입력합니다.
4. `ci-templates/build-apk.yml` 파일 내용을 전부 붙여넣고 **Commit changes**를 누릅니다.
5. 같은 방법으로 `.github/workflows/deploy-pages.yml`도 `ci-templates/deploy-pages.yml` 내용으로 추가합니다.

## 각 워크플로가 하는 일

- **`build-apk.yml`** (`main` 푸시 또는 Actions 탭 수동 실행)
  - `npm ci` → `npm run build:standalone` → `npx cap sync android` → `./gradlew assembleDebug`
  - 결과: `ongi-debug-apk` 아티팩트 (`android/app/build/outputs/apk/debug/app-debug.apk`)
  - 러너 기본 `sdkmanager`로 `platform-tools` · `platforms;android-36` · `build-tools;36.0.0`만 설치합니다
    (`android-actions/setup-android@v3`는 폐기된 `tools` 패키지 때문에 실패하므로 사용하지 않습니다).
  - 이전에 `real-life` 저장소에서 실제 성공 검증된 레시피(Java 21 · Node 22 · 1분 남짓)를 그대로 사용합니다.
  - 받은 APK를 안드로이드 폰에서 설치하려면 "출처를 알 수 없는 앱 설치"를 허용해야 합니다.

- **`deploy-pages.yml`** (`main` 푸시 또는 수동 실행)
  - `npm run build:standalone` 후 `web/dist`를 GitHub Pages에 배포합니다.
  - Pages 프로젝트 주소는 `https://hanseok1028-creator.github.io/ai-roleplay/` (하위 경로) 형태가 되며,
    단독 빌드는 `base: './'`로 생성되어 이 하위 경로에서도 JS/CSS/캐릭터 이미지/manifest/서비스 워커가 모두 정상 동작합니다.
  - 처음 배포한 뒤 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 바꾸면
    이후 `main` 푸시만으로 자동 배포됩니다.
  - 폰 브라우저에서 위 주소를 연 뒤 "홈 화면에 추가"로 PWA로 설치할 수 있고, 한 번 열어 둔 앱 셸은 오프라인에서도 열립니다.
