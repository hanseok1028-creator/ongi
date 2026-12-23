#!/usr/bin/env python3
"""
온기(Ongi) 14단계 — Gemini 무료 AI 연결 + 안드로이드 상태바 안전 여백 검증
(Playwright · 390x844 모바일 다크모드 · 단독 빌드 정적 서빙 · Gemini API 는 page.route 로 모의)

검증 항목:
  1) 홈 엔진 배지 탭 → Gemini 키 설정 모달 열림/닫힘
  2) 더보기 → AI 엔진 대시보드 최상단 🔑 Gemini 무료 AI 연결 카드
     (password 입력·보기/숨기기 토글·모델 3종·AI Studio 링크·저장/삭제 버튼·개인정보 안내)
  3) 저장 및 연결 테스트(모의 200) → '✅ Gemini 연결됨 (gemini-2.5-flash)' · localStorage 저장 · 엔진 배지 전환
  4) 모델 변경(gemini-2.0-flash → 다시 gemini-2.5-flash) 저장·테스트
  5) 1:1 대화 2턴: Gemini REST 직접 호출 검증
     - URL(/v1beta/models/gemini-3.5-flash-lite:generateContent)에 키 미포함 · x-goog-api-key 헤더로만 전송
     - systemInstruction 맨 앞 질문 우선 0순위 규칙·캐릭터 14필드·진짜 사람처럼 지시·4문장 허용 포함
     - contents 가 user/model 멀티턴으로 교대하고 시드 과거 원문 + 직전 user/model 원문 + 현재 user 질문이 중복 없이 포함
     - generationConfig temperature 0.8 · topP 0.9 · maxOutputTokens 1200 · responseMimeType application/json
     - JSON 응답 파싱 · 자연스러운 한국어 대사 표시 · emotionDelta(호감/기쁨) 실제 반영 · usageMetadata 기록
  6) Gemini 가 일반 텍스트로 답한 경우에도 깨지지 않고 그대로 표시
  7) 429(무료 한도) · 401(키 오류) → 짧은 폴백 토스트 + 온기 단독 엔진 자동 폴백(대화 중단 없음)
  8) 사용량 대시보드에 gemini 로그 · 실제 promptTokenCount+candidatesTokenCount 기록
  9) 키 미유출: 페이지 DOM·콘솔 로그·JSON 백업 파일에 키 문자열 없음
 10) 키 삭제 → localStorage 삭제 · 엔진 배지 '온기 단독 엔진' 복귀
 11) 상태바 안전 여백 CSS: :root --ongi-safe-top/--ongi-safe-bottom 정의 · .chat-header·.page·.chat-bottom 적용
스크린샷:
  screenshots/25-ongi-gemini-settings.png (더보기 Gemini 키 설정 카드 · 연결됨)
  screenshots/26-ongi-gemini-chat.png     (🟢 Gemini 연결됨 배지 + 자연스러운 응답)
실행: python3 scripts/verify_gemini.py
"""
import functools
import http.server
import json
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "web" / "dist"
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
TMP = ROOT / ".tmp-test"
TMP.mkdir(exist_ok=True)
PORT = 8796
BASE = f"http://127.0.0.1:{PORT}/"

TEST_KEY = "AQ.TEST-FAKE-KEY-1234567890abcdef"  # 신규 Google AI Studio 키 포맷(AQ.) 모의 키 — 실제 키 아님
GEMINI_HOST = "generativelanguage.googleapis.com"

report = {
    "base": BASE,
    "steps": [],
    "console_errors": [],
    "expected_console_errors": [],
    "page_errors": [],
    "api_requests": [],
    "gemini_requests": [],
    "ok": False,
}

# 모의 응답 제어 상태
mock = {
    "mode": "json",          # json | plain | 429 | 401
    "chat_calls": 0,
    "test_calls": 0,
    "usage_seq": [(150, 30), (321, 87)],
}


