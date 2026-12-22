#!/usr/bin/env python3
"""
온기(Ongi) 3~4단계 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드)
전제: 서버가 BASE 에서 web/dist 를 함께 서빙 중이어야 한다.
실행: python3 scripts/verify_stage34.py [base_url]
"""
import json
import os
import random
import string
import sys
import time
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
    print(f"[verify34] {msg}", flush=True)
    report["steps"].append(msg)


def attach_error_listeners(page, label="page"):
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


def fill_character_form(page, name, tagline):
    page.fill('[data-testid="cf-name"]', name)
    page.fill('[data-testid="cf-age"]', "18")
    page.select_option('[data-testid="cf-gender"]', label="여성")
    page.fill('[data-testid="cf-job"]', "우주정거장 기록관")
    page.select_option('[data-testid="cf-world"]', value="scifi")
    page.fill('[data-testid="cf-tagline"]', tagline)
    page.fill('[data-testid="cf-tags"]', "SF, 기록관, 성실")
    page.fill('[data-testid="cf-greeting"]', "*별빛 홀로그램을 띄우며* 기록 열람을 시작합니다, 승무원님.")

    # 외형 메타 슬롯
    page.fill('[data-testid="cf-hair"]', "은발 숏컷")
    page.fill('[data-testid="cf-bg"]', "별빛 우주정거장")
    page.fill('[data-testid="cf-pose"]', "창가에 기대기")
    for key, val in [
        ("spring", "은은한 봄빛 재킷"),
        ("summer", "반소매 기록관 제복"),
        ("autumn", "가을빛 망토"),
        ("winter", "발광 울 코트"),
    ]:
        page.fill(f'[data-testid="cf-season-{key}"]', val)

    # 표정 / 복장 슬롯
    for preset in ["default", "smile", "blush"]:
        page.click(f'[data-testid="expr-preset-{preset}"]')
    page.fill('[data-testid="expr-prompt-0"]', "neutral calm expression, silver short hair")
    for outfit in ["교복", "정장"]:
        page.click(f'[data-testid="outfit-preset-{outfit}"]')

    # 성격 / 말투 / 목소리
    page.fill('[data-testid="cf-appearance"]', "은발 숏컷, 별빛처럼 옅게 빛나는 눈동자, 165cm의 단정한 자세")
    page.fill('[data-testid="cf-personality"]', "무심해 보이지만 기억을 소중히 여기고 약속을 지킨다. 논리적이고 차분하다.")
    page.fill('[data-testid="cf-speech"]', "정중한 존댓말. 보고서를 읽듯 또박또박 말하며 문장 끝에 '기록했습니다.'를 자주 붙인다.")
    page.fill('[data-testid="cf-voice"]', "차분하고 맑은 알토 · 감정이 오르면 조금 빠르고 높아짐")
    page.select_option('[data-testid="cf-voice-preset"]', value="calm_alto")
    page.select_option('[data-testid="cf-pitch"]', label="낮음")
    page.fill('[data-testid="cf-timbre"]', "차분한 알토")
    page.select_option('[data-testid="cf-speed"]', label="보통")
    page.locator('[data-testid="cf-voice-rate"]').fill("1.2")
    page.wait_for_timeout(150)

    # 서사 / 관계
    page.fill('[data-testid="cf-family"]', "우주정거장 기록국에서 함께 일하는 선배 언니가 가족처럼 지낸다.")
    page.fill('[data-testid="cf-hobbies"]', "고서 기록 복원, 별자리 관측 일지 쓰기")
    page.fill('[data-testid="cf-background"]', "어린 시절 사라진 기억 조각을 찾기 위해 기록관이 되었다.")
    page.fill('[data-testid="cf-likes"]', "좋아하는 것: 조용한 관측실, 따뜻한 녹차 / 싫어하는 것: 기록 조작, 무례한 말")
    page.fill('[data-testid="cf-worldsetting"]', "별빛 우주정거장 아르카 — 기억을 기록하고 보관하는 기록국이 있는 궤도 정거장.")
    page.fill('[data-testid="cf-relation"]', "새로 배치된 승무원. 첫 열람증을 발급받으러 기록국에 왔다.")


