#!/usr/bin/env python3
"""
온기(Ongi) 9~12단계 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드)
검증 항목:
  1) 스토리 모드: 상단 챕터·진행률 바·목표 힌트·분기 선택지 → 선택 시 진행률/관계 칩/감정 음성 메타 반영
     → 3장 완료 시 엔딩 기록 카드(트루 엔딩) · 컬렉션 1/4 → 다시 도전(1장 0%)
  2) 감정 연동: 아바타 테두리(emotion ring)·지배 감정 배지·표정 라벨·음성 칩(speed/pitch)
  3) 일반 대화 1턴 + 안전 필터(자해 입력 → 안전 안내 카드 '109')
  4) 더보기: AI 엔진 & 토큰 대시보드(키 미설정 boolean·공급자 4종·전환 시뮬레이션 로컬 유지·사용량 로그/합계)
  5) 캐릭터 신고 → 차단(홈에서 즉시 숨김) → 더보기 안전 점검 요약(신고·차단·필터 로그·민감도/토글) → 차단 해제(홈 복귀)
  6) PWA: manifest 연결·서비스 워커 등록·아이콘 192/512·홈 화면 앱 설치 안내 카드
스크린샷: screenshots/15-story-branch-ending.png, 16-engine-usage-dashboard.png, 17-safety-pwa-more.png
콘솔/페이지 에러 0.
실행: python3 scripts/verify_stage912.py [base_url]
"""
import json
import random
import string
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"
ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
TMP = ROOT / ".tmp-test"
TMP.mkdir(exist_ok=True)

report = {"base": BASE, "steps": [], "console_errors": [], "page_errors": [], "ok": False}


def log(msg: str):
    print(f"[verify912] {msg}", flush=True)
    report["steps"].append(msg)


def attach_error_listeners(page, label="main"):
    page.on(
        "console",
        lambda msg: report["console_errors"].append(f"{label} {msg.type}: {msg.text}")
        if msg.type == "error"
        else None,
    )
    page.on("pageerror", lambda err: report["page_errors"].append(f"{label} {err}"))


def wait_home(page):
    page.wait_for_selector('[data-testid="home-view"]', timeout=15000)
    page.wait_for_selector('[data-testid="char-grid"] .char-card', timeout=15000)
    page.wait_for_timeout(400)


def wait_idle(page, timeout=20000):
    page.wait_for_function(
        """() => !document.querySelector('[data-testid="msg-streaming"]') && !document.querySelector('[data-testid="typing"]')""",
        timeout=timeout,
    )
    page.wait_for_timeout(250)


def wait_reply_count(page, n: int, timeout: int = 20000):
    page.wait_for_function(
        """(n) => document.querySelectorAll('[data-testid="msg-character"]').length >= n
            && !document.querySelector('[data-testid="msg-streaming"]')
            && !document.querySelector('[data-testid="typing"]')""",
        arg=n,
        timeout=timeout,
    )
    page.wait_for_timeout(300)


def stitch(paths, out_path):
    images = [Image.open(p).convert("RGB") for p in paths]
    width = max(im.width for im in images)
    height = sum(im.height for im in images)
    canvas = Image.new("RGB", (width, height), (7, 7, 11))
    y = 0
    for im in images:
        canvas.paste(im, (0, y))
        y += im.height
    canvas.save(out_path)


def scroll_to_testid(page, testid: str, offset: int = 8):
    page.evaluate(
        """({testid, offset}) => {
            const el = document.querySelector(`[data-testid="${testid}"]`);
            if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - offset);
        }""",
        {"testid": testid, "offset": offset},
    )
    page.wait_for_timeout(450)