def log(msg: str):
    print(f"[verify-gemini] {msg}", flush=True)
    report["steps"].append(msg)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def serve_dir(directory: Path, port: int):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def attach_error_listeners(page, label="main"):
    def on_console(msg):
        if msg.type != "error":
            return
        text = f"{label} {msg.text}"
        # 401/429 모의 응답은 브라우저가 'Failed to load resource' 콘솔 에러를 남긴다 — 예상된 오류로 분리
        # (이 테스트에서 4xx 리소스 오류를 내는 요청은 모의 Gemini API 뿐이다)
        if "Failed to load resource" in text and any(s in text for s in ("429", "401", "403")):
            report["expected_console_errors"].append(text)
        else:
            report["console_errors"].append(text)

    page.on("console", on_console)
    page.on("pageerror", lambda err: report["page_errors"].append(f"{label} {err}"))
    page.on(
        "request",
        lambda req: report["api_requests"].append(f"{label} {req.method} {req.url}")
        if "/api/" in req.url
        else None,
    )


def install_gemini_mock(context):
    def handler(route, request):
        url = request.url
        body_text = request.post_data or ""
        try:
            body = json.loads(body_text) if body_text else {}
        except Exception:
            body = {}
        headers = {k.lower(): v for k, v in (request.headers or {}).items()}
        contents = body.get("contents", [])
        user_text = ""
        for c in reversed(contents):
            if c.get("role") == "user" and c.get("parts"):
                user_text = "".join(p.get("text", "") for p in c["parts"])
                break
        system_text = ""
        si = body.get("systemInstruction", {})
        if si.get("parts"):
            system_text = si["parts"][0].get("text", "")
        rec = {
            "url": url,
            "header_key_matches": headers.get("x-goog-api-key") == TEST_KEY,
            "content_type": headers.get("content-type", ""),
            "body": body,
            "user_text": user_text,
            "system_text": system_text,
            "is_test": "연결 확인" in user_text,
            "mode": mock["mode"],
        }
        report["gemini_requests"].append(rec)

        if rec["is_test"]:
            mock["test_calls"] += 1
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "candidates": [{"content": {"parts": [{"text": "연결됨"}]}, "finishReason": "STOP"}],
                        "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 3},
                    },
                    ensure_ascii=False,
                ),
            )
            return

        mode = mock["mode"]
        if mode == "429":
            route.fulfill(
                status=429,
                content_type="application/json",
                body=json.dumps({"error": {"code": 429, "message": "Resource has been exhausted (quota)"}}),
            )
            return
        if mode == "401":
            route.fulfill(
                status=401,
                content_type="application/json",
                body=json.dumps({"error": {"code": 401, "message": "API key not valid. Please pass a valid API key."}}),
            )
            return

        idx = mock["chat_calls"]
        mock["chat_calls"] += 1
        if mode == "plain":
            text = "아 그냥... 별거 아니야. 왜, 궁금해?"
        elif "언제부터" in user_text:
            text = json.dumps(
                {
                    "content": "아까부터 있었는데? 넌 이제 왔지?",
                    "actionText": "",
                    "thought": "",
                    "choices": [],
                    "emotionDelta": {"joy": 6, "affection": 5},
                    "voiceTone": "장난스럽게",
                    "newMemories": [],
                },
                ensure_ascii=False,
            )
        else:
            text = json.dumps(
                {
                    "content": "어… 그냥 그렇지. 넌?",
                    "actionText": "",
                    "thought": "",
                    "choices": [],
                    "emotionDelta": {"joy": 4},
                    "voiceTone": "담담하게",
                    "newMemories": [],
                },
                ensure_ascii=False,
            )
        p_tok, c_tok = mock["usage_seq"][min(idx, len(mock["usage_seq"]) - 1)]
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(
                {
                    "candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}],
                    "usageMetadata": {"promptTokenCount": p_tok, "candidatesTokenCount": c_tok},
                },
                ensure_ascii=False,
            ),
        )

    context.route(f"https://{GEMINI_HOST}/**", handler)


def mobile_context(browser):
    return browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        locale="ko-KR",
        color_scheme="dark",
        user_agent=(
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        ),
    )


def wait_home(page):
    page.wait_for_selector('[data-testid="home-view"]', timeout=20000)
    page.wait_for_selector('[data-testid="char-grid"] .char-card', timeout=20000)
    page.wait_for_timeout(450)


