#!/usr/bin/env python3
"""
온기(Ongi) 채팅 화면 개편 검증 — 상단 툴바 접기(^/⌄) + 추천 선택지/입력 칩 제거
(Playwright · 390x844 모바일 다크모드 · 단독 빌드 정적 서빙)

검증 항목:
  1) 1:1 채팅 첫 진입: 상단 툴바 기본 접힘 · 헤더 오른쪽 ⌄ 버튼 표시
     · 모드/설정/표정/스토리 바 안 보임 · 입력창 위 선택지·행동 묘사/대사/속마음 칩 0개
  2) ⌄ 눌러 펼침: 상단 바 전체 표시 · 버튼 ^ · localStorage '1' · 채팅 영역 높이 감소
  3) ^ 눌러 다시 접힘: 상단 바 사라짐 · 버튼 ⌄ · localStorage '0'
  4) 메시지 1턴 전송·응답 정상(단독 엔진) · 응답 후에도 선택지 칩 0개 · 콘솔/페이지 에러 0
  5) 스토리 모드: 진행률 패널도 같은 접이 영역 안에서 접고 펼칠 수 있음
스크린샷:
  screenshots/23-ongi-chat-collapsed.png (접힘 상태 · 넓어진 채팅창)
  screenshots/24-ongi-chat-expanded.png  (⌄ 눌러 펼친 상태)
실행: python3 scripts/verify_chat_toolbar.py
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
PORT = 8795
BASE = f"http://127.0.0.1:{PORT}/"

report = {
    "base": BASE,
    "steps": [],
    "console_errors": [],
    "page_errors": [],
    "api_requests": [],
    "ok": False,
}


def log(msg: str):
    print(f"[verify-chat-toolbar] {msg}", flush=True)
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
    page.on(
        "console",
        lambda msg: report["console_errors"].append(f"{label} {msg.type}: {msg.text}")
        if msg.type == "error"
        else None,
    )
    page.on("pageerror", lambda err: report["page_errors"].append(f"{label} {err}"))
    page.on(
        "request",
        lambda req: report["api_requests"].append(f"{label} {req.method} {req.url}")
        if "/api/" in req.url
        else None,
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


def wait_reply_count(page, n: int, timeout: int = 25000):
    page.wait_for_function(
        """(n) => document.querySelectorAll('[data-testid="msg-character"]').length >= n
            && !document.querySelector('[data-testid="msg-streaming"]')
            && !document.querySelector('[data-testid="typing"]')""",
        arg=n,
        timeout=timeout,
    )
    page.wait_for_timeout(300)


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


def scroll_bottom(page):
    page.evaluate(
        """() => { const el = document.querySelector('[data-testid="chat-scroll"]'); if (el) el.scrollTop = el.scrollHeight; }"""
    )


def scroll_height(page) -> float:
    return page.locator('[data-testid="chat-scroll"]').bounding_box()["height"]


def assert_no_choice_or_input_chips(page, stage: str):
    for sel in [
        '[data-testid="choices-row"]',
        '[data-testid^="choice-"]',
        ".choices-row",
        ".choice-chip",
        ".composer-chips",
        ".input-chip",
        '[data-testid="chip-action"]',
        '[data-testid="chip-dialogue"]',
        '[data-testid="chip-thought"]',
    ]:
        n = page.locator(sel).count()
        assert n == 0, f"{stage}: '{sel}' 가 {n}개 남아 있습니다"
    bottom_text = page.locator(".chat-bottom").inner_text()
    for banned in ["반갑게 인사한다", "맞다고 알려준다", "더 자세히 알려준다", "행동 묘사", "대사", "속마음"]:
        assert banned not in bottom_text, f"{stage}: 입력창 주변에 '{banned}' 문구가 남아 있습니다: {bottom_text!r}"


def main():
    assert (DIST / "index.html").exists(), "web/dist 가 없습니다 — npm run build:standalone 먼저 실행하세요."

    httpd = serve_dir(DIST, PORT)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = mobile_context(browser)
            page = ctx.new_page()
            attach_error_listeners(page, "main")

            page.goto(BASE, wait_until="domcontentloaded")
            wait_home(page)
            assert page.locator('[data-testid="engine-pill"]').inner_text().strip() == "온기 단독 엔진"
            log("단독 빌드 정적 서빙 · 홈 진입 확인")

            # 1) 캐릭터 상세 → 1:1 채팅 진입
            page.click('[data-testid="char-card-char_seoyun"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
            page.wait_for_timeout(250)
            page.click('[data-testid="start-chat"]')
            page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
            wait_idle(page)
            page.wait_for_timeout(500)

            # 1-1) 기본 접힘 상태
            toggle = page.locator('[data-testid="chat-toolbar-toggle"]')
            assert toggle.count() == 1 and toggle.is_visible(), "상단 툴바 토글 버튼이 보이지 않습니다"
            toggle_text = toggle.inner_text().strip()
            assert toggle_text == "⌄", f"접힘 상태 토글 글리프 = {toggle_text!r} (기대 '⌄')"
            assert toggle.get_attribute("aria-expanded") == "false"
            assert (toggle.get_attribute("aria-label") or "") == "상단 바 펼치기"
            assert page.locator('[data-testid="chat-toolbar"]').count() == 0, "기본 상태에서 상단 툴바가 보입니다"
            for sel in [
                '[data-testid="story-panel"]',
                '[data-testid="chat-mode-switch"]',
                '[data-testid="chat-controls"]',
                '[data-testid="stage-slots"]',
            ]:
                assert page.locator(sel).count() == 0, f"기본 접힘인데 '{sel}' 가 렌더링되어 있습니다"
            assert page.evaluate("() => window.localStorage.getItem('ongi_chat_toolbar_open')") is None
            assert_no_choice_or_input_chips(page, "첫 진입(접힘)")
            collapsed_h = scroll_height(page)
            log(f"기본 진입: 상단 툴바 접힘 · 토글 '{toggle_text}' · 채팅 영역 높이 {collapsed_h:.0f}px · 선택지/입력 칩 0개")

            # 2) 메시지 1턴 전송·응답 (접힘 상태 그대로)
            base_char = page.locator('[data-testid="msg-character"]').count()
            base_user = page.locator('[data-testid="msg-user"]').count()
            page.fill('[data-testid="chat-input"]', "안녕! 오늘 기분 어때?")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 1)
            assert page.locator('[data-testid="msg-user"]').count() == base_user + 1
            last_reply = page.locator('[data-testid="msg-character"]').last.inner_text().strip()
            assert len(last_reply) > 0, "캐릭터 응답이 비어 있습니다"
            assert_no_choice_or_input_chips(page, "응답 후(접힘)")
            wait_idle(page)
            scroll_bottom(page)
            page.wait_for_timeout(3400)  # 토스트 사라짐
            page.screenshot(path=str(SHOTS / "23-ongi-chat-collapsed.png"))
            log(f"1턴 전송·응답 정상(응답 {len(last_reply)}자) · 응답 후에도 선택지/입력 칩 0개 → 23-ongi-chat-collapsed.png")

            # 3) ⌄ 눌러 펼침
            toggle.click()
            page.wait_for_selector('[data-testid="chat-toolbar"]', timeout=5000)
            page.wait_for_timeout(350)
            toggle_text = toggle.inner_text().strip()
            assert toggle_text == "^", f"펼침 상태 토글 글리프 = {toggle_text!r} (기대 '^')"
            assert toggle.get_attribute("aria-expanded") == "true"
            assert (toggle.get_attribute("aria-label") or "") == "상단 바 접기"
            for sel in ['[data-testid="chat-mode-switch"]', '[data-testid="chat-controls"]', '[data-testid="stage-slots"]']:
                assert page.locator(sel).is_visible(), f"펼침 상태인데 '{sel}' 가 보이지 않습니다"
            assert page.evaluate("() => window.localStorage.getItem('ongi_chat_toolbar_open')") == "1"
            assert_no_choice_or_input_chips(page, "펼침")
            expanded_h = scroll_height(page)
            assert expanded_h < collapsed_h - 80, f"펼침 시 채팅 영역이 줄지 않았습니다: {collapsed_h:.0f} → {expanded_h:.0f}"
            scroll_bottom(page)
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOTS / "24-ongi-chat-expanded.png"))
            log(
                f"⌄ 눌러 펼침: 모드·설정·표정 바 표시 · 토글 '^' · localStorage '1' · "
                f"채팅 영역 {collapsed_h:.0f}px → {expanded_h:.0f}px → 24-ongi-chat-expanded.png"
            )

            # 4) ^ 눌러 다시 접힘
            toggle.click()
            page.wait_for_timeout(300)
            toggle_text = toggle.inner_text().strip()
            assert toggle_text == "⌄", f"재접힘 토글 글리프 = {toggle_text!r}"
            assert toggle.get_attribute("aria-expanded") == "false"
            assert page.locator('[data-testid="chat-toolbar"]').count() == 0
            assert page.evaluate("() => window.localStorage.getItem('ongi_chat_toolbar_open')") == "0"
            back_h = scroll_height(page)
            assert abs(back_h - collapsed_h) < 2, f"재접힘 후 채팅 영역 높이 복원 실패: {back_h:.0f} vs {collapsed_h:.0f}"
            log(f"^ 눌러 재접힘: 상단 바 사라짐 · 토글 '⌄' · localStorage '0' · 채팅 영역 {back_h:.0f}px 복원")

            # 5) 스토리 모드: 진행률 패널도 같은 접이 영역 안에서 동작
            toggle.click()
            page.wait_for_selector('[data-testid="chat-mode-switch"]', timeout=5000)
            page.click('[data-testid="mode-story"]')
            page.wait_for_selector('[data-testid="story-panel"]', timeout=10000)
            wait_idle(page)
            page.wait_for_timeout(300)
            assert page.locator('[data-testid="chat-toolbar"] [data-testid="story-panel"]').count() == 1
            assert page.locator('[data-testid="story-progress"]').is_visible(), "스토리 진행률 바가 보이지 않습니다"
            toggle.click()
            page.wait_for_timeout(250)
            assert page.locator('[data-testid="story-panel"]').count() == 0, "접힘 시 스토리 패널이 남아 있습니다"
            toggle.click()
            page.wait_for_selector('[data-testid="story-panel"]', timeout=5000)
            assert page.locator('[data-testid="story-progress"]').is_visible()
            log("스토리 모드: 진행률·분기 패널이 같은 접이 영역 안에서 접힘/펼침 확인")

            assert not report["console_errors"], f"콘솔 에러: {report['console_errors']}"
            assert not report["page_errors"], f"페이지 에러: {report['page_errors']}"
            assert not report["api_requests"], f"/api 요청 발생(단독 모드): {report['api_requests']}"
            log("콘솔/페이지 에러 0 · /api 요청 0건")

            report["ok"] = True
            browser.close()
    finally:
        httpd.shutdown()

    out = ROOT / ".tmp-test" / "verify_chat_toolbar_report.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[verify-chat-toolbar] PASS — {out}", flush=True)


if __name__ == "__main__":
    main()
