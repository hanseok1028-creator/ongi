#!/usr/bin/env python3
"""
온기(Ongi) 5~6단계 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드)
검증 항목: 대화 모드 전환 · 리치 렌더링(행동/대사/속마음) · 감정 델타 뱃지 · 응답 길이/말투 토글 ·
            SSE 타이핑 효과 · 재응답 · 지금 요약하기 · 기억 타임라인 · 원본 대화 점프 ·
            기억 충돌 검토/해결 · 콘솔/페이지 에러 0
전제: 서버가 BASE 에서 web/dist 를 함께 서빙 중이어야 한다.
실행: python3 scripts/verify_stage56.py [base_url]
"""
import json
import random
import string
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"
ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
TMP = ROOT / ".tmp-test"
TMP.mkdir(exist_ok=True)

report = {"base": BASE, "steps": [], "console_errors": [], "page_errors": [], "ok": False}


def log(msg: str):
    print(f"[verify56] {msg}", flush=True)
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


def main():
    username = "play56_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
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

        # 0) 새 테스트 계정 생성 → localStorage 토큰 주입 (깨끗한 격리 상태)
        reg = page.request.post(
            f"{BASE}/api/auth/register",
            data={"username": username, "password": password, "displayName": "한석56테스터"},
        )
        assert reg.ok, f"회원가입 API 실패: {reg.status}"
        token = reg.json()["token"]
        page.goto(BASE, wait_until="networkidle")
        page.evaluate("(t) => window.localStorage.setItem('ongi_auth_token', t)", token)
        page.reload(wait_until="networkidle")
        wait_home(page)
        log(f"새 계정 @{username} 로그인 상태로 홈 로드")

        # 1) 한서윤 상세 → 대화 시작
        page.click('[data-testid="char-card-char_seoyun"]')
        page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="start-chat"]', timeout=10000)
        page.wait_for_timeout(300)
        page.click('[data-testid="start-chat"]')
        page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
        page.wait_for_timeout(600)
        assert page.locator('[data-testid="chat-mode-switch"]').count() == 1
        assert page.locator('[data-testid="stage-slots"]').count() == 1
        log("대화 화면 로드 · 모드 스위치·표정/장소 슬롯 표시 확인")

        # 2) 대화 모드 전환 (자유→스토리→역할극) + 길이/말투 토글
        for mode in ["free", "story", "roleplay"]:
            page.click(f'[data-testid="mode-{mode}"]')
            page.wait_for_selector(f'[data-testid="mode-{mode}"].active', timeout=3000)
            page.wait_for_timeout(350)
        log("대화 모드 전환 확인: 자유 대화 → 스토리 → 자유 역할극")

        page.click('[data-testid="len-short"]')
        page.wait_for_selector('[data-testid="len-short"].active', timeout=3000)
        page.wait_for_timeout(250)
        page.click('[data-testid="len-long"]')
        page.wait_for_selector('[data-testid="len-long"].active', timeout=3000)
        page.wait_for_timeout(300)
        page.click('[data-testid="form-polite"]')
        page.wait_for_selector('[data-testid="form-polite"].active', timeout=3000)
        page.wait_for_timeout(300)
        page.click('[data-testid="form-auto"]')
        page.wait_for_selector('[data-testid="form-auto"].active', timeout=3000)
        page.wait_for_timeout(350)
        assert "ON" in page.locator('[data-testid="typing-effect-toggle"]').inner_text()
        log("응답 길이(짧게→길게)·말투(존댓말→자동) 토글 · 타이핑 효과 ON 확인")

        # 3) 입력 칩 (*행동 묘사* / "대사" / (속마음)) 동작
        page.click('[data-testid="chip-action"]')
        v1 = page.input_value('[data-testid="chat-input"]')
        assert "*행동 묘사*" in v1, f"행동 칩 입력 기대, 실제 '{v1}'"
        page.fill('[data-testid="chat-input"]', "")
        page.click('[data-testid="chip-thought"]')
        v2 = page.input_value('[data-testid="chat-input"]')
        assert "(속마음)" in v2, f"속마음 칩 입력 기대, 실제 '{v2}'"
        page.fill('[data-testid="chat-input"]', "")
        page.click('[data-testid="chip-dialogue"]')
        v3 = page.input_value('[data-testid="chat-input"]')
        assert '"대사"' in v3, f"대사 칩 입력 기대, 실제 '{v3}'"
        page.fill('[data-testid="chat-input"]', "")
        log("*행동 묘사* / (속마음) / \"대사\" 입력 칩 동작 확인")

        # 4) 역할극 + 긴 응답 메시지 전송 (SSE 타이핑 스트리밍)
        page.fill(
            '[data-testid="chat-input"]',
            "*웃으며 손을 흔들며* 고마워! 너를 정말 좋아해. 오늘 함께 있어줘서 설레.",
        )
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, 2)
        chat_text = page.locator('[data-testid="chat-scroll"]').inner_text()
        assert "역할극" in page.locator('[data-testid="chat-mode-switch"] .mode-btn.active').inner_text()
        # 감정 실시간 변화 뱃지
        badges = page.locator('[data-testid="emotion-delta-badge"]')
        assert badges.count() >= 1, "감정 변화 뱃지가 보여야 합니다"
        badge_text = badges.last.inner_text()
        assert ("+" in badge_text) and any(k in badge_text for k in ["호감", "설렘", "기쁨", "신뢰"]), f"감정 델타 뱃지 내용: {badge_text}"
        # 리치 렌더링: 행동 묘사 + 속마음
        last_char = page.locator('[data-testid="msg-character"]').last
        assert last_char.locator(".action-text").count() >= 1, "행동 묘사 렌더링 기대"
        assert last_char.locator(".thought-text").count() >= 1, "속마음(thought) 렌더링 기대"
        # 모드별 선택지 (역할극)
        choice_labels = page.locator('[data-testid="choices-row"] .choice-chip').all_inner_texts()
        assert len(choice_labels) == 3 and any(
            k in " ".join(choice_labels) for k in ["한 걸음 다가간다", "장난스럽게 떠본다", "솔직한 속마음을 털어놓는다"]
        ), f"역할극 선택지 기대, 실제 {choice_labels}"
        # 표정·장소 슬롯
        assert page.locator('[data-testid="stage-expression"]').inner_text().strip() != ""
        assert "📍" in page.locator('[data-testid="stage-location"]').inner_text()
        log(
            f"역할극 응답 수신 · 감정 뱃지 '{badge_text.strip()}' · 속마음/행동 리치 렌더 · "
            f"표정 '{page.locator('[data-testid=\"stage-expression\"]').inner_text().strip()}' · "
            f"선택지 {len(choice_labels)}개"
        )

        # ★ 스크린샷 09: 대화 모드 · 감정 변화 배지 · 역할극 리치 버블
        page.evaluate(
            "() => { const el = document.querySelector('[data-testid=\"chat-scroll\"]'); if (el) el.scrollTop = el.scrollHeight; }"
        )
        page.wait_for_timeout(500)
        page.screenshot(path=str(SHOTS / "09-chat-modes-emotion.png"))
        log("스크린샷 저장: screenshots/09-chat-modes-emotion.png (모드 전환·표정/장소 슬롯·감정 델타 뱃지·리치 버블)")

        # 5) 이름 충돌 유발 메시지 2턴
        page.fill('[data-testid="chat-input"]', "내 이름은 민수야.")
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, 3)
        page.fill('[data-testid="chat-input"]', "내 이름은 지민이야.")
        page.click('[data-testid="chat-send"]')
        wait_reply_count(page, 4)
        log("이름 충돌 유발 메시지 2턴 전송 완료 (민수 → 지민)")

        # 6) 재응답(다시 생성)
        regen_btn = page.locator('[data-testid^="regen-"]').last
        old_testid = regen_btn.get_attribute("data-testid")
        old_msg_id = old_testid.replace("regen-", "")
        regen_btn.click()
        page.wait_for_function(
            """(oldId) => !document.querySelector(`[data-testid="regen-${oldId}"]`)
                && !!document.querySelector('[data-testid^="regen-"]')
                && !document.querySelector('[data-testid="typing"]')""",
            arg=old_msg_id,
            timeout=20000,
        )
        page.wait_for_timeout(400)
        new_testid = page.locator('[data-testid^="regen-"]').last.get_attribute("data-testid")
        assert new_testid != old_testid, "재응답 후 새 메시지 id 가 생성되어야 합니다"
        assert page.locator('[data-testid="msg-character"]').count() == 4, "재응답은 메시지 수를 늘리지 않아야 합니다"
        log(f"다시 생성(재응답) 확인 · 메시지 id 교체 {old_msg_id[:10]}… → {new_testid.replace('regen-', '')[:10]}… · 메시지 수 유지")

        # 7) 지금 요약하기
        page.click('[data-testid="chat-summarize"]')
        page.wait_for_selector('[data-testid="summary-sheet"]', timeout=15000)
        page.wait_for_selector('[data-testid="summary-content"]', timeout=5000)
        summary_text = page.locator('[data-testid="summary-content"]').inner_text()
        assert len(summary_text.strip()) > 10, f"요약 내용이 비어 있습니다: '{summary_text}'"
        log(f"지금 요약하기 확인 · 요약문 '{summary_text.strip()[:48]}…'")
        page.click('[data-testid="summary-close"]')
        page.wait_for_selector('[data-testid="summary-sheet"]', state="detached", timeout=4000)
        page.wait_for_timeout(400)

        # 8) 기억 관리 → 타임라인 탭
        page.click('[data-testid="chat-memory-btn"]')
        page.wait_for_selector('[data-testid="memory-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="memory-tabs"]', timeout=10000)
        page.wait_for_timeout(500)
        page.click('[data-testid="memory-tab-timeline"]')
        page.wait_for_selector('[data-testid="memory-timeline"]', timeout=10000)
        page.wait_for_function("() => document.querySelectorAll('.timeline-item').length > 0", timeout=10000)
        page.wait_for_timeout(500)
        tl_groups = page.locator(".timeline-group").count()
        tl_items = page.locator(".timeline-item").count()
        tl_summary = page.locator('.timeline-item[data-timeline-kind="summary"]').count()
        jump_btns = page.locator('[data-testid^="timeline-jump-"]').count()
        assert tl_groups >= 1, "타임라인 날짜 그룹이 1개 이상이어야 합니다"
        assert tl_items >= 3, f"타임라인 항목 3개 이상 기대, 실제 {tl_items}"
        assert tl_summary >= 1, "대화 요약 항목이 타임라인에 보여야 합니다"
        assert jump_btns >= 1, "원본 대화 점프 버튼이 1개 이상 있어야 합니다"
        log(f"기억 타임라인 확인 · 날짜 그룹 {tl_groups}개 · 항목 {tl_items}개(요약 {tl_summary}개) · 원본 점프 버튼 {jump_btns}개")

        # ★ 스크린샷 10: 기억 타임라인 뷰
        page.locator('[data-testid="memory-tabs"]').scroll_into_view_if_needed()
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "10-memory-timeline.png"))
        log("스크린샷 저장: screenshots/10-memory-timeline.png (날짜 그룹 타임라인 · 대화 요약 · 원본 점프)")

        # 타임라인 → 원본 대화 메시지 점프 (sourceMessageId 가 있는 '원본 대화 메시지로 점프' 버튼 선택)
        memory_jump = page.locator(
            '[data-testid="memory-timeline"] button.tl-jump', has_text="원본 대화 메시지로 점프"
        ).first
        memory_jump.click()
        page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
        page.wait_for_selector(".focus-highlight", timeout=8000)
        log("타임라인 원본 대화 메시지 점프 확인 (채팅 화면 + 원본 메시지 강조)")
        page.wait_for_timeout(500)
        page.click('[data-testid="chat-back"]')
        page.wait_for_selector('[data-testid="memory-view"]', timeout=10000)
        page.wait_for_timeout(400)

        # 9) 충돌 검토 탭 → 3가지 해결 버튼 확인 → 병합 실행
        page.click('[data-testid="memory-tab-conflicts"]')
        page.wait_for_selector('[data-testid="memory-conflicts"]', timeout=10000)
        page.wait_for_function("() => document.querySelectorAll('.conflict-card').length > 0", timeout=10000)
        page.wait_for_timeout(500)
        card = page.locator(".conflict-card.open").first
        card_id = card.locator('[data-testid^="conflict-card-"]').count()
        assert page.locator('[data-testid^="conflict-keep-old-"]').count() >= 1
        assert page.locator('[data-testid^="conflict-replace-"]').count() >= 1
        assert page.locator('[data-testid^="conflict-merge-"]').count() >= 1
        pair_text = card.inner_text()
        assert "민수" in pair_text and "지민" in pair_text, f"충돌 카드에 기존/새 기억이 보여야 합니다: {pair_text[:120]}"
        log(f"기억 충돌 검토 화면 확인 · 열린 충돌 {page.locator('.conflict-card.open').count()}개 · 기존 유지/교체/병합 버튼 표시")

        # ★ 스크린샷 11: 기억 충돌 검토/해결 화면
        page.locator('[data-testid="memory-tabs"]').scroll_into_view_if_needed()
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "11-memory-conflicts.png"))
        log("스크린샷 저장: screenshots/11-memory-conflicts.png (기존 vs 새 기억 · 3종 해결 버튼)")

        # 병합 실행
        merge_btn = page.locator('[data-testid^="conflict-merge-"]').first
        merge_btn.click()
        page.wait_for_selector(".toast", timeout=8000)
        toast = page.locator(".toast").last.inner_text()
        assert "합쳐" in toast or "병합" in toast or "유지" in toast, f"병합 결과 토스트 기대, 실제 '{toast}'"
        page.wait_for_selector('[data-testid="conflict-empty"]', timeout=10000)
        log(f"충돌 해결(둘 다 유지·병합) 실행 확인 · 토스트 '{toast.strip()}' · 검토 대기 목록 비움")

        # 병합된 기억이 목록에 반영됐는지 확인
        page.click('[data-testid="memory-tab-list"]')
        page.wait_for_selector('[data-testid="memory-list"]', timeout=10000)
        page.wait_for_timeout(600)
        list_text = page.locator('[data-testid="memory-list"]').inner_text()
        assert "민수" in list_text and "지민" in list_text, "병합된 기억 내용이 목록에 보여야 합니다"
        log("병합된 기억(민수 + 지민)이 기억 목록에 반영된 것 확인")

        # 10) 하이브리드 검색 UI (검색 모드 배지 + score breakdown)
        page.fill('[data-testid="memory-search"]', "민수")
        page.wait_for_timeout(1100)
        assert page.locator('[data-testid="pipeline-box"]').count() == 1
        assert page.locator('[data-testid="retrieval-mode-badge"]').inner_text() == "hybrid"
        assert page.locator('[data-testid="score-breakdown-list"]').count() == 1
        log("하이브리드 검색 UI 확인 · retrieval_mode=hybrid · score breakdown 표시")

        ctx.close()
        browser.close()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0
    report["ok"] = ok
    print("\n===== VERIFY STAGE 5-6 REPORT =====")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