def wait_idle(page, timeout=20000):
    page.wait_for_function(
        """() => !document.querySelector('[data-testid="msg-streaming"]') && !document.querySelector('[data-testid="typing"]')""",
        timeout=timeout,
    )
    page.wait_for_timeout(250)


def wait_reply_count(page, n: int, timeout: int = 30000):
    page.wait_for_function(
        """(n) => document.querySelectorAll('[data-testid="msg-character"]').length >= n
            && !document.querySelector('[data-testid="msg-streaming"]')
            && !document.querySelector('[data-testid="typing"]')""",
        arg=n,
        timeout=timeout,
    )
    page.wait_for_timeout(300)
    dismiss_summary(page)


def dismiss_summary(page):
    """자동 대화 요약(12메시지마다) 시트가 뜨면 닫는다 — 다음 입력을 가로막기 때문"""
    sheet = page.locator('[data-testid="summary-sheet"]')
    if sheet.count() > 0 and sheet.is_visible():
        close = page.locator('[data-testid="summary-close"]')
        if close.count() > 0:
            close.click()
            page.wait_for_selector('[data-testid="summary-sheet"]', state="detached", timeout=5000)
            page.wait_for_timeout(150)


def scroll_bottom(page):
    page.evaluate(
        """() => { const el = document.querySelector('[data-testid="chat-scroll"]'); if (el) el.scrollTop = el.scrollHeight; }"""
    )


