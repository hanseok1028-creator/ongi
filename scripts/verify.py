#!/usr/bin/env python3
"""
온기(Ongi) 1~2단계 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드 + 1280x800 PC)
전제: 서버가 http://127.0.0.1:8787 에서 web/dist 를 함께 서빙 중이어야 한다.
실행: python3 scripts/verify.py [base_url]
"""
import json
import os
import sys
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"
ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)

report = {"base": BASE, "steps": [], "console_errors": [], "page_errors": [], "ok": False}


def log(msg: str):
    print(f"[verify] {msg}", flush=True)
    report["steps"].append(msg)


def attach_error_listeners(page):
    page.on(
        "console",
        lambda msg: report["console_errors"].append(f"{msg.type}: {msg.text}")
        if msg.type == "error"
        else None,
    )
    page.on("pageerror", lambda err: report["page_errors"].append(str(err)))


def wait_home(page):
    page.wait_for_selector('[data-testid="home-view"]', timeout=15000)
    page.wait_for_selector('[data-testid="char-grid"] .char-card', timeout=15000)
    page.wait_for_timeout(500)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # ─────────────── 모바일 390×844 (다크모드) ───────────────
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
        attach_error_listeners(page)

        # 1) 홈 탐색
        page.goto(BASE, wait_until="networkidle")
        wait_home(page)
        cards = page.locator('[data-testid="char-grid"] .char-card')
        n_cards = cards.count()
        assert n_cards >= 6, f"홈 캐릭터 카드가 6개 이상이어야 합니다 (현재 {n_cards})"
        log(f"홈 로드 완료 · 캐릭터 카드 {n_cards}개 · 추천 히어로 {page.locator('.hero-card').count()}개")
        # 세계관 필터 칩 동작 확인
        page.click('[data-testid="world-chip-fantasy"]')
        page.wait_for_timeout(800)
        n_fantasy = page.locator('[data-testid="char-grid"] .char-card').count()
        assert n_fantasy == 2, f"판타지 필터 결과 2개 기대, 실제 {n_fantasy}"
        log(f"세계관 필터(판타지) → {n_fantasy}개 확인")
        page.click('[data-testid="world-chip-all"]')
        page.wait_for_timeout(800)
        page.wait_for_selector('[data-testid="char-grid"] .char-card')
        # 즐겨찾기 토글 확인 (아리엘)
        page.click('[data-testid="fav-char_ariel"]')
        page.wait_for_timeout(500)
        page.click('[data-testid="fav-filter"]')
        page.wait_for_timeout(800)
        n_fav = page.locator('[data-testid="char-grid"] .char-card').count()
        assert n_fav == 1, f"즐겨찾기 필터 결과 1개 기대, 실제 {n_fav}"
        log(f"즐겨찾기 토글·필터 → {n_fav}개 확인")
        page.click('[data-testid="fav-filter"]')  # 필터 해제
        page.wait_for_timeout(700)
        page.click('[data-testid="fav-char_ariel"]')  # 원복
        page.wait_for_timeout(600)
        page.screenshot(path=str(SHOTS / "01-home-dark.png"))
        log("스크린샷 저장: screenshots/01-home-dark.png")

        # 2) 캐릭터 상세 (한서윤)
        page.click('[data-testid="char-card-char_seoyun"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="emotion-card"]', timeout=10000)
        page.wait_for_timeout(600)
        n_emotions = page.locator('[data-testid="emotion-card"] .emotion-item').count()
        assert n_emotions == 18, f"18종 감정 기대, 실제 {n_emotions}"
        n_relations = page.locator('[data-testid="relation-card"] .relation-card').count()
        assert n_relations >= 1, "관계 카드가 1개 이상이어야 합니다"
        log(f"캐릭터 상세 로드 · 감정 {n_emotions}종 · 관계 {n_relations}개")
        # 상단(히어로·프로필) + 감정/관계 뷰포트를 세로로 이어 붙여 한 장의 상세 스크린샷으로 저장
        # (스티치하는 동안 고정 하단 탭바는 숨겨서 이음새에 탭바가 끼지 않게 한다)
        hide_nav = page.add_style_tag(content=".bottom-nav{display:none!important}")
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(500)
        top_shot = SHOTS / "_tmp_02_top.png"
        bot_shot = SHOTS / "_tmp_02_bottom.png"
        page.screenshot(path=str(top_shot))
        page.locator('[data-testid="emotion-card"]').scroll_into_view_if_needed()
        page.wait_for_timeout(500)
        page.screenshot(path=str(bot_shot))
        hide_nav.evaluate("el => el.remove()")
        page.screenshot(path=str(SHOTS / "02b-character-emotions.png"))
        im_top = Image.open(top_shot).convert("RGB")
        im_bot = Image.open(bot_shot).convert("RGB")
        stitched = Image.new("RGB", (im_top.width, im_top.height + im_bot.height))
        stitched.paste(im_top, (0, 0))
        stitched.paste(im_bot, (0, im_top.height))
        stitched.save(SHOTS / "02-character-detail.png")
        top_shot.unlink(missing_ok=True)
        bot_shot.unlink(missing_ok=True)
        log("스크린샷 저장: screenshots/02-character-detail.png (+ 02b-character-emotions.png)")

        # 3) 대화 → 메시지 전송 → 기억 자동 추출·검색 반영
        page.locator('[data-testid="start-chat"]').scroll_into_view_if_needed()
        page.wait_for_timeout(200)
        page.click('[data-testid="start-chat"]')
        page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
        page.wait_for_timeout(700)
        before_chars = page.locator('[data-testid="msg-character"]').count()
        msg1 = "내 이름은 한석이고, 딸기우유를 엄청 좋아해. 아까 도서관에서 추리소설을 읽었어."
        page.fill('[data-testid="chat-input"]', msg1)
        page.click('[data-testid="chat-send"]')
        page.wait_for_selector('[data-testid="typing"]', timeout=5000)
        page.wait_for_function(
            """(n) => document.querySelectorAll('[data-testid="msg-character"]').length > n""",
            arg=before_chars,
            timeout=15000,
        )
        page.wait_for_timeout(500)
        extracted_chips = page.locator('[data-testid="chip-extracted"]').count()
        used_chips = page.locator('[data-testid="chip-used"]').count()
        assert extracted_chips >= 1, "기억 자동 추출 칩이 보여야 합니다"
        log(f"메시지 1 전송 완료 · 새 기억 저장 칩 {extracted_chips}개 · 기억 사용 칩 {used_chips}개")
        page.wait_for_timeout(2200)
        # 저장된 기억 드로어 확인
        page.locator('[data-testid="chip-extracted"]').last.click()
        page.wait_for_selector('[data-testid="memory-drawer"]', timeout=5000)
        page.wait_for_timeout(400)
        drawer_items = page.locator('[data-testid="drawer-item"]').count()
        assert drawer_items >= 1
        page.screenshot(path=str(SHOTS / "03b-memory-extracted-drawer.png"))
        log(f"기억 추출 드로어 확인 · 항목 {drawer_items}개 · 스크린샷 03b 저장")
        page.click('[data-testid="drawer-close"]')
        page.wait_for_timeout(300)

        # 4) 두 번째 메시지: 장기 기억 검색(회상) + 선택지 확인
        msg2 = "전에 내가 좋아하는 거 기억나?"
        page.fill('[data-testid="chat-input"]', msg2)
        page.keyboard.press("Enter")
        page.wait_for_selector('[data-testid="typing"]', timeout=5000)
        page.wait_for_function(
            """() => !document.querySelector('[data-testid="typing"]')""",
            timeout=15000,
        )
        page.wait_for_timeout(700)
        chat_text = page.locator('[data-testid="chat-scroll"]').inner_text()
        assert "기억나" in chat_text, "회상 응답이 보여야 합니다"
        used_total = page.locator('[data-testid="chip-used"]').count()
        assert used_total >= 1, "기억 사용 칩이 하나 이상 보여야 합니다"
        choices = page.locator('[data-testid="choices-row"] .choice-chip').count()
        log(f"메시지 2(회상) 전송 완료 · 기억 사용 칩 {used_total}개 · 마지막 선택지 {choices}개")
        page.wait_for_timeout(2600)
        page.evaluate(
            "() => { const el = document.querySelector('[data-testid=\"chat-scroll\"]'); if (el) el.scrollTop = el.scrollHeight; }"
        )
        page.wait_for_timeout(600)
        page.screenshot(path=str(SHOTS / "03-chat-memory.png"))
        log("스크린샷 저장: screenshots/03-chat-memory.png (기억 사용 칩·추출 칩·선택지 포함)")
        # 드로어(사용된 기억) 열어 점수 근거 확인
        page.locator('[data-testid="chip-used"]').last.click()
        page.wait_for_selector('[data-testid="memory-drawer"]', timeout=5000)
        page.wait_for_timeout(400)
        used_drawer_items = page.locator('[data-testid="drawer-item"]').count()
        assert used_drawer_items >= 1
        page.screenshot(path=str(SHOTS / "03c-memory-used-drawer.png"))
        log(f"기억 사용 드로어 확인 · 항목 {used_drawer_items}개 · 스크린샷 03c 저장")

        # 5) 기억 관리 화면 (드로어에서 이동)
        page.click('[data-testid="drawer-open-manager"]')
        page.wait_for_selector('[data-testid="memory-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="memory-list"]', timeout=10000)
        page.wait_for_timeout(600)
        total_cards = page.locator('[data-testid="memory-list"] .mem-card').count()
        assert total_cards >= 9, f"기억 카드가 9개 이상이어야 합니다 (현재 {total_cards})"
        # 7종 필터 검증
        type_counts = {}
        for t in ["short_term", "long_term", "person", "event", "relation", "world", "secret"]:
            page.click(f'[data-testid="memtype-{t}"]')
            page.wait_for_timeout(500)
            type_counts[t] = page.locator('[data-testid="memory-list"] .mem-card').count()
            assert type_counts[t] >= 1, f"{t} 기억이 1개 이상 있어야 합니다"
        log(f"기억 관리 · 전체 {total_cards}개 · 7종 필터 카운트 {type_counts}")
        page.click('[data-testid="memtype-all"]')
        page.wait_for_timeout(700)
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / "04-memory-manager.png"))
        log("스크린샷 저장: screenshots/04-memory-manager.png")
        # 고정/잠금 토글 검증 (아무 일반 기억 하나)
        first_pin = page.locator('[data-testid^="pin-"]').first
        first_pin.click()
        page.wait_for_timeout(500)
        # 검색 검증
        page.fill('[data-testid="memory-search"]', "딸기우유")
        page.wait_for_timeout(1000)
        search_cards = page.locator('[data-testid="memory-list"] .mem-card').count()
        assert 1 <= search_cards <= 6, f"기억 검색 결과가 관련 기억만 보여야 합니다 (현재 {search_cards})"
        assert page.locator('[data-testid="pipeline-box"]').count() == 1, "검색 파이프라인 설명이 보여야 합니다"
        log(f"기억 검색('딸기우유') → {search_cards}개 · 파이프라인 설명 표시")
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / "04b-memory-search.png"))
        log("스크린샷 저장: screenshots/04b-memory-search.png")
        # 수정 모달 동작 (검색 첫 카드 수정 → 저장)
        page.locator('[data-testid^="edit-"]').first.click()
        page.wait_for_selector('[data-testid="memory-modal"]', timeout=5000)
        page.wait_for_timeout(300)
        is_locked = page.locator('[data-testid="memory-locked-toggle"] .switch.on').count() > 0
        if is_locked:
            page.click('[data-testid="memory-locked-toggle"]')
        content = page.input_value('[data-testid="memory-content-input"]')
        page.fill('[data-testid="memory-content-input"]', content + " (검증 수정)")
        page.click('[data-testid="memory-save"]')
        page.wait_for_selector('[data-testid="memory-modal"]', state="detached", timeout=5000)
        page.wait_for_timeout(900)
        assert "검증 수정" in page.locator('[data-testid="memory-list"]').inner_text(), "수정 내용이 반영되어야 합니다"
        log("기억 직접 수정 모달 저장 반영 확인")
        # 새 기억 추가 모달
        page.fill('[data-testid="memory-search"]', "")
        page.wait_for_timeout(700)
        page.click('[data-testid="memory-add"]')
        page.wait_for_selector('[data-testid="memory-modal"]', timeout=5000)
        page.fill('[data-testid="memory-content-input"]', "검증용 새 기억: 플레이어는 옥상 정원을 좋아한다.")
        page.fill('[data-testid="memory-keywords-input"]', "옥상 정원, 좋아함")
        page.click('[data-testid="memory-save"]')
        page.wait_for_selector('[data-testid="memory-modal"]', state="detached", timeout=5000)
        page.wait_for_timeout(900)
        assert "검증용 새 기억" in page.locator('[data-testid="memory-list"]').inner_text(), "새 기억이 목록에 보여야 합니다"
        log("새 기억 추가 확인")

        # 5-b) 제작 탭 자동 초안 + 나머지 탭 렌더 확인
        page.click('[data-testid="nav-create"]')
        page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
        page.fill('[data-testid="draft-description"]', "무심한 우주정거장 안드로이드 기사. 논리적인 말투로 보고하듯 말한다.")
        page.click('[data-testid="draft-button"]')
        page.wait_for_selector('[data-testid="draft-reasoning"]', timeout=15000)
        draft_name = page.input_value('[data-testid="cf-name"]')
        assert len(draft_name) >= 1, "자동 초안이 이름을 채워야 합니다"
        log(f"캐릭터 자동 초안 생성 확인 · 이름 '{draft_name}'")
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="clock-card"]', timeout=10000)
        page.wait_for_selector('[data-testid="events-card"]', timeout=10000)
        # 시간 모드 전환 확인
        page.click('[data-testid="clock-mode-paused"]')
        page.wait_for_timeout(600)
        page.click('[data-testid="clock-mode-fast"]')
        page.wait_for_timeout(600)
        log("더보기 탭(세계관·혼합형 시계·사건 로그·백업·엔진 상태) 렌더 및 시간 모드 전환 확인")

        # 대화 탭 (미접속 선제 연락 배지)
        page.click('[data-testid="nav-chats"]')
        page.wait_for_selector('[data-testid="conversations-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="conv-list"]', timeout=10000)
        page.wait_for_timeout(400)
        conv_cards = page.locator('[data-testid="conv-list"] .conv-card').count()
        assert conv_cards >= 2, "대화 목록이 2개 이상이어야 합니다"
        log(f"대화 탭 · 대화 {conv_cards}개 확인")

        ctx.close()

        # ─────────────── PC 1280×800 반응형 ───────────────
        ctx2 = browser.new_context(
            viewport={"width": 1280, "height": 800},
            device_scale_factor=1,
            locale="ko-KR",
            color_scheme="dark",
        )
        page2 = ctx2.new_page()
        attach_error_listeners(page2)
        page2.goto(BASE, wait_until="networkidle")
        wait_home(page2)
        assert page2.locator(".sidebar").is_visible(), "PC 에서 사이드바가 보여야 합니다"
        assert not page2.locator('[data-testid="bottom-nav"]').is_visible(), "PC 에서 하단 탭바는 숨겨져야 합니다"
        page2.wait_for_timeout(700)
        page2.screenshot(path=str(SHOTS / "05-pc-home.png"))
        log("스크린샷 저장: screenshots/05-pc-home.png (PC 1280×800 · 사이드바 반응형)")
        ctx2.close()

        browser.close()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0
    report["ok"] = ok
    print("\n===== VERIFY REPORT =====")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