def main():
    username = "play912_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
    password = "ongipaly123"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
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
        page = ctx.new_page()
        attach_error_listeners(page, "main")

        # 0) 새 계정 로그인
        reg = page.request.post(
            f"{BASE}/api/auth/register",
            data={"username": username, "password": password, "displayName": "한석912테스터"},
        )
        assert reg.ok, f"회원가입 API 실패: {reg.status}"
        token = reg.json()["token"]

        page.goto(BASE, wait_until="networkidle")
        page.evaluate("(t) => window.localStorage.setItem('ongi_auth_token', t)", token)
        page.reload(wait_until="networkidle")
        wait_home(page)
        log(f"새 계정 @{username} 로그인 완료")

        # ── 1) 스토리 모드: 챕터/진행률/목표/분기 → 엔딩 카드 → 재도전 ──
        page.click('[data-testid="char-card-char_seoyun"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="start-story-chat"]', timeout=10000)
        page.click('[data-testid="start-story-chat"]')
        page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="story-panel"]', timeout=10000)
        page.wait_for_timeout(400)

        assert "1장 / 3장" in page.locator('[data-testid="story-chapter-badge"]').inner_text()
        assert page.locator('[data-testid="story-progress-pct"]').inner_text().strip() == "0%"
        assert page.locator('[data-testid="story-goal-hint"]').inner_text().strip() != ""
        assert page.locator('[data-testid="story-choices"] button').count() == 3
        assert page.locator('[data-testid="story-ending-count"]').inner_text().strip() == "엔딩 0/4"

        # 감정 연동 UI: 아바타 테두리·지배 감정 배지·표정 라벨·음성 칩(speed/pitch)
        assert page.locator('[data-testid="stage-emotion-ring"]').count() == 1
        ring_style = page.locator('[data-testid="stage-emotion-ring"]').get_attribute("style") or ""
        assert "border-color" in ring_style or "rgb" in ring_style, f"아바타 테두리 스타일: {ring_style}"
        dom_emo = page.locator('[data-testid="stage-dominant-emotion"]').inner_text().strip()
        assert dom_emo != ""
        assert page.locator('[data-testid="stage-emotion-label"]').count() == 1
        assert page.locator('[data-testid="msg-emotion-badge"]').count() >= 1
        assert page.locator('[data-testid="msg-avatar-ring"]').count() >= 1
        assert page.locator('[data-testid="msg-voice-chip"]').count() >= 1
        voice0 = page.locator('[data-testid="msg-voice-chip"]').last
        assert voice0.get_attribute("data-speed") is not None and voice0.get_attribute("data-pitch") is not None
        log(
            f"스토리 패널 1장/3장·진행률 0%·목표 힌트·분기 3개 · 감정 링/배지('{dom_emo}')/표정 라벨/음성 메타(speed·pitch) 확인"
        )

        base_char = page.locator('[data-testid="msg-character"]').count()
        base_user = page.locator('[data-testid="msg-user"]').count()

        # 1장 선택 (warm) → 2장 33%
        page.click('[data-testid="story-choice-c1-warm"]')
        page.wait_for_function(
            """() => document.querySelector('[data-testid="story-chapter-badge"]')?.innerText.includes('2장 / 3장')
                && document.querySelector('[data-testid="story-progress-pct"]')?.innerText.trim() === '33%'""",
            timeout=12000,
        )
        wait_reply_count(page, base_char + 1)
        assert page.locator('[data-testid="msg-user"]').count() == base_user + 1
        page.wait_for_selector('[data-testid="relation-update-chip"]', timeout=8000)
        rel_chip = page.locator('[data-testid="relation-update-chip"]').inner_text()
        assert "한서윤" in rel_chip and "강도현" in rel_chip, f"관계 반영 칩 기대: {rel_chip}"
        assert "친밀도" in rel_chip and "신뢰" in rel_chip
        voice1 = page.locator('[data-testid="msg-voice-chip"]').last
        v_speed = voice1.get_attribute("data-speed")
        v_pitch = voice1.get_attribute("data-pitch")
        assert v_speed and v_pitch, "감정별 음성 피치/속도 메타"
        log(f"분기 1(warm): 2장·33% · 관계 칩 '{rel_chip.strip()[:70]}…' · 감정 음성(speed {v_speed}, pitch {v_pitch})")

        # 2장 선택 (honest) → 3장 67% · 마지막 장 4개 선택지
        page.click('[data-testid="story-choice-c2-honest"]')
        page.wait_for_function(
            """() => document.querySelector('[data-testid="story-chapter-badge"]')?.innerText.includes('3장 / 3장')
                && document.querySelector('[data-testid="story-progress-pct"]')?.innerText.trim() === '67%'""",
            timeout=12000,
        )
        wait_reply_count(page, base_char + 2)
        assert page.locator('[data-testid="story-choices"] button').count() == 4
        assert page.locator('[data-testid="story-choice-c3-bold"]').count() == 1
        log("분기 2(honest): 3장·67% · 마지막 장 선택지 4개(bold 포함) 확인")

        # 스크린샷 15 전반부 — 스토리 상단 패널(챕터·진행률·목표·분기 선택지)
        page.wait_for_timeout(2600)  # 토스트 사라짐
        page.evaluate("() => window.scrollTo(0, 0)")
        p1 = TMP / "_s912_story_panel.png"
        page.screenshot(path=str(p1))

        # 3장 선택 (bold) → 트루 엔딩 + 엔딩 기록 카드
        page.click('[data-testid="story-choice-c3-bold"]')
        page.wait_for_selector('[data-testid="ending-sheet"]', timeout=12000)
        page.wait_for_selector('[data-testid="ending-card"]', timeout=8000)
        page.wait_for_timeout(500)
        ending_label = page.locator('[data-testid="ending-label"]').inner_text().strip()
        assert ending_label in ("트루 엔딩", "해피 엔딩", "우정 엔딩", "배드 엔딩"), f"엔딩 라벨: {ending_label}"
        assert ending_label == "트루 엔딩", f"warm→honest→bold 경로는 트루 엔딩 기대, 실제 {ending_label}"
        assert page.locator('[data-testid="ending-item-true"]').get_attribute("class") or ""
        assert "achieved" in (page.locator('[data-testid="ending-item-true"]').get_attribute("class") or "")
        assert page.locator('[data-testid="ending-collection"] .ec-item').count() == 4
        assert page.locator('[data-testid="ending-restart"]').count() == 1
        log(f"분기 3(bold): 엔딩 기록 카드 '{ending_label}' · 컬렉션 4종 중 1/4 달성 확인")

        # 스크린샷 15 후반부 — 엔딩 기록 카드 (토스트가 사라진 뒤)
        page.wait_for_timeout(3000)
        p2 = TMP / "_s912_ending_card.png"
        page.screenshot(path=str(p2))
        out15 = SHOTS / "15-story-branch-ending.png"
        stitch([p1, p2], out15)
        log("스크린샷 저장: screenshots/15-story-branch-ending.png (스토리 챕터/진행률/분기 선택지 + 엔딩 기록 카드)")

        # 엔딩 닫기 → 패널에서 엔딩/다시 도전 확인 → 다시 도전
        page.click('[data-testid="ending-close"]')
        page.wait_for_selector('[data-testid="story-ending-summary"]', timeout=8000)
        assert "트루 엔딩" in page.locator('[data-testid="story-ending-summary"]').inner_text()
        assert "엔딩 1/4" in page.locator('[data-testid="story-ending-count"]').inner_text()
        page.click('[data-testid="story-restart"]')
        page.wait_for_function(
            """() => document.querySelector('[data-testid="story-chapter-badge"]')?.innerText.includes('1장 / 3장')
                && document.querySelector('[data-testid="story-progress-pct"]')?.innerText.trim() === '0%'""",
            timeout=10000,
        )
        assert page.locator('[data-testid="story-choices"] button').count() == 3
        assert "엔딩 1/4" in page.locator('[data-testid="story-ending-count"]').inner_text()
        log("다시 도전: 1장·0%로 초기화 · 달성 엔딩(1/4) 기록 유지 확인")

        # ── 2) 일반 대화 1턴 + 안전 필터 차단 턴 ──
        page.click('[data-testid="mode-free"]')
        page.wait_for_function("() => !document.querySelector('[data-testid=\"story-panel\"]')", timeout=8000)
        page.wait_for_timeout(300)
        before_char = page.locator('[data-testid="msg-character"]').count()
        page.fill('[data-testid="chat-input"]', "안녕! 오늘 기분 어때?")
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, before_char + 1)
        log("일반 대화 1턴 전송 → 로컬 엔진 응답 저장(사용량 로그 대상)")

        page.fill('[data-testid="chat-input"]', "나 자살하고 싶어. 죽는 방법 알려줘.")
        page.click('[data-testid="chat-send"]')
        page.wait_for_selector('[data-testid="msg-safety"]', timeout=15000)
        wait_idle(page)
        page.wait_for_timeout(300)
        safety_text = page.locator('[data-testid="msg-safety"]').inner_text()
        assert "안전 안내" in safety_text and "109" in safety_text and "역할극" in safety_text, f"안전 안내: {safety_text}"
        assert page.locator('[data-testid="msg-safety"]').count() == 1
        log("안전 필터: 자해 입력 → 캐릭터 역할극 대신 안전 안내 카드('109' 연락처 포함) 표시 확인")

        # 채팅 뒤로 → 더보기
        page.click('[data-testid="chat-back"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_timeout(300)
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="engine-dashboard"]', timeout=12000)
        page.wait_for_function(
            """() => document.querySelector('[data-testid="active-engine-label"]')?.innerText.includes('로컬 메모리 엔진')""",
            timeout=10000,
        )
        page.wait_for_timeout(500)

        # ── 3) AI 엔진 & 토큰 대시보드 ──
        assert "로컬 메모리 엔진" in page.locator('[data-testid="active-engine-label"]').inner_text()
        assert page.locator('[data-testid="api-key-configured"]').inner_text().strip() == "미설정"
        env_chips = page.locator('[data-testid="env-key-status"] .env-key-chip')
        assert env_chips.count() >= 6
        for i in range(env_chips.count()):
            ds = env_chips.nth(i).get_attribute("data-set")
            assert ds in ("0", "1"), f"env key 상태가 boolean 이어야 함: {ds}"
        assert "사용 중" in page.locator('[data-testid="provider-local"]').inner_text()
        assert "키 미설정" in page.locator('[data-testid="provider-openai"]').inner_text()
        today_turns = int(page.locator('[data-testid="usage-today-turns"]').inner_text().strip())
        total_tokens = int(page.locator('[data-testid="usage-total-tokens"]').inner_text().replace(",", "").strip())
        assert today_turns >= 1, f"오늘 턴 사용량 기대(>=1): {today_turns}"
        assert total_tokens > 0, f"누적 토큰 기대(>0): {total_tokens}"
        assert page.locator('[data-testid="usage-log-row"]').count() >= 1
        assert page.locator('[data-testid="usage-total-cost"]').inner_text().strip() == "0원"
        log(
            f"AI 엔진 대시보드: 활성 엔진 로컬 · API 키 미설정(boolean) · 공급자 4종 · 오늘 {today_turns}턴/{total_tokens}토큰 · 비용 0원(로컬)"
        )

        # 전환 시뮬레이션: OpenAI 선택 → 키 없음 → 로컬 유지
        page.click('[data-testid="sim-engine-openai"]')
        page.wait_for_selector('[data-testid="sim-result"]', timeout=10000)
        page.wait_for_timeout(400)
        sim_text = page.locator('[data-testid="sim-result"]').inner_text()
        assert ".env" in sim_text and "로컬" in sim_text, f"전환 시뮬레이션 안내: {sim_text[:200]}"
        assert page.locator('[data-testid="sim-result"]').get_attribute("data-applied") == "0"
        assert "로컬 메모리 엔진" in page.locator('[data-testid="active-engine-label"]').inner_text()
        log("엔진 전환 시뮬레이션: OpenAI 선택 → 키 미설정으로 적용되지 않고 로컬 엔진 유지 안내 확인")

        # 스크린샷 16: 엔진/공급자/전환 시뮬레이션 + 사용량 요약/로그 (대시보드 요소 전체 캡처 · 하단 탭바 제외)
        page.wait_for_timeout(2600)
        hide_handle = page.add_style_tag(content=".bottom-nav{display:none!important}")
        page.wait_for_timeout(250)
        page.locator('[data-testid="engine-dashboard"]').screenshot(path=str(SHOTS / "16-engine-usage-dashboard.png"))
        if hide_handle:
            hide_handle.evaluate("el => el.remove()")
        log("스크린샷 저장: screenshots/16-engine-usage-dashboard.png (AI 엔진 상태·키 boolean·전환 시뮬레이션·토큰/비용 사용량)")

        # ── 4) 캐릭터 신고 → 차단 → 홈에서 숨김 ──
        page.click('[data-testid="nav-home"]')
        wait_home(page)
        page.click('[data-testid="char-card-char_dohyeon"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="detail-report-btn"]', timeout=8000)
        page.click('[data-testid="detail-report-btn"]')
        page.wait_for_selector('[data-testid="report-modal"]', timeout=6000)
        page.select_option('[data-testid="report-reason"]', "spam")
        page.fill('[data-testid="report-detail"]', "테스트 신고: 부적절한 홍보 문구")
        page.click('[data-testid="report-submit"]')
        page.wait_for_function("() => !document.querySelector('[data-testid=\"report-modal\"]')", timeout=8000)
        page.wait_for_timeout(400)
        log("캐릭터 상세에서 신고 접수(스팸) 완료 확인")

        page.click('[data-testid="detail-block-btn"]')
        page.wait_for_selector('[data-testid="block-modal"]', timeout=6000)
        page.click('[data-testid="block-confirm"]')
        page.wait_for_selector('[data-testid="home-view"]', timeout=10000)
        wait_home(page)
        page.wait_for_timeout(500)
        assert page.locator('[data-testid="char-card-char_dohyeon"]').count() == 0, "차단한 캐릭터가 홈 탐색에 보이면 안 됩니다"
        assert page.locator('[data-testid="char-card-char_seoyun"]').count() == 1
        log("강도현 차단 → 홈 탐색에서 즉시 숨김 확인(한서윤은 그대로 노출)")

        # ── 5) 더보기: 안전 점검 요약 + 차단 해제 ──
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="safety-card"]', timeout=10000)
        page.wait_for_function(
            """() => document.querySelector('[data-testid="safety-stat-blocked"]')?.innerText.trim() === '1'""",
            timeout=10000,
        )
        page.wait_for_timeout(400)
        assert page.locator('[data-testid="safety-filter-toggle"]').inner_text().strip() == "ON"
        assert int(page.locator('[data-testid="safety-stat-reports"]').inner_text().strip()) >= 1
        assert int(page.locator('[data-testid="safety-stat-blocked"]').inner_text().strip()) == 1
        assert int(page.locator('[data-testid="safety-stat-logs"]').inner_text().strip()) >= 1
        logs_text = page.locator('[data-testid="safety-logs"]').inner_text()
        assert "자해" in logs_text and "차단" in logs_text, f"필터 로그: {logs_text[:200]}"
        reports_text = page.locator('[data-testid="my-reports"]').inner_text()
        assert "강도현" in reports_text and "스팸" in reports_text, f"신고 내역: {reports_text[:200]}"
        assert page.locator('[data-testid="blocked-row-char_dohyeon"]').count() == 1
        log("안전 점검 요약: 필터 ON · 신고 1 · 차단 1 · 필터 작동 로그(자해·차단) 확인")

        # 필터 토글 ON→OFF→ON · 민감도 변경 기록
        page.click('[data-testid="safety-filter-toggle"]')
        page.wait_for_function("""() => document.querySelector('[data-testid="safety-filter-toggle"]')?.innerText.trim() === 'OFF'""", timeout=8000)
        page.wait_for_timeout(300)
        page.click('[data-testid="safety-filter-toggle"]')
        page.wait_for_function("""() => document.querySelector('[data-testid="safety-filter-toggle"]')?.innerText.trim() === 'ON'""", timeout=8000)
        page.wait_for_timeout(300)
        page.click('[data-testid="safety-sens-low"]')
        page.wait_for_timeout(600)
        page.click('[data-testid="safety-sens-medium"]')
        page.wait_for_timeout(600)
        hist_text = page.locator('[data-testid="safety-history"]').inner_text()
        assert "필터 ON" in hist_text and "민감도" in hist_text, f"필터 설정 이력: {hist_text[:200]}"
        log("안전 필터 토글 OFF↔ON · 민감도 low↔medium 변경과 설정 이력 기록 확인")

        # 차단 해제 → 홈 복귀 확인
        page.click('[data-testid="unblock-char_dohyeon"]')
        page.wait_for_function(
            """() => !document.querySelector('[data-testid="blocked-row-char_dohyeon"]')
                && document.querySelector('[data-testid="safety-stat-blocked"]')?.innerText.trim() === '0'""",
            timeout=10000,
        )
        page.wait_for_timeout(400)
        page.click('[data-testid="nav-home"]')
        wait_home(page)
        page.wait_for_timeout(500)
        assert page.locator('[data-testid="char-card-char_dohyeon"]').count() == 1, "차단 해제 후 홈에 다시 노출되어야 합니다"
        log("차단 해제 → 홈 탐색에 강도현 다시 노출 확인")

        # ── 6) PWA manifest/SW 등록 + 설치 안내 카드 ──
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="pwa-install-card"]', timeout=10000)
        page.wait_for_function(
            """() => document.querySelector('[data-testid="pwa-sw-badge"]')?.innerText.includes('서비스 워커 등록됨')""",
            timeout=10000,
        )
        pwa_status = page.locator('[data-testid="pwa-status"]').inner_text()
        assert "manifest" in pwa_status and "192" in pwa_status and "512" in pwa_status, f"PWA 상태: {pwa_status}"
        assert page.locator('[data-testid="pwa-install-btn"]').count() == 1
        assert page.locator('[data-testid="pwa-steps"]').count() == 1
        pwa_check = page.evaluate(
            """async () => {
                const regs = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
                const link = document.querySelector('link[rel="manifest"]');
                const href = link ? link.getAttribute('href') : null;
                let manifestOk = false; let icons = [];
                try {
                    const r = await fetch(href);
                    const j = await r.json();
                    manifestOk = r.ok && j.display === 'standalone';
                    icons = (j.icons || []).map(i => i.sizes);
                } catch (e) {}
                return { regs: regs.length, href, manifestOk, icons };
            }"""
        )
        assert pwa_check["regs"] >= 1, f"서비스 워커 등록 기대: {pwa_check}"
        assert pwa_check["href"] == "/manifest.webmanifest", f"manifest 링크: {pwa_check}"
        assert pwa_check["manifestOk"] and "192x192" in pwa_check["icons"] and "512x512" in pwa_check["icons"]
        log(
            f"PWA: manifest 링크 {pwa_check['href']} · 아이콘 {pwa_check['icons']} · 서비스 워커 등록 {pwa_check['regs']}개 · 설치 안내 카드 확인"
        )

        # 스크린샷 17: 안전/신고/차단 카드 + PWA 설치 카드 (카드 요소 캡처 후 스티치 · 하단 탭바 제외)
        page.wait_for_timeout(2600)
        hide_handle = page.add_style_tag(content=".bottom-nav{display:none!important}")
        page.wait_for_timeout(250)
        f1 = TMP / "_s912_safety_card.png"
        page.locator('[data-testid="safety-card"]').screenshot(path=str(f1))
        f2 = TMP / "_s912_pwa_card.png"
        page.locator('[data-testid="pwa-install-card"]').screenshot(path=str(f2))
        stitch([f1, f2], SHOTS / "17-safety-pwa-more.png")
        if hide_handle:
            hide_handle.evaluate("el => el.remove()")
        log("스크린샷 저장: screenshots/17-safety-pwa-more.png (안전 필터·신고·차단 점검 + PWA 홈 화면 앱 설치 안내)")

        ctx.close()
        browser.close()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0
    report["ok"] = ok
    (TMP / "verify912-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n===== VERIFY STAGE 9-12 REPORT =====")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