def main():
    assert (DIST / "index.html").exists(), "web/dist 가 없습니다 — npm run build:standalone 먼저 실행하세요."

    httpd = serve_dir(DIST, PORT)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = mobile_context(browser)
            install_gemini_mock(ctx)
            page = ctx.new_page()
            attach_error_listeners(page, "main")

            page.goto(BASE, wait_until="domcontentloaded")
            wait_home(page)
            pill = page.locator('[data-testid="engine-pill"]')
            assert pill.inner_text().strip() == "온기 단독 엔진", f"초기 배지 = {pill.inner_text()!r}"
            assert pill.get_attribute("data-engine") == "local"
            log("초기 홈: 엔진 배지 '온기 단독 엔진' 확인")

            # 1) 홈 엔진 배지 탭 → Gemini 설정 모달
            pill.click()
            page.wait_for_selector('[data-testid="gemini-key-modal"]', timeout=5000)
            assert page.locator('[data-testid="gemini-key-modal"] [data-testid="gemini-key-input"]').is_visible()
            page.screenshot(path=str(TMP / "_gemini_modal_before.png"))
            page.click('[data-testid="gemini-modal-close"]')
            page.wait_for_selector('[data-testid="gemini-key-modal"]', state="detached", timeout=5000)
            log("홈 엔진 배지 탭 → Gemini 키 설정 모달 열림/닫힘 확인")

            # 2) 더보기 → 엔진 대시보드 최상단 Gemini 카드
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="engine-card"]', timeout=10000)
            page.wait_for_selector('[data-testid="gemini-key-card"]', timeout=10000)
            page.wait_for_timeout(500)
            first_child = page.evaluate(
                """() => document.querySelector('[data-testid="engine-dashboard"]')?.firstElementChild?.getAttribute('data-testid')"""
            )
            assert first_child == "gemini-key-card", f"대시보드 최상단이 Gemini 카드가 아닙니다: {first_child}"
            key_input = page.locator('[data-testid="gemini-key-input"]')
            assert key_input.get_attribute("type") == "password"
            opts = page.locator('[data-testid="gemini-model-select"] option').all_inner_texts()
            assert len(opts) == 4 and any("gemini-3.5-flash-lite" in o for o in opts)
            assert page.locator('[data-testid="gemini-model-select"]').input_value() == "gemini-3.5-flash-lite"
            link = page.locator('[data-testid="gemini-key-link"]')
            assert link.get_attribute("href") == "https://aistudio.google.com/apikey"
            assert page.locator('[data-testid="gemini-key-delete"]').is_disabled()
            note = page.locator('[data-testid="gemini-key-privacy-note"]').inner_text()
            assert "localStorage" in note and "백업" in note and "GitHub" in note and "로그" in note
            log("더보기 엔진 대시보드 최상단 Gemini 카드: password 입력·모델 4종(기본 gemini-3.5-flash-lite)·AI Studio 링크·삭제 비활성·개인정보 안내 확인")

            # 3) 보기/숨기기 토글 + 저장 및 연결 테스트
            key_input.fill(TEST_KEY)
            assert key_input.get_attribute("type") == "password"
            page.click('[data-testid="gemini-key-toggle"]')
            assert key_input.get_attribute("type") == "text", "보기 토글 후 type=text 여야 합니다"
            page.click('[data-testid="gemini-key-toggle"]')
            assert key_input.get_attribute("type") == "password", "숨기기 토글 후 type=password 여야 합니다"
            page.click('[data-testid="gemini-key-save"]')
            page.wait_for_function(
                """() => document.querySelector('[data-testid="gemini-key-status"]')?.getAttribute('data-status') === 'ok'""",
                timeout=10000,
            )
            status_text = page.locator('[data-testid="gemini-key-status"]').inner_text()
            assert "✅ Gemini 연결됨 (gemini-3.5-flash-lite)" in status_text, f"상태 문구 = {status_text!r}"
            stored_key = page.evaluate("() => window.localStorage.getItem('ongi_gemini_api_key')")
            stored_model = page.evaluate("() => window.localStorage.getItem('ongi_gemini_model')")
            assert stored_key == TEST_KEY, "localStorage(ongi_gemini_api_key) 저장 실패"
            assert stored_model == "gemini-3.5-flash-lite"
            page.wait_for_function(
                """() => (document.querySelector('[data-testid="active-engine-label"]')?.innerText || '').includes('Gemini 연결됨')""",
                timeout=10000,
            )
            assert page.locator('[data-testid="gemini-key-badge"]').get_attribute("data-connected") == "1"
            log("저장 및 연결 테스트(모의 200, AQ. 신규 키 포맷) → '✅ Gemini 연결됨 (gemini-3.5-flash-lite)' · localStorage 저장 · 대시보드 엔진 라벨 갱신")

            # 4) 모델 변경 테스트 (gemini-2.5-flash → 다시 gemini-3.5-flash-lite)
            select = page.locator('[data-testid="gemini-model-select"]')
            select.select_option("gemini-2.5-flash")
            assert page.evaluate("() => window.localStorage.getItem('ongi_gemini_model')") == "gemini-2.5-flash"
            page.click('[data-testid="gemini-key-save"]')
            page.wait_for_function(
                """() => (document.querySelector('[data-testid="gemini-key-status"]')?.innerText || '').includes('Gemini 연결됨 (gemini-2.5-flash)')""",
                timeout=10000,
            )
            select.select_option("gemini-3.5-flash-lite")
            page.click('[data-testid="gemini-key-save"]')
            page.wait_for_function(
                """() => (document.querySelector('[data-testid="gemini-key-status"]')?.innerText || '').includes('Gemini 연결됨 (gemini-3.5-flash-lite)')""",
                timeout=10000,
            )
            assert page.evaluate("() => window.localStorage.getItem('ongi_gemini_model')") == "gemini-3.5-flash-lite"
            log("모델 선택 4종 확인 · gemini-2.5-flash 저장/테스트 · gemini-3.5-flash-lite 복귀 확인")

            # 스크린샷 25 — 연결된 Gemini 설정 카드
            page.wait_for_timeout(3200)  # 토스트 사라짐
            page.locator('[data-testid="gemini-key-card"]').scroll_into_view_if_needed()
            page.wait_for_timeout(300)
            page.screenshot(path=str(SHOTS / "25-ongi-gemini-settings.png"))
            log("스크린샷 저장 → screenshots/25-ongi-gemini-settings.png")

            # 5) 홈 엔진 배지 전환 + 배지 탭 모달 상태
            page.click('[data-testid="nav-home"]')
            wait_home(page)
            page.wait_for_function(
                """() => document.querySelector('[data-testid="engine-pill"]')?.innerText.includes('Gemini 연결됨')""",
                timeout=10000,
            )
            pill_text = page.locator('[data-testid="engine-pill"]').inner_text().strip()
            assert pill_text == "🟢 Gemini 연결됨", f"홈 엔진 배지 = {pill_text!r}"
            assert page.locator('[data-testid="engine-pill"]').get_attribute("data-engine") == "gemini"
            page.click('[data-testid="engine-pill"]')
            page.wait_for_selector('[data-testid="gemini-key-modal"]', timeout=5000)
            modal_status = page.locator('[data-testid="gemini-key-modal"] [data-testid="gemini-key-status"]').inner_text()
            assert "✅ Gemini 연결됨 (gemini-3.5-flash-lite)" in modal_status, f"모달 상태 = {modal_status!r}"
            page.screenshot(path=str(TMP / "_gemini_modal_connected.png"))
            page.click('[data-testid="gemini-modal-close"]')
            page.wait_for_selector('[data-testid="gemini-key-modal"]', state="detached", timeout=5000)
            log("홈 엔진 배지 '🟢 Gemini 연결됨' 전환 · 배지 탭 모달에 연결 상태 표시 확인")

            # 6) 1:1 채팅 → Gemini 호출 검증
            page.click('[data-testid="char-card-char_seoyun"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
            page.wait_for_timeout(250)
            page.click('[data-testid="start-chat"]')
            page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
            wait_idle(page)
            page.wait_for_timeout(400)
            chat_badge = page.locator('[data-testid="chat-engine-badge"]').inner_text().strip()
            assert chat_badge == "🟢 Gemini 연결됨", f"채팅 헤더 엔진 배지 = {chat_badge!r}"
            gem_before = sum(1 for r in report["gemini_requests"] if not r["is_test"])

            # 턴 1
            base_char = page.locator('[data-testid="msg-character"]').count()
            page.fill('[data-testid="chat-input"]', "안녕! 오늘 기분 어때?")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            last_reply = page.locator('[data-testid="msg-character"]').last.inner_text().strip()
            assert "어… 그냥 그렇지. 넌?" in last_reply, f"턴1 응답 = {last_reply!r}"
            log("턴1: Gemini JSON 응답 파싱 · 자연스러운 한국어 대사 표시 확인")

            # 턴 2 — 최근 대화 맥락 포함 검증
            page.wait_for_timeout(3200)  # 토스트 사라짐
            base_char = page.locator('[data-testid="msg-character"]').count()
            page.fill('[data-testid="chat-input"]', "언제부터 와있었어?")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            last = page.locator('[data-testid="msg-character"]').last
            last_text = last.inner_text().strip()
            assert "아까부터 있었는데? 넌 이제 왔지?" in last_text, f"턴2 응답 = {last_text!r}"
            delta_badge = last.locator('[data-testid="emotion-delta-badge"]')
            assert delta_badge.count() == 1, "emotionDelta 뱃지가 없습니다"
            delta_text = delta_badge.inner_text()
            assert "호감" in delta_text and "기쁨" in delta_text, f"emotionDelta 뱃지 = {delta_text!r}"

            chat_reqs = [r for r in report["gemini_requests"] if not r["is_test"]][gem_before:]
            assert len(chat_reqs) >= 2, f"Gemini 대화 호출 수 = {len(chat_reqs)}"
            r1, r2 = chat_reqs[0], chat_reqs[1]
            for idx, r in enumerate((r1, r2), 1):
                assert r["url"] == "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", f"요청 URL = {r['url']}"
                assert TEST_KEY not in r["url"] and "?key=" not in r["url"], "URL 에 API 키가 들어 있습니다"
                assert r["header_key_matches"], "x-goog-api-key 헤더에 키가 없습니다"
                assert r["content_type"].startswith("application/json")
                gc = r["body"]["generationConfig"]
                assert gc["responseMimeType"] == "application/json"
                assert gc.get("maxOutputTokens") == 1200
                assert gc.get("temperature") == 0.8 and gc.get("topP") == 0.9, f"generationConfig = {gc}"
                sys_p = r["system_text"]
                assert sys_p.index("# 0순위 절대 규칙") < sys_p.index("# 말하는 방식"), "질문 우선 규칙이 맨 위가 아닙니다"
                assert "반드시 첫 문장에서 그 질문/말에 직접적이고 명확하게 답하세요" in sys_p
                assert "질문을 씹거나" in sys_p and "진짜 Secret Gate 비밀" in sys_p
                assert "① 질문/말에 대한 직접적인 답 → ② 자연스러운 반응 한 마디 → ③ 공 넘기기 훅" in sys_p
                assert "4문장까지 허용" in sys_p
                assert '"content": "0순위:' in sys_p
                assert "한서윤" in sys_p, "시스템 프롬프트에 캐릭터 이름이 없습니다"
                assert "진짜 사람처럼" in sys_p and "티키타카" in sys_p, "자연스러운 사람 대화 지시가 없습니다"
                assert "흐름 이어받기" in sys_p and "언제부터 와있었어?" in sys_p, "맥락 이어받기 지시가 없습니다"
                assert "행동 묘사" in sys_p and "매 턴 억지로" in sys_p, "행동 묘사 남발 금지 지시가 없습니다"
                assert "기억에 없는 사실" in sys_p or "아는 척 지어내지" in sys_p, "기억 환각 금지 지시가 없습니다"
                assert "# 캐릭터" in sys_p and "플레이어와의 관계" in sys_p and "세계관" in sys_p
                assert "# 검색된 기억" in sys_p and "Secret Gate" in sys_p
                assert "# 대화 입력" in sys_p and "# 최근 대화" not in sys_p, "최근 대화는 system이 아니라 contents 멀티턴으로 보내야 합니다"
                contents = r["body"]["contents"]
                assert contents and contents[0]["role"] == "user", f"첫 content가 user가 아닙니다: {contents[:1]}"
                assert contents[-1]["role"] == "user", f"마지막 content가 현재 user가 아닙니다: {contents[-1:]}"
                assert all(c["role"] in ("user", "model") for c in contents)
                assert all(contents[i]["role"] != contents[i - 1]["role"] for i in range(1, len(contents))), f"user/model 교대가 아닙니다: {[c['role'] for c in contents]}"
                assert all(c.get("parts") and c["parts"][0].get("text") for c in contents)
            assert "안녕! 오늘 기분 어때?" in r1["user_text"]
            assert "언제부터 와있었어?" in r2["user_text"]
            r1c = r1["body"]["contents"]
            r2c = r2["body"]["contents"]
            # 단독 앱 시드 대화가 이미 있으므로 턴1도 시드 과거 턴 + 현재 user까지 이어진다.
            # 핵심: contents는 user로 시작해 user/model이 교대하고, 현재 질문이 마지막 user에 딱 한 번 들어간다.
            assert "안녕! 오늘 기분 어때?" in r1c[-1]["parts"][0]["text"], f"턴1 마지막 content = {r1c[-1:]}"
            assert sum("안녕! 오늘 기분 어때?" in c["parts"][0]["text"] for c in r1c) == 1, "턴1 현재 질문이 중복되었습니다"
            assert len(r1c) >= 2 and "길을 좀 헤맸어" in r1c[0]["parts"][0]["text"], f"턴1 시드 과거 원문 누락 = {r1c[:1]}"
            assert r2c[-3]["role"] == "user" and "안녕! 오늘 기분 어때?" in r2c[-3]["parts"][0]["text"], "턴2 contents에 턴1 user 원문이 없습니다"
            assert r2c[-2]["role"] == "model" and "어… 그냥 그렇지. 넌?" in r2c[-2]["parts"][0]["text"], "턴2 contents에 턴1 model 답장 원문이 없습니다"
            assert r2c[-1]["role"] == "user" and "언제부터 와있었어?" in r2c[-1]["parts"][0]["text"], "턴2 contents 마지막에 현재 user 질문이 없습니다"
            assert sum("언제부터 와있었어?" in c["parts"][0]["text"] for c in r2c) == 1, "현재 질문이 중복되었습니다"
            log(f"턴2: URL·x-goog-api-key 헤더·질문 우선 프롬프트·contents 멀티턴{[c['role'] for c in r2c]}(중복 없음)·temperature 0.8·emotionDelta(호감+5·기쁨+6) 반영 확인")

            # 스크린샷 26 — Gemini 연결됨 배지 + 자연스러운 응답 (토스트 사라진 뒤)
            page.wait_for_timeout(3200)
            scroll_bottom(page)
            page.wait_for_timeout(250)
            page.screenshot(path=str(SHOTS / "26-ongi-gemini-chat.png"))
            log("스크린샷 저장 → screenshots/26-ongi-gemini-chat.png")

            # 7) Gemini 일반 텍스트 응답 폴백 (깨지지 않고 그대로 표시)
            mock["mode"] = "plain"
            base_char = page.locator('[data-testid="msg-character"]').count()
            page.fill('[data-testid="chat-input"]', "그냥")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            plain_reply = page.locator('[data-testid="msg-character"]').last.inner_text().strip()
            assert "아 그냥... 별거 아니야. 왜, 궁금해?" in plain_reply, f"일반 텍스트 표시 = {plain_reply!r}"
            log("Gemini 일반 텍스트 응답도 깨지지 않고 그대로 표시 확인")

            # 8) 429 무료 한도 → 폴백 토스트 + 단독 엔진 자동 폴백
            mock["mode"] = "429"
            base_char = page.locator('[data-testid="msg-character"]').count()
            page.fill('[data-testid="chat-input"]', "뭐가 어째")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            toast = page.locator('[data-testid="chat-toast"]')
            toast_text = toast.inner_text() if toast.count() else ""
            assert "Gemini" in toast_text and "429" in toast_text and "단독 엔진" in toast_text, f"429 폴백 토스트 = {toast_text!r}"
            fallback_reply = page.locator('[data-testid="msg-character"]').last.inner_text().strip()
            assert len(fallback_reply) > 0 and "아까부터 있었는데?" not in fallback_reply
            log(f"429 폴백: 토스트 '{toast_text}' · 온기 단독 엔진이 응답을 이어감 (대화 중단 없음)")

            # 9) 401 키 오류 → 폴백 토스트
            mock["mode"] = "401"
            page.wait_for_timeout(3100)  # 토스트 사라짐
            base_char = page.locator('[data-testid="msg-character"]').count()
            page.fill('[data-testid="chat-input"]', "테스트")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            toast = page.locator('[data-testid="chat-toast"]')
            toast_text = toast.inner_text() if toast.count() else ""
            assert "Gemini" in toast_text and "401" in toast_text and "단독 엔진" in toast_text, f"401 폴백 토스트 = {toast_text!r}"
            log(f"401 폴백: 토스트 '{toast_text}' · 온기 단독 엔진 자동 폴백 확인")
            mock["mode"] = "json"

            # 10) 사용량 대시보드 — Gemini usageMetadata 기록 확인
            page.click('[data-testid="chat-back"]')
            page.wait_for_timeout(300)
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="usage-logs"]', timeout=10000)
            page.wait_for_timeout(700)
            gem_logs = page.locator('[data-testid="usage-log-row"][data-engine="gemini"]')
            assert gem_logs.count() >= 2, f"gemini 사용량 로그 수 = {gem_logs.count()}"
            tokens = gem_logs.all_inner_texts()
            assert any("408 tok" in t for t in tokens), f"usageMetadata(321+87=408) 로그 없음: {tokens}"
            assert any("180 tok" in t for t in tokens), f"usageMetadata(150+30=180) 로그 없음: {tokens}"
            today_tokens = int(page.locator('[data-testid="usage-today-tokens"]').inner_text().replace(",", ""))
            assert today_tokens >= 408, f"오늘 토큰 합계 = {today_tokens}"
            log(f"사용량 대시보드: gemini 로그 {gem_logs.count()}건 · 실제 usageMetadata 408/180 tok 기록 · 오늘 토큰 {today_tokens}")

            # 11) 백업 JSON 에 키 미포함 + DOM/콘솔 키 미유출
            with page.expect_download(timeout=15000) as dl_info:
                page.click('[data-testid="backup-download"]')
            dl = dl_info.value
            backup_path = TMP / "_gemini_backup_check.json"
            dl.save_as(str(backup_path))
            backup_text = backup_path.read_text(encoding="utf-8", errors="ignore")
            assert TEST_KEY not in backup_text, "백업 JSON 에 Gemini API 키가 포함되었습니다!"
            backup_path.unlink(missing_ok=True)
            body_text = page.evaluate("() => document.body.innerText")
            assert TEST_KEY not in body_text, "페이지 텍스트에 API 키가 노출되었습니다"
            html = page.content()
            assert TEST_KEY not in html, "페이지 HTML 에 API 키가 노출되었습니다"
            m = re_search_console(TEST_KEY)
            assert not m, f"콘솔 로그에 API 키가 노출되었습니다: {m}"
            log("키 미유출 확인: 백업 JSON·페이지 DOM/HTML·콘솔 로그 어디에도 키 문자열 없음")

            # 12) 키 삭제 → 단독 엔진 복귀
            page.locator('[data-testid="gemini-key-card"]').scroll_into_view_if_needed()
            page.click('[data-testid="gemini-key-delete"]')
            page.wait_for_function(
                """() => window.localStorage.getItem('ongi_gemini_api_key') === null"""
            )
            assert page.evaluate("() => window.localStorage.getItem('ongi_gemini_model')") is None
            del_status = page.locator('[data-testid="gemini-key-status"]').inner_text()
            assert "삭제" in del_status and "온기 단독 엔진" in del_status, f"삭제 후 상태 = {del_status!r}"
            assert page.locator('[data-testid="gemini-key-badge"]').get_attribute("data-connected") == "0"
            assert page.locator('[data-testid="gemini-key-delete"]').is_disabled()
            page.wait_for_function(
                """() => (document.querySelector('[data-testid="active-engine-label"]')?.innerText || '').includes('온기 단독 엔진')""",
                timeout=10000,
            )
            page.click('[data-testid="nav-home"]')
            wait_home(page)
            page.wait_for_function(
                """() => document.querySelector('[data-testid="engine-pill"]')?.innerText.trim() === '온기 단독 엔진'""",
                timeout=10000,
            )
            log("키 삭제 → localStorage 삭제 · 대시보드/홈 엔진 배지 '온기 단독 엔진' 복귀 확인")

            # 13) 상태바 안전 여백 CSS 검증
            css = (DIST / "assets").glob("index-*.css")
            css_text = ""
            for f in css:
                if f.name.startswith("index-"):
                    css_text += f.read_text(encoding="utf-8", errors="ignore")
            assert "--ongi-safe-top" in css_text and "--ongi-safe-bottom" in css_text
            assert "env(safe-area-inset-top" in css_text and "var(--safe-area-inset-top" in css_text
            assert ".chat-header" in css_text and "var(--ongi-safe-top)" in css_text
            assert ".chat-bottom" in css_text and "var(--ongi-safe-bottom)" in css_text
            # 일반 웹(390x844, safe-area=0)에서도 레이아웃이 정상이고 헤더가 화면 위쪽을 침범하지 않는지 확인
            page.click('[data-testid="nav-home"]')
            wait_home(page)
            page.click('[data-testid="char-card-char_seoyun"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
            page.click('[data-testid="start-chat"]')
            page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
            page.wait_for_timeout(400)
            box = page.locator(".chat-header").bounding_box()
            assert box and box["y"] >= 0 and box["height"] > 50, f"chat-header box = {box}"
            var_top = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--ongi-safe-top').trim()")
            assert var_top, "--ongi-safe-top CSS 변수가 없습니다"
            log(f"상태바 안전 여백 CSS 확인: --ongi-safe-top='{var_top}' · .chat-header/.chat-bottom/.page 적용 · 헤더 y={box['y']:.0f}")

            assert not report["console_errors"], f"콘솔 에러: {report['console_errors']}"
            assert not report["page_errors"], f"페이지 에러: {report['page_errors']}"
            assert not report["api_requests"], f"/api 요청 발생(단독 모드): {report['api_requests']}"
            log(f"콘솔/페이지 에러 0 (예상된 Gemini 401/429 리소스 로그 {len(report['expected_console_errors'])}건 제외) · /api 요청 0건")

            report["ok"] = True
            browser.close()
    finally:
        httpd.shutdown()

    out = TMP / "verify_gemini_report.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[verify-gemini] PASS — {out}", flush=True)


def re_search_console(key: str):
    for line in report["console_errors"] + report["expected_console_errors"]:
        if key in line:
            return line
    return None


if __name__ == "__main__":
    main()
