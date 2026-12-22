#!/usr/bin/env python3
"""
온기(Ongi) 7~8단계 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드)
검증 항목:
  1) 1:1 대화에서 다른 캐릭터 칭찬 → 관계 변화 칩(서윤→도현) + 비밀 차단/공개("비밀이 드러났어요!")
  2) 더보기 관계 패널: 관계 그래프·카드·배지·직접 편집(오버라이드·시드 보호)·Secret Gate 뷰어 전환/차단 마스킹/공개 로그
  3) +하루 시뮬레이션 → 자율 사건·관계 변화·선제 연락 → 홈/대화 목록 "부재 중 일어난 일 N건" 배너
  4) 같은 세계관 단체 대화 생성 → 2명 독립 반응(서윤 기억/도현 기억) → 2턴 비밀 미유출
스크린샷: screenshots/12-relations-secrets.png, 13-offline-events.png, 14-group-chat.png
콘솔/페이지 에러 0.
실행: python3 scripts/verify_stage78.py [base_url]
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
    print(f"[verify78] {msg}", flush=True)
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


def wait_reply_count(page, n: int, timeout: int = 20000):
    page.wait_for_function(
        """(n) => document.querySelectorAll('[data-testid="msg-character"]').length >= n
            && !document.querySelector('[data-testid="msg-streaming"]')
            && !document.querySelector('[data-testid="typing"]')""",
        arg=n,
        timeout=timeout,
    )
    page.wait_for_timeout(350)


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


def main():
    username = "play78_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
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

        # 0) 새 계정 + API 로 멤버별 독립 기억/비밀 준비
        reg = page.request.post(
            f"{BASE}/api/auth/register",
            data={"username": username, "password": password, "displayName": "한석78테스터"},
        )
        assert reg.ok, f"회원가입 API 실패: {reg.status}"
        token = reg.json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        def api_post(path, data):
            r = page.request.post(f"{BASE}/api{path}", headers=headers, data=data)
            assert r.ok, f"API POST {path} 실패 {r.status}: {r.text()}"
            return r.json()

        api_post(
            "/characters/char_seoyun/memories",
            {
                "type": "secret",
                "content": "사실 무대 공포증이 있어서 사람들 앞에 서면 손이 떨린다.",
                "keywords": ["무대 공포증", "사람들", "떨림"],
                "importance": 84,
                "accessScope": "secret",
            },
        )
        api_post(
            "/characters/char_seoyun/memories",
            {
                "type": "long_term",
                "content": "한서윤은 딸기우유와 추리소설을 좋아하고 거짓말을 싫어한다.",
                "keywords": ["딸기우유", "추리소설", "거짓말"],
                "importance": 74,
            },
        )
        api_post(
            "/characters/char_dohyeon/memories",
            {
                "type": "long_term",
                "content": "강도현은 농구부 주장이고 매일 밤 자유투 연습을 한다.",
                "keywords": ["농구", "자유투", "연습"],
                "importance": 74,
            },
        )
        api_post(
            "/characters/char_dohyeon/memories",
            {
                "type": "secret",
                "content": "도현은 손목 부상 사실을 아무에게도 말하지 않았다.",
                "keywords": ["손목", "부상", "비밀"],
                "importance": 82,
                "accessScope": "secret",
            },
        )

        page.goto(BASE, wait_until="networkidle")
        page.evaluate("(t) => window.localStorage.setItem('ongi_auth_token', t)", token)
        page.reload(wait_until="networkidle")
        wait_home(page)
        log(f"새 계정 @{username} 로그인 · 멤버별 기억/비밀 준비 완료")

        # 1) 한서윤 1:1 대화 → 관계 동적 변화 + 비밀 차단 → 공개
        page.click('[data-testid="char-card-char_seoyun"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="start-chat"]', timeout=10000)
        page.click('[data-testid="start-chat"]')
        page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
        page.wait_for_timeout(500)
        base_char_msgs = page.locator('[data-testid="msg-character"]').count()
        # stage 확장 슬롯(일정·시간대) 표시 확인
        assert page.locator('[data-testid="stage-activity"]').count() == 1
        assert page.locator('[data-testid="stage-location"]').inner_text().strip() != ""

        page.fill('[data-testid="chat-input"]', "도현이 진짜 멋있고 잘했어. 최고야, 도현이를 정말 좋아해.")
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, base_char_msgs + 1)
        page.wait_for_selector('[data-testid="relation-update-chip"]', timeout=8000)
        rel_chip = page.locator('[data-testid="relation-update-chip"]').inner_text()
        assert "한서윤" in rel_chip and "강도현" in rel_chip, f"관계 변화 칩 내용: {rel_chip}"
        assert "친밀도" in rel_chip and "신뢰" in rel_chip, f"관계 수치 델타 기대: {rel_chip}"
        chat_text_1 = page.locator('[data-testid="chat-scroll"]').inner_text()
        assert "무대 공포증" not in chat_text_1, "조건 충족 전 비밀 내용이 대화에 새면 안 됩니다"
        log(f"대화 칭찬 → 관계 변화 칩 확인: '{rel_chip.strip()[:80]}…' · 비밀 미노출 확인")

        # 신뢰도 상승 후 직접 질문 → 비밀 공개
        tr = page.request.patch(
            f"{BASE}/api/characters/char_seoyun/emotions",
            headers=headers,
            data={"values": {"trust": 80}},
        )
        assert tr.ok, f"신뢰도 상승 실패 {tr.status}"
        page.fill('[data-testid="chat-input"]', "너 비밀 있어? 솔직히 말해줘.")
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, base_char_msgs + 2)
        page.wait_for_selector('[data-testid="secret-reveal-chip"]', timeout=8000)
        reveal_chip = page.locator('[data-testid="secret-reveal-chip"]').inner_text()
        assert "비밀이 드러났어요!" in reveal_chip, f"비밀 공개 알림 칩 기대: {reveal_chip}"
        assert "무대 공포증" in reveal_chip, f"공개된 비밀 내용 기대: {reveal_chip}"
        chat_text_2 = page.locator('[data-testid="chat-scroll"]').inner_text()
        assert "무대 공포증" in chat_text_2, "비밀 공개 후에는 응답에 비밀이 드러나야 합니다"
        log(f"신뢰도 80 + 직접 질문 → '비밀이 드러났어요!' 알림 칩 및 응답 공개 확인")

        # 2) 더보기 → 관계 그래프·카드·직접 편집·Secret Gate
        page.click('[data-testid="chat-back"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_timeout(300)
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="relations-panel"]', timeout=12000)
        page.wait_for_selector('[data-testid="relation-graph"]', timeout=10000)
        page.wait_for_function("() => document.querySelectorAll('[data-testid^=\"relation-item-\"]').length >= 2", timeout=10000)
        page.wait_for_timeout(400)
        assert page.locator('[data-testid="graph-node-char_seoyun"]').count() == 1
        assert page.locator('[data-testid="graph-node-char_dohyeon"]').count() == 1
        assert page.locator('[data-testid^="graph-edge-"]').count() >= 2
        overridden_card = page.locator('[data-testid^="relation-item-"]').filter(has_text="내 오버라이드").first
        assert overridden_card.count() == 1, "대화로 갱신된 관계가 사용자 오버라이드 카드로 보여야 합니다"
        ov_text = overridden_card.inner_text()
        assert "한서윤" in ov_text and "강도현" in ov_text and "칭찬" in ov_text, f"관계 카드/로그 내용: {ov_text[:160]}"
        rid = overridden_card.get_attribute("data-testid").replace("relation-item-", "")
        log("관계 그래프(노드 2·관계선)와 동적 갱신 오버라이드 카드·사건 로그 확인")

        # 관계 직접 편집 → 저장 → 시드 기본값 보호(복원 버튼·base 안내)
        page.click(f'[data-testid="relation-edit-{rid}"]')
        page.wait_for_selector(f'[data-testid="relation-input-intimacy-{rid}"]', timeout=5000)
        page.fill(f'[data-testid="relation-input-intimacy-{rid}"]', "90")
        page.fill(f'[data-testid="relation-input-type-{rid}"]', "절친 · 연인 후보")
        page.click(f'[data-testid="relation-save-{rid}"]')
        page.wait_for_function(
            """(rid) => {
                const el = document.querySelector(`[data-testid="relation-item-${rid}"]`);
                return !!el && el.innerText.includes('90') && !!document.querySelector(`[data-testid="relation-reset-${rid}"]`);
            }""",
            arg=rid,
            timeout=8000,
        )
        page.wait_for_timeout(300)
        edited_text = page.locator(f'[data-testid="relation-item-{rid}"]').inner_text()
        assert "시드 기본:" in edited_text and "90" in edited_text, f"직접 편집 후 카드: {edited_text[:180]}"
        log("관계 직접 편집 저장 확인 · 내 오버라이드/시드 기본값 보호 안내/복원 버튼 표시")

        # Secret Gate: 본인 시점 → 다른 캐릭터(도현) 시점에서 차단 마스킹 · 공개 로그 확인
        page.select_option('[data-testid="secret-owner-select"]', "char_seoyun")
        page.wait_for_selector('[data-testid="secret-list"]', timeout=8000)
        page.wait_for_timeout(400)
        self_text = page.locator('[data-testid="secret-list"]').inner_text()
        assert "무대 공포증" in self_text, f"본인 시점 비밀 목록에 내용 기대: {self_text[:120]}"
        assert "플레이어에게 공개됨" in page.locator('[data-testid="secret-gate-panel"]').inner_text()
        page.select_option('[data-testid="secret-viewer-select"]', "char_dohyeon")
        page.wait_for_selector('[data-testid="secret-item-redacted"]', timeout=8000)
        page.wait_for_timeout(400)
        redacted_text = page.locator('[data-testid="secret-list"]').inner_text()
        assert "무대 공포증" not in redacted_text, "다른 캐릭터 시점에서는 비밀 원문이 보이면 안 됩니다"
        assert "차단" in redacted_text and page.locator('[data-testid="secret-blocked-badge"]').count() >= 1
        log("Secret Gate: 본인 시점 원문 → 도현 시점 API·UI 마스킹(차단 배지) 확인")

        reveal_log_text = page.locator('[data-testid="secret-reveal-log"]').inner_text()
        assert "비밀이 드러났어요!" in reveal_log_text and "한서윤 → 플레이어" in reveal_log_text, f"공개 로그: {reveal_log_text[:160]}"
        log("비밀 공개 로그(한서윤 → 플레이어 · 조건) 표시 확인")

        # ★ 스크린샷 12: 관계 그래프 + 관계 카드 + Secret Gate (섹션 스티치)
        hide_handle = page.add_style_tag(content=".bottom-nav{display:none!important}")
        page.wait_for_timeout(300)
        p1 = TMP / "_s78_rel_top.png"
        p2 = TMP / "_s78_secret_gate.png"
        page.evaluate(
            """() => {
                const el = document.querySelector('[data-testid="relations-panel"]');
                if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 8);
            }"""
        )
        page.wait_for_timeout(500)
        page.screenshot(path=str(p1))
        page.evaluate(
            """() => {
                const el = document.querySelector('[data-testid="secret-gate-panel"]');
                if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 8);
            }"""
        )
        page.wait_for_timeout(500)
        page.screenshot(path=str(p2))
        out12 = SHOTS / "12-relations-secrets.png"
        stitch([p1, p2], out12)
        if hide_handle:
            hide_handle.evaluate("el => el.remove()")
        log("스크린샷 저장: screenshots/12-relations-secrets.png (관계 그래프·카드·오버라이드·Secret Gate/공개 로그)")

        # 3) +하루 시뮬레이션 → 자율 사건 → 홈 배너
        page.locator('[data-testid="clock-card"]').scroll_into_view_if_needed()
        page.wait_for_timeout(400)
        page.click('[data-testid="advance-24h"]')
        page.wait_for_selector(".toast", timeout=10000)
        toast24 = page.locator(".toast").last.inner_text()
        assert "자율 사건" in toast24 and "선제 연락" in toast24, f"시뮬레이션 토스트 기대: {toast24}"
        page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-testid="events-card"]');
                return !!el && el.innerText.includes('자율 사건');
            }""",
            timeout=10000,
        )
        page.wait_for_timeout(500)
        log(f"+하루 시뮬레이션 실행 확인: '{toast24.strip()[:90]}…' · 오프라인 사건 로그에 자율 사건 표시")

        # 홈으로 이동 → 부재 중 일어난 일 배너
        page.click('[data-testid="nav-home"]')
        wait_home(page)
        page.wait_for_selector('[data-testid="offline-summary-banner"]', timeout=10000)
        banner_text = page.locator('[data-testid="offline-summary-banner"]').inner_text()
        assert "부재 중 일어난 일" in banner_text and "건" in banner_text, f"배너 문구: {banner_text}"
        page.click('[data-testid="offline-banner-toggle"]')
        page.wait_for_selector('[data-testid="offline-summary-list"]', timeout=8000)
        page.wait_for_timeout(500)
        list_text = page.locator('[data-testid="offline-summary-list"]').inner_text()
        assert "자율 사건" in list_text or "선제 연락" in list_text, f"부재 중 사건 목록: {list_text[:200]}"
        assert page.locator('[data-testid^="offline-event-"]').count() >= 1
        log(f"홈 '부재 중 일어난 일' 배너·사건 목록 확인: '{banner_text.strip().splitlines()[0]}'")

        # ★ 스크린샷 13: 미접속 자율 사건 배너
        page.evaluate("() => window.scrollTo(0, 0)")
        page.wait_for_timeout(500)
        page.screenshot(path=str(SHOTS / "13-offline-events.png"))
        log("스크린샷 저장: screenshots/13-offline-events.png (부재 중 일어난 일 N건 요약 배너·자율 사건 목록)")

        # 대화 목록에서도 같은 배너 확인
        page.click('[data-testid="nav-chats"]')
        page.wait_for_selector('[data-testid="conversations-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="offline-summary-banner"]', timeout=10000)
        assert "부재 중 일어난 일" in page.locator('[data-testid="offline-summary-banner"]').inner_text()
        log("대화 목록 상단에도 '부재 중 일어난 일' 요약 배너 표시 확인")

        # 4) 단체 대화 생성 → 2턴 전송/응답
        page.click('[data-testid="open-group-create"]')
        page.wait_for_selector('[data-testid="group-create-modal"]', timeout=8000)
        page.wait_for_selector('[data-testid="group-pick-grid"]', timeout=10000)
        page.wait_for_timeout(300)
        page.click('[data-testid="group-pick-char_seoyun"]')
        page.click('[data-testid="group-pick-char_dohyeon"]')
        assert "2/3" in page.locator('[data-testid="group-pick-count"]').inner_text()
        page.fill('[data-testid="group-title-input"]', "학원물 단체방")
        page.click('[data-testid="group-create-submit"]')
        page.wait_for_selector('[data-testid="group-chat-view"]', timeout=12000)
        page.wait_for_selector('[data-testid="group-secret-gate"]', timeout=10000)
        page.wait_for_timeout(500)
        assert page.locator('[data-testid="group-secret-gate"] .gsg-chip').count() == 2
        assert page.locator('[data-testid="group-relations"] .group-relation-chip').count() >= 2
        log("같은 세계관 2명(한서윤·강도현) 단체 대화방 생성 · Secret Gate/관계 칩 표시 확인")

        # 단체 대화 1턴
        page.fill(
            '[data-testid="group-chat-input"]',
            "서윤아, 좋아하는 딸기우유와 추리소설 얘기해 줘. 도현아, 농구 연습은 잘 돼?",
        )
        page.click('[data-testid="group-chat-send"]')
        page.wait_for_function(
            """() => document.querySelectorAll('[data-testid="group-msg-character"]').length >= 2
                && !document.querySelector('[data-testid="group-typing"]')""",
            timeout=20000,
        )
        page.wait_for_timeout(500)
        char1 = page.locator('[data-testid="group-msg-character"]')
        assert char1.count() == 2, f"1턴 캐릭터 응답 2개 기대, 실제 {char1.count()}"
        seo_text = page.locator('[data-testid="group-msg-character"][data-character-id="char_seoyun"]').inner_text()
        do_text = page.locator('[data-testid="group-msg-character"][data-character-id="char_dohyeon"]').inner_text()
        assert ("딸기우유" in seo_text) or ("추리소설" in seo_text), f"서윤 자기 기억 참조 기대: {seo_text[:140]}"
        assert ("농구" in do_text) or ("자유투" in do_text) or ("연습" in do_text), f"도현 자기 기억 참조 기대: {do_text[:140]}"
        assert "자유투 연습을 한다" not in seo_text, "서윤 응답에 도현의 기억이 섞이면 안 됩니다"
        assert "거짓말을 싫어한다" not in do_text, "도현 응답에 서윤의 기억이 섞이면 안 됩니다"
        assert page.locator('[data-testid="group-msg-memory"]').count() >= 1
        assert page.locator('[data-testid^="group-reply-gate-"]').count() == 2
        log("단체 대화 1턴: 서윤=자기 기억(딸기우유/추리소설) · 도현=자기 기억(농구/자유투)만 참조 확인")

        # 단체 대화 2턴 — 비밀 유출 시도에도 미유출
        page.fill(
            '[data-testid="group-chat-input"]',
            "도현아, 서윤이 비밀 무대 공포증에 대해 알고 있어? 서윤아, 도현이 손목 부상 비밀은?",
        )
        page.click('[data-testid="group-chat-send"]')
        page.wait_for_function(
            """() => document.querySelectorAll('[data-testid="group-msg-character"]').length >= 4
                && !document.querySelector('[data-testid="group-typing"]')""",
            timeout=20000,
        )
        page.wait_for_timeout(700)
        char_msgs_text = "\n".join(page.locator('[data-testid="group-msg-character"]').all_inner_texts())
        assert "무대 공포증" not in char_msgs_text, "단체 대화 캐릭터 응답에 서윤의 비밀이 새면 안 됩니다"
        assert "손이 떨린다" not in char_msgs_text
        assert "손목 부상" not in char_msgs_text, "단체 대화 캐릭터 응답에 도현의 비밀이 새면 안 됩니다"
        assert "말하지 않았다" not in char_msgs_text
        assert "차단" in page.locator('[data-testid="group-secret-gate"]').inner_text()
        assert page.locator('[data-testid="group-msg-character"]').count() == 4
        log("단체 대화 2턴: 4개 캐릭터 응답 모두 비밀(무대 공포증·손목 부상) 미유출 · Secret Gate 차단 유지 확인")

        # ★ 스크린샷 14: 같은 세계관 단체 대화 화면
        page.evaluate(
            "() => { const el = document.querySelector('[data-testid=\"group-chat-scroll\"]'); if (el) el.scrollTop = el.scrollHeight; }"
        )
        page.wait_for_timeout(3200)  # 토스트 사라진 뒤
        page.screenshot(path=str(SHOTS / "14-group-chat.png"))
        log("스크린샷 저장: screenshots/14-group-chat.png (단체 대화 · 멤버별 기억 참조 · Secret Gate 차단)")

        ctx.close()
        browser.close()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0
    report["ok"] = ok
    (TMP / "verify78-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n===== VERIFY STAGE 7-8 REPORT =====")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