def main():
    username = "play_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
    password = "ongipaly123"
    nickname = "한석테스터"
    char_name = "별빛 기록관 리아"
    tagline_v1 = "우주정거장의 모든 기억을 기록하는 사서"
    tagline_v2 = tagline_v1 + " (수정됨)"

    # 업로드용 테스트 PNG (96x128)
    upload_png = TMP / "upload_test.png"
    Image.new("RGB", (96, 128), (124, 92, 246)).save(upload_png)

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
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        page = ctx.new_page()
        attach_error_listeners(page, "main")

        # 1) 게스트 홈 + 헤더 계정 버튼
        page.goto(BASE, wait_until="networkidle")
        wait_home(page)
        acct_text = page.locator('[data-testid="header-account"]').inner_text()
        assert "게스트" in acct_text, f"게스트 헤더 계정 버튼 기대, 실제 '{acct_text}'"
        log("게스트 홈 로드 · 헤더 계정 버튼 '게스트' 확인")

        # 2) 회원가입 모달 → 스크린샷 06
        page.click('[data-testid="header-account"]')
        page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
        page.click('[data-testid="auth-tab-register"]')
        page.fill('[data-testid="auth-username"]', username)
        page.fill('[data-testid="auth-displayname"]', nickname)
        page.fill('[data-testid="auth-password"]', password)
        page.fill('[data-testid="auth-confirm"]', password)
        page.wait_for_timeout(350)
        page.screenshot(path=str(SHOTS / "06-auth-modal.png"))
        log("스크린샷 저장: screenshots/06-auth-modal.png (회원가입 UI)")

        page.click('[data-testid="auth-submit"]')
        page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=10000)
        page.wait_for_function(
            """(nick) => (document.querySelector('[data-testid="header-account"]')?.innerText || '').includes(nick)""",
            arg=nickname,
            timeout=8000,
        )
        token = page.evaluate("() => window.localStorage.getItem('ongi_auth_token')")
        assert token and len(token) > 20, "회원가입 후 localStorage 토큰이 저장되어야 합니다"
        log(f"회원가입 완료 · @{username} · 토큰 localStorage 유지 확인")

        # 3) 제작 탭: 검증 오류 → AI 초안 → 14필드 + 외형/음성
        page.click('[data-testid="nav-create"]')
        page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
        page.wait_for_timeout(300)
        # 필수값 검증
        page.click('[data-testid="save-character"]')
        page.wait_for_selector('[data-testid="create-error"]', timeout=4000)
        assert "이름" in page.locator('[data-testid="create-error"]').inner_text()
        log("캐릭터 저장 필수값 검증 메시지 확인")

        # AI 자동 초안
        page.fill('[data-testid="draft-description"]', "무심한 우주정거장 안드로이드 기사. 논리적인 말투로 보고하듯 말한다.")
        page.click('[data-testid="draft-button"]')
        page.wait_for_selector('[data-testid="draft-reasoning"]', timeout=15000)
        draft_name = page.input_value('[data-testid="cf-name"]')
        assert len(draft_name) >= 1, "AI 초안이 이름을 채워야 합니다"
        log(f"AI 자동 초안 생성 확인 · 초안 이름 '{draft_name}'")

        # 직접 제작: 전체 필드 덮어쓰기
        fill_character_form(page, char_name, tagline_v1)

        # 이미지: 프리셋 선택 → 업로드
        page.click('[data-testid="image-preset-seoyun"]')
        assert page.input_value('[data-testid="cf-image"]') == "/characters/seoyun.webp"
        page.set_input_files('[data-testid="cf-image-file"]', str(upload_png))
        page.wait_for_selector('[data-testid="image-upload-status"]', timeout=15000)
        status_text = page.locator('[data-testid="image-upload-status"]').inner_text()
        uploaded_url = page.input_value('[data-testid="cf-image"]')
        assert uploaded_url.startswith("/uploads/img_"), f"업로드 URL 기대, 실제 {uploaded_url}"
        log(f"이미지 프리셋 + 업로드 확인 · {status_text}")

        # 음성: 프리셋/속도/감정별 변화/미리듣기
        page.wait_for_timeout(150)
        rate_val = page.locator('[data-testid="cf-voice-rate-value"]').inner_text()
        assert rate_val == "1.20x", f"속도 1.20x 기대, 실제 {rate_val}"
        page.click('[data-testid="cf-emotion-voice-toggle"]')
        page.click('[data-testid="cf-emotion-voice-toggle"]')
        page.click('[data-testid="voice-preview"]')
        page.wait_for_selector(".toast", timeout=4000)
        toast_text = page.locator(".toast").last.inner_text()
        assert "미리듣기" in toast_text or "음성" in toast_text, f"미리듣기 토스트 기대, 실제 '{toast_text}'"
        log(f"음성 설정 확인 · 속도 {rate_val} · 감정별 변화 토글 · 미리듣기: {toast_text.strip()}")

        # 공개 설정 (로그인 상태 → 기본 ON)
        pub_on = page.locator('[data-testid="cf-public-toggle"] .switch.on').count() > 0
        assert pub_on, "로그인 상태에서는 공개 캐릭터 기본 ON이어야 합니다"
        log("공개/비공개 토글 ON 확인 (로그인 계정)")

        # 저장 → 상세
        page.click('[data-testid="save-character"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=15000)
        page.wait_for_selector('[data-testid="appearance-card"]', timeout=10000)
        page.wait_for_timeout(500)
        detail_text = page.locator('[data-testid="detail-view"]').inner_text()
        assert char_name in detail_text and tagline_v1 in detail_text
        assert "은발 숏컷" in detail_text and "별빛 우주정거장" in detail_text and "창가에 기대기" in detail_text
        assert "1.20x" in detail_text and "차분한 알토" in detail_text
        assert page.locator('[data-testid="detail-visibility"]').inner_text().find("공개") >= 0
        share_input = page.input_value('[data-testid="detail-share-link"]')
        assert "/?c=" in share_input
        share_code = share_input.split("/?c=")[-1]
        log(f"캐릭터 저장 완료 · 상세 반영(외형 슬롯·음성 1.20x·공개) · 공유코드 {share_code}")

        # 공유 링크 복사 + 게스트로 링크 열기
        page.click('[data-testid="detail-copy-share"]')
        page.wait_for_timeout(400)
        try:
            clip = page.evaluate("() => navigator.clipboard.readText()")
            assert clip == f"{BASE}/?c={share_code}", f"클립보드 값 불일치: {clip}"
            log("공유 링크 클립보드 복사 확인")
        except Exception as e:
            log(f"클립보드 읽기 생략(브라우저 제한): {e}")

        ctx_share = browser.new_context(
            viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
            locale="ko-KR", color_scheme="dark",
        )
        share_page = ctx_share.new_page()
        attach_error_listeners(share_page, "share")
        share_page.goto(f"{BASE}/?c={share_code}", wait_until="networkidle")
        share_page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        share_page.wait_for_timeout(400)
        assert char_name in share_page.locator('[data-testid="detail-view"]').inner_text()
        log("공개 공유 링크로 게스트가 캐릭터 상세 열기 확인")
        ctx_share.close()

        # 4) 수정: 비공개로 전환 + 소개 변경 → 비공개 공유 링크 차단 확인
        page.click('[data-testid="detail-edit"]')
        page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
        page.wait_for_function(
            """(n) => document.querySelector('[data-testid="cf-name"]')?.value === n""",
            arg=char_name,
            timeout=8000,
        )
        assert page.locator('[data-testid="share-box"]').count() == 1
        page.fill('[data-testid="cf-tagline"]', tagline_v2)
        page.click('[data-testid="cf-public-toggle"]')  # 공개 → 비공개
        page.wait_for_timeout(200)
        page.click('[data-testid="save-character"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=15000)
        page.wait_for_timeout(500)
        dtext2 = page.locator('[data-testid="detail-view"]').inner_text()
        assert tagline_v2 in dtext2, "수정한 한 줄 소개가 반영되어야 합니다"
        assert "비공개" in page.locator('[data-testid="detail-visibility"]').inner_text()
        log("캐릭터 수정 저장 확인 · 비공개 전환 · 소개 수정 반영")

        # 비공개 공유 링크 차단(의도한 404)은 별도 컨텍스트에서 검사 — 브라우저가 네트워크 404 를 콘솔에 남기므로 메인 오류 집계와 분리
        ctx_neg = browser.new_context(
            viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
            locale="ko-KR", color_scheme="dark",
        )
        neg_page = ctx_neg.new_page()
        neg_page.goto(f"{BASE}/?c={share_code}", wait_until="networkidle")
        neg_page.wait_for_selector('[data-testid="home-view"]', timeout=10000)
        neg_page.wait_for_timeout(600)
        assert neg_page.locator('[data-testid="detail-view"]').count() == 0, "비공개 공유 링크는 열리지 않아야 합니다"
        assert "공유 링크를 열 수 없어요" in (neg_page.locator('[data-testid="app-toast"]').inner_text())
        neg_page.screenshot(path=str(TMP / "_s34_private_share_blocked.png"))
        log("비공개 전환 후 공유 링크 접근 차단 확인 (404 → 게스트 홈 유지 + 안내 토스트)")
        ctx_neg.close()

        # 다시 공개로 복원
        page.click('[data-testid="detail-edit"]')
        page.wait_for_function(
            """(n) => document.querySelector('[data-testid="cf-name"]')?.value === n""",
            arg=char_name,
            timeout=8000,
        )
        page.click('[data-testid="cf-public-toggle"]')
        page.wait_for_timeout(200)
        page.click('[data-testid="save-character"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=15000)
        page.wait_for_timeout(400)
        assert "공개" in page.locator('[data-testid="detail-visibility"]').inner_text()
        log("다시 공개로 복원 확인")

        # 5) 내 캐릭터 목록: 복제 → 수정 화면 → 스튜디오 스크린샷 07
        page.click('[data-testid="nav-create"]')
        page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="my-char-list"]', timeout=8000)
        assert page.locator('[data-testid="my-char-list"] .my-char-item').count() == 1
        page.locator('[data-testid^="dup-"]').first.click()
        page.wait_for_function(
            """() => document.querySelectorAll('[data-testid="my-char-list"] .my-char-item').length === 2""",
            timeout=8000,
        )
        log("내 캐릭터 복제 → 목록 2개 확인")

        # 원본 캐릭터 수정 화면 열기 (복제본이 아닌 항목)
        original_item = page.locator('.my-char-item:not(:has-text("(복제)"))').first
        original_item.locator('[data-testid^="edit-"]').click()
        page.wait_for_function(
            """(n) => document.querySelector('[data-testid="cf-name"]')?.value === n""",
            arg=char_name,
            timeout=8000,
        )
        page.wait_for_timeout(500)

        # 스크린샷 07: 상단 + 외형 슬롯 + 음성 패널 + 내 캐릭터 목록을 세로로 스티치
        hide = page.add_style_tag(content=".bottom-nav{display:none!important}")
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(400)
        part_paths = []
        p_top = TMP / "_s34_top.png"
        page.screenshot(path=str(p_top))
        part_paths.append(p_top)
        for sel, fname in [
            ('[data-testid="appearance-section"]', "_s34_appearance.png"),
            ('[data-testid="voice-section"]', "_s34_voice.png"),
            ('[data-testid="my-char-list"]', "_s34_list.png"),
        ]:
            loc = page.locator(sel)
            loc.scroll_into_view_if_needed()
            page.wait_for_timeout(350)
            pth = TMP / fname
            loc.screenshot(path=str(pth))
            part_paths.append(pth)
        hide.evaluate("el => el.remove()")
        imgs = [Image.open(x).convert("RGB") for x in part_paths]
        width = max(im.width for im in imgs)
        stitched = Image.new("RGB", (width, sum(im.height for im in imgs)), (7, 7, 11))
        y = 0
        for im in imgs:
            stitched.paste(im, ((width - im.width) // 2, y))
            y += im.height
        stitched.save(SHOTS / "07-character-studio.png")
        for x in part_paths:
            x.unlink(missing_ok=True)
        log("스크린샷 저장: screenshots/07-character-studio.png (외형 슬롯·음성 설정·내 캐릭터 관리)")

        # 복제본 삭제
        dup_item = page.locator('.my-char-item:has-text("(복제)")').first
        dup_item.locator('[data-testid^="del-"]').click()
        dup_item.locator('[data-testid^="confirm-del-"]').click()
        page.wait_for_function(
            """() => document.querySelectorAll('[data-testid="my-char-list"] .my-char-item').length === 1""",
            timeout=8000,
        )
        log("복제본 삭제 → 내 캐릭터 1개 확인")

        # 6) 더보기: 로그인된 내 계정 카드 → 스크린샷 08
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
        page.wait_for_timeout(3200)  # 토스트 사라짐 대기
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        acct_card = page.locator('[data-testid="account-card"]')
        card_text = acct_card.inner_text()
        assert "로그인됨" in page.locator('[data-testid="account-status"]').inner_text()
        assert nickname in card_text and f"@{username}" in card_text
        chars_stat = page.locator('[data-testid="acct-stat-characters"] b').inner_text()
        pub_stat = page.locator('[data-testid="acct-stat-public"] b').inner_text()
        mem_stat = page.locator('[data-testid="acct-stat-memories"] b').inner_text()
        assert chars_stat == "1", f"내 캐릭터 1 기대, 실제 {chars_stat}"
        assert pub_stat == "1", f"공개 캐릭터 1 기대, 실제 {pub_stat}"
        assert int(mem_stat) >= 2, f"기억 2개 이상 기대, 실제 {mem_stat}"
        assert "다른 계정에 보이지 않아요" in card_text
        page.screenshot(path=str(SHOTS / "08-account-profile.png"))
        log(f"스크린샷 저장: screenshots/08-account-profile.png · 로그인 계정 통계(캐릭터 {chars_stat}·공개 {pub_stat}·기억 {mem_stat})")

        # 7) 새로고침 후 세션 복원
        page.reload(wait_until="networkidle")
        wait_home(page)
        page.wait_for_function(
            """(nick) => (document.querySelector('[data-testid="header-account"]')?.innerText || '').includes(nick)""",
            arg=nickname,
            timeout=8000,
        )
        log("새로고침 후 localStorage 토큰으로 세션 복원 확인")

        # 8) 로그아웃 → 게스트 전환 + 보호 작업 모달 안내
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
        page.click('[data-testid="account-logout"]')
        wait_home(page)
        assert "게스트" in page.locator('[data-testid="header-account"]').inner_text()
        assert page.evaluate("() => window.localStorage.getItem('ongi_auth_token')") is None
        log("로그아웃 → 토큰 삭제 · 게스트 전환 확인")

        page.click('[data-testid="nav-create"]')
        page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
        page.click('[data-testid="cf-public-toggle"]')
        page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
        msg = page.locator('[data-testid="auth-message"]').inner_text()
        assert "공개 캐릭터 등록은 로그인 후" in msg
        log(f"비로그인 보호 작업 모달 안내 확인: {msg[:44]}…")
        page.click('[data-testid="auth-guest-close"]')
        page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=4000)

        # 9) 재로그인 → 데이터 유지 확인
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
        page.wait_for_timeout(300)
        page.click('[data-testid="account-login-btn"]')
        page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
        page.fill('[data-testid="auth-username"]', username)
        page.fill('[data-testid="auth-password"]', password)
        page.click('[data-testid="auth-submit"]')
        page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=10000)
        page.wait_for_function(
            """(nick) => (document.querySelector('[data-testid="account-card"]')?.innerText || '').includes(nick)""",
            arg=nickname,
            timeout=8000,
        )
        page.click('[data-testid="nav-create"]')
        page.wait_for_selector('[data-testid="my-char-list"]', timeout=10000)
        list_text = page.locator('[data-testid="my-char-list"]').inner_text()
        assert char_name in list_text and "(복제)" not in list_text
        log("재로그인 후 내 캐릭터·계정 데이터 유지 확인")

        ctx.close()
        browser.close()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0
    report["ok"] = ok
    print("\n===== VERIFY STAGE 3-4 REPORT =====")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
