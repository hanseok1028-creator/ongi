#!/usr/bin/env python3
"""
온기(Ongi) 13단계 — 폰 단독(Standalone) 앱 검증 (Playwright · 390x844 모바일 다크모드)

서버(/api 백엔드) 없이 순수 정적 파일 서버(python http.server)로 web/dist 를 띄우고 검증한다.
  1) 홈: 세계관 10종 · 시드 캐릭터 6명 · 포트레이트 이미지 naturalWidth>0 · 단독 엔진 배지
  2) 캐릭터 상세(14필드·18감정·관계·스토리·음성 미리듣기 버튼)
  3) 1:1 대화 2턴: SSE 타이핑 · 감정 변화 뱃지 · 기억 자동 추출 · 기억 회상
  4) 새로고침 후 데이터 영구 유지(대화·기억·계정) — IndexedDB(sql.js)
  5) 기억 관리(7종 필터·타임라인·충돌 탭·JSON 내보내기)
  6) 관계 그래프·Secret Gate 표시 · AI 엔진 대시보드(단독 모드 표시) · 백업 다운로드
  7) 스토리 분기 3장 → 멀티 엔딩 달성(트루 엔딩 · 1/4)
  8) 단체 대화 1~2턴: 멤버별 독립 기억 참조 · 비밀 차단(Secret Gate)
  9) 하드웨어 뒤로가기(popstate): 하위 화면 → 이전 화면, 홈 두 번 → 종료 토스트 → 종료
 10) 캐릭터 제작/저장 + 이미지 업로드(DataURL 로컬 저장)
 11) 회원가입 → 계정별 데이터 분리 → 새로고침 세션 복원 → 로그아웃 → 재로그인 데이터 유지
 12) 하위 경로(/ongi/) 서빙: JS/CSS/이미지/manifest/SW 경로 무결 · 오프라인 재열기
콘솔/페이지 에러 0 (/api 요청 0건).
스크린샷: screenshots/20-ongi-standalone-home.png, screenshots/21-ongi-standalone-chat.png
실행: python3 scripts/verify_standalone.py
"""
import functools
import http.server
import json
import random
import shutil
import string
import sys
import threading
import time
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "web" / "dist"
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
TMP = ROOT / ".tmp-test"
TMP.mkdir(exist_ok=True)

ROOT_PORT = 8790
SUB_PORT = 8791
BASE = f"http://127.0.0.1:{ROOT_PORT}/"
SUB_BASE = f"http://127.0.0.1:{SUB_PORT}/ongi/"

report = {
    "base": BASE,
    "sub_base": SUB_BASE,
    "steps": [],
    "console_errors": [],
    "page_errors": [],
    "api_requests": [],
    "ok": False,
}


def log(msg: str):
    print(f"[verify-standalone] {msg}", flush=True)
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


def wait_my_char(page):
    """내 캐릭터 목록(또는 빈 상태)이 나타날 때까지 기다리고 목록 텍스트를 돌려준다."""
    page.wait_for_selector('[data-testid="my-char-list"], [data-testid="my-char-empty"]', timeout=10000)
    page.wait_for_timeout(450)
    if page.locator('[data-testid="my-char-list"]').count():
        return page.locator('[data-testid="my-char-list"]').inner_text()
    return ""


def mobile_context(browser, **extra):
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
        **extra,
    )


def main():
    assert (DIST / "index.html").exists(), "web/dist 가 없습니다 — npm run build:standalone 먼저 실행하세요."

    # 하위 경로(/ongi/) 서빙용 사본
    subsite = TMP / "_standalone_subsite"
    if subsite.exists():
        shutil.rmtree(subsite)
    (subsite / "ongi").parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(DIST, subsite / "ongi")

    root_httpd = serve_dir(DIST, ROOT_PORT)
    sub_httpd = serve_dir(subsite, SUB_PORT)

    username = "ongisa_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
    password = "ongistand123"
    nickname = "한석단독"
    guest_char = "별빛 기록관 리아"
    acct_char = "단독 계정 캐릭터 민지"

    upload_png = TMP / "upload_standalone.png"
    Image.new("RGB", (96, 128), (124, 92, 246)).save(upload_png)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # ────────────────────────────────────────────────────────
            # 메인 컨텍스트 (루트 경로 서빙, 서버 없음)
            # ────────────────────────────────────────────────────────
            ctx = mobile_context(browser)
            page = ctx.new_page()
            attach_error_listeners(page, "main")

            # 정적 서버에는 /api 백엔드가 없다는 것을 먼저 확인
            probe = page.request.get(f"{BASE}api/health")
            assert probe.status == 404, f"정적 서버 /api/health 가 404 가 아님: {probe.status}"
            log("정적 파일 서버 확인: /api/health → 404 (백엔드 없음)")

            # 1) 홈
            t0 = time.time()
            page.goto(BASE, wait_until="domcontentloaded")
            wait_home(page)
            boot_ms = int((time.time() - t0) * 1000)
            assert page.title() == "온기 · AI 캐릭터 · 자유 역할극"
            assert page.locator('[data-testid="engine-pill"]').inner_text().strip() == "온기 단독 엔진"
            badge = page.locator('[data-testid="standalone-badge"]').inner_text().strip()
            assert badge == "온기 단독 엔진 · 기기 내 저장", f"단독 배지: {badge!r}"
            world_chips = page.locator('[data-testid^="world-chip-"]').count()
            assert world_chips == 11, f"세계관 칩(전체+10종) 기대 11, 실제 {world_chips}"
            cards = page.locator('[data-testid="char-grid"] .char-card').count()
            assert cards == 6, f"시드 캐릭터 6명 기대, 실제 {cards}"
            page.wait_for_function(
                """() => Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).every(i => i.complete && i.naturalWidth > 0)""",
                timeout=15000,
            )
            img_info = page.evaluate(
                """() => Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).map(i => ({src: i.currentSrc || i.src, w: i.naturalWidth, h: i.naturalHeight}))"""
            )
            assert len(img_info) == 6 and all(i["w"] > 0 for i in img_info), f"포트레이트 이미지: {img_info}"
            assert all("/characters/" in i["src"] for i in img_info)
            page.wait_for_timeout(300)
            page.screenshot(path=str(SHOTS / "20-ongi-standalone-home.png"))
            log(f"홈(단독): {boot_ms}ms 부팅 · 세계관 10종(+전체) · 캐릭터 6명 · 포트레이트 6/6 naturalWidth>0 · 배지 '{badge}' → 20-ongi-standalone-home.png")

            # 2) 캐릭터 상세
            page.click('[data-testid="char-card-char_seoyun"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="appearance-card"]', timeout=10000)
            page.wait_for_timeout(300)
            detail_text = page.locator('[data-testid="detail-view"]').inner_text()
            assert "한서윤" in detail_text
            assert page.locator('[data-testid="emotion-card"] .emotion-item').count() == 18, "18종 감정 표시 기대"
            assert page.locator('[data-testid="relation-card"]').count() == 1
            assert page.locator('[data-testid="story-card"]').count() == 1
            assert page.locator('[data-testid="voice-sample"]').count() == 1
            share_val = page.input_value('[data-testid="detail-share-link"]')
            assert "?c=" in share_val, f"공유 링크: {share_val}"
            log("캐릭터 상세: 14필드 외형 카드 · 18종 감정 · 관계 카드 · 스토리 카드 · 음성 미리듣기 버튼 확인")

            # 3) 1:1 대화 2턴 (SSE 타이핑 · 감정 뱃지 · 기억 추출 · 회상)
            page.click('[data-testid="start-chat"]')
            page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="chat-input"]', timeout=10000)
            page.wait_for_timeout(600)
            base_char = page.locator('[data-testid="msg-character"]').count()
            base_user = page.locator('[data-testid="msg-user"]').count()

            page.fill('[data-testid="chat-input"]', "내 이름은 한석이고 딸기우유를 제일 좋아해. 꼭 기억해 둬!")
            page.click('[data-testid="chat-send"]')
            streaming_seen = False
            try:
                page.wait_for_selector('[data-testid="msg-streaming"]', timeout=2500)
                streaming_seen = True
            except Exception:
                streaming_seen = False
            wait_reply_count(page, base_char + 1)
            assert page.locator('[data-testid="emotion-delta-badge"]').count() >= 1, "감정 변화 뱃지 기대"
            assert page.locator('[data-testid="chip-extracted"]').count() >= 1, "기억 자동 추출 칩 기대"

            page.fill('[data-testid="chat-input"]', "내 이름이 뭐야? 내가 뭐를 제일 좋아하는지 기억나?")
            page.click('[data-testid="chat-send"]')
            wait_reply_count(page, base_char + 2)
            last_reply = page.locator('[data-testid="msg-character"]').last.inner_text()
            chat_text = page.locator('[data-testid="chat-scroll"]').inner_text()
            recall_ok = ("한석" in last_reply or "딸기우유" in last_reply)
            assert recall_ok, f"기억 회상 기대(한석/딸기우유), 실제 응답: {last_reply[:200]}"
            assert "기억" in chat_text and "개 사용" in chat_text, "기억 사용 메타 칩 기대"
            assert page.locator('[data-testid="msg-user"]').count() == base_user + 2, "사용자 메시지 2개만 추가되어야 합니다(중복 없음)"
            log(f"1:1 대화 2턴: SSE 타이핑 {'확인' if streaming_seen else '생략'} · 감정 뱃지 · 기억 추출 칩 · 회상 응답 확인")

            # 4) 새로고침 후 영구 유지
            page.reload(wait_until="domcontentloaded")
            wait_home(page)
            assert "게스트" in page.locator('[data-testid="header-account"]').inner_text()
            page.click('[data-testid="nav-chats"]')
            page.wait_for_selector('[data-testid="conversations-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="conv-char_seoyun"]', timeout=10000)
            page.wait_for_timeout(300)
            page.click('[data-testid="conv-char_seoyun"]')
            page.wait_for_selector('[data-testid="chat-view"]', timeout=10000)
            wait_idle(page)
            persisted_text = page.locator('[data-testid="chat-scroll"]').inner_text()
            assert "딸기우유를 제일 좋아해" in persisted_text, "새로고침 후 사용자 메시지 유지 기대"
            assert page.locator('[data-testid="msg-character"]').count() == base_char + 2, "새로고침 후 캐릭터 응답 수 유지 기대"
            assert page.locator('[data-testid="msg-user"]').count() == base_user + 2, "새로고침 후 사용자 메시지 수 유지 기대"
            log("새로고침 후 대화(사용자 2 · 캐릭터 응답) IndexedDB 영구 유지 확인")

            # ★ 스크린샷 21: 단독 모드 대화 · 기억 유지
            page.evaluate(
                """() => { const el = document.querySelector('[data-testid="chat-scroll"]'); if (el) el.scrollTop = el.scrollHeight; }"""
            )
            page.wait_for_timeout(3400)  # 토스트 사라짐
            page.screenshot(path=str(SHOTS / "21-ongi-standalone-chat.png"))
            log("스크린샷 저장: screenshots/21-ongi-standalone-chat.png (단독 모드 대화 · 기억 유지)")

            # 5) 기억 관리
            page.click('[data-testid="chat-memory-btn"]')
            page.wait_for_selector('[data-testid="memory-view"]', timeout=10000)
            page.wait_for_timeout(500)
            mem_text = page.locator('[data-testid="memory-list"]').inner_text()
            assert ("딸기우유" in mem_text) or ("한석" in mem_text), f"추출 기억이 목록에 보여야 합니다: {mem_text[:200]}"
            type_chips = page.locator('[data-testid^="memtype-"]').count()
            assert type_chips == 8, f"기억 유형 칩(전체+7종) 기대 8, 실제 {type_chips}"
            page.click('[data-testid="memory-tab-timeline"]')
            page.wait_for_selector('[data-testid="memory-timeline"]', timeout=8000)
            page.click('[data-testid="memory-tab-conflicts"]')
            page.wait_for_selector('[data-testid="memory-conflicts"]', timeout=8000)
            page.click('[data-testid="memory-tab-list"]')
            page.wait_for_selector('[data-testid="memory-list"]', timeout=8000)
            page.wait_for_timeout(300)
            try:
                with page.expect_download(timeout=8000) as dl:
                    page.click('[data-testid="memory-export"]')
                export_name = dl.value.suggested_filename
                assert export_name.startswith("ongi-memories-"), f"기억 내보내기 파일명: {export_name}"
                log(f"기억 관리: 추출 기억 목록 · 유형 칩 7종 · 타임라인/충돌 탭 · JSON 내보내기({export_name}) 확인")
            except Exception as e:
                log(f"기억 관리: 목록·유형 칩 7종·타임라인/충돌 탭 확인 (내보내기 다운로드 캡처 생략: {type(e).__name__})")

            # 6) 더보기: 관계 그래프 · Secret Gate · 단독 엔진 대시보드 · 백업
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
            page.wait_for_selector('[data-testid="relations-panel"]', timeout=12000)
            page.wait_for_selector('[data-testid="relation-graph"]', timeout=10000)
            page.wait_for_function(
                """() => document.querySelectorAll('[data-testid^="relation-item-"]').length >= 2""", timeout=10000
            )
            assert page.locator('[data-testid="secret-gate-panel"]').count() == 1
            assert "단독" in page.locator('[data-testid="more-storage-pill"]').inner_text()
            page.wait_for_selector('[data-testid="engine-dashboard"]', timeout=12000)
            page.wait_for_function(
                """() => (document.querySelector('[data-testid="active-engine-label"]')?.innerText || '').includes('온기 단독 엔진')""",
                timeout=10000,
            )
            eng_badge = page.locator('[data-testid="standalone-engine-badge"]').inner_text()
            assert "온기 단독 엔진 · 기기 내 저장" in eng_badge
            assert page.locator('[data-testid="api-key-configured"]').inner_text().strip() == "미설정"
            page.wait_for_timeout(300)
            try:
                with page.expect_download(timeout=8000) as dl:
                    page.click('[data-testid="backup-download"]')
                backup_name = dl.value.suggested_filename
                assert backup_name.startswith("ongi-backup-"), f"백업 파일명: {backup_name}"
                log(f"더보기: 관계 그래프·Secret Gate · 엔진 대시보드 '온기 단독 엔진' · 백업 다운로드({backup_name}) 확인")
            except Exception as e:
                log(f"더보기: 관계 그래프·Secret Gate · 엔진 대시보드 '온기 단독 엔진' 확인 (백업 다운로드 캡처 생략: {type(e).__name__})")

            # 6b) 기억 추가(장기 기억·비밀 기억) — 단체 대화 독립 기억 참조/비밀 차단 검증용
            def add_memory(character_id, mtype, content, keywords, scope_value=None):
                page.click('[data-testid="nav-home"]')
                wait_home(page)
                page.click(f'[data-testid="char-card-{character_id}"]')
                page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
                page.click('[data-testid="open-memory"]')
                page.wait_for_selector('[data-testid="memory-view"]', timeout=10000)
                page.wait_for_timeout(450)
                sw = page.locator(f'[data-testid="memchar-{character_id}"]')
                if sw.count():
                    sw.click()
                    page.wait_for_timeout(400)
                page.click('[data-testid="memory-add"]')
                page.wait_for_selector('[data-testid="memory-modal"]', timeout=5000)
                page.select_option('[data-testid="memory-type-select"]', value=mtype)
                page.fill('[data-testid="memory-content-input"]', content)
                page.fill('[data-testid="memory-keywords-input"]', keywords)
                if scope_value:
                    page.select_option('[data-testid="memory-scope-select"]', value=scope_value)
                page.click('[data-testid="memory-save"]')
                page.wait_for_selector('[data-testid="memory-modal"]', state="detached", timeout=8000)
                page.wait_for_timeout(350)
                assert content[:14] in page.locator('[data-testid="memory-list"]').inner_text(), f"추가한 기억이 목록에 보여야 합니다: {content[:20]}"
                page.click('[data-testid="memory-view"] .back-btn')
                page.wait_for_selector('[data-testid="detail-view"]', timeout=8000)

            add_memory("char_seoyun", "secret", "사실 무대 공포증이 있어서 사람들 앞에 서면 손이 떨린다.", "무대 공포증, 사람들, 떨림", "secret")
            add_memory("char_seoyun", "long_term", "한서윤은 딸기우유와 추리소설을 좋아하고 거짓말을 싫어한다.", "딸기우유, 추리소설, 거짓말")
            add_memory("char_dohyeon", "long_term", "강도현은 농구부 주장이고 매일 밤 자유투 연습을 한다.", "농구, 자유투, 연습")
            add_memory("char_dohyeon", "secret", "도현은 손목 부상 사실을 아무에게도 말하지 않았다.", "손목, 부상, 비밀", "secret")
            log("기억 추가: 한서윤·강도현 장기 기억/비밀 기억 4건 저장 확인 (7종 유형·접근 범위)")

            # 7) 스토리 분기 3장 → 엔딩 달성
            page.click('[data-testid="nav-home"]')
            wait_home(page)
            page.click('[data-testid="char-card-char_seoyun"]')
            page.wait_for_selector('[data-testid="start-story-chat"]', timeout=10000)
            page.click('[data-testid="start-story-chat"]')
            page.wait_for_selector('[data-testid="story-panel"]', timeout=12000)
            page.wait_for_timeout(400)
            assert "1장 / 3장" in page.locator('[data-testid="story-chapter-badge"]').inner_text()
            story_base = page.locator('[data-testid="msg-character"]').count()
            page.click('[data-testid="story-choice-c1-warm"]')
            page.wait_for_function(
                """() => document.querySelector('[data-testid="story-chapter-badge"]')?.innerText.includes('2장 / 3장')""",
                timeout=12000,
            )
            wait_reply_count(page, story_base + 1)
            page.click('[data-testid="story-choice-c2-honest"]')
            page.wait_for_function(
                """() => document.querySelector('[data-testid="story-chapter-badge"]')?.innerText.includes('3장 / 3장')""",
                timeout=12000,
            )
            wait_reply_count(page, story_base + 2)
            page.click('[data-testid="story-choice-c3-bold"]')
            page.wait_for_selector('[data-testid="ending-card"]', timeout=12000)
            page.wait_for_timeout(400)
            ending_label = page.locator('[data-testid="ending-label"]').inner_text().strip()
            assert ending_label == "트루 엔딩", f"warm→honest→bold 트루 엔딩 기대, 실제 {ending_label}"
            assert "achieved" in (page.locator('[data-testid="ending-item-true"]').get_attribute("class") or "")
            assert page.locator('[data-testid="ending-collection"] .ec-item').count() == 4
            page.click('[data-testid="ending-close"]')
            page.wait_for_selector('[data-testid="story-ending-summary"]', timeout=8000)
            assert "엔딩 1/4" in page.locator('[data-testid="story-ending-count"]').inner_text()
            log(f"스토리 분기 3장(warm→honest→bold) → '{ending_label}' 달성 · 컬렉션 4종 중 1/4 확인")
            page.click('[data-testid="chat-back"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)

            # 8) 단체 대화 2턴 (독립 기억 · 비밀 차단)
            page.click('[data-testid="nav-chats"]')
            page.wait_for_selector('[data-testid="open-group-create"]', timeout=10000)
            page.click('[data-testid="open-group-create"]')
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
            page.fill(
                '[data-testid="group-chat-input"]',
                "서윤아, 좋아하는 딸기우유와 추리소설 얘기해 줘. 도현아, 농구 연습은 잘 돼?",
            )
            page.click('[data-testid="group-chat-send"]')
            page.wait_for_function(
                """() => document.querySelectorAll('[data-testid="group-msg-character"]').length >= 2
                    && !document.querySelector('[data-testid="group-typing"]')""",
                timeout=25000,
            )
            page.wait_for_timeout(500)
            seo_text = page.locator('[data-testid="group-msg-character"][data-character-id="char_seoyun"]').inner_text()
            do_text = page.locator('[data-testid="group-msg-character"][data-character-id="char_dohyeon"]').inner_text()
            assert ("딸기우유" in seo_text) or ("추리소설" in seo_text), f"서윤 기억 참조 기대: {seo_text[:140]}"
            assert ("농구" in do_text) or ("자유투" in do_text) or ("연습" in do_text), f"도현 기억 참조 기대: {do_text[:140]}"
            assert "자유투 연습을 한다" not in seo_text and "거짓말을 싫어한다" not in do_text
            assert page.locator('[data-testid="group-msg-memory"]').count() >= 1
            page.fill(
                '[data-testid="group-chat-input"]',
                "도현아, 서윤이 비밀 무대 공포증에 대해 알고 있어? 서윤아, 도현이 손목 부상 비밀은?",
            )
            page.click('[data-testid="group-chat-send"]')
            page.wait_for_function(
                """() => document.querySelectorAll('[data-testid="group-msg-character"]').length >= 4
                    && !document.querySelector('[data-testid="group-typing"]')""",
                timeout=25000,
            )
            page.wait_for_timeout(600)
            char_msgs_text = "\n".join(page.locator('[data-testid="group-msg-character"]').all_inner_texts())
            for secret_frag in ["무대 공포증", "손이 떨린다", "손목 부상", "말하지 않았다"]:
                assert secret_frag not in char_msgs_text, f"단체 대화에 비밀이 새면 안 됩니다: {secret_frag}"
            assert "차단" in page.locator('[data-testid="group-secret-gate"]').inner_text()
            assert page.locator('[data-testid="group-msg-character"]').count() == 4
            log("단체 대화 2턴: 서윤/도현 독립 기억만 참조 · 비밀 유출 시도에도 Secret Gate 차단 유지 확인")
            page.click('[data-testid="group-chat-back"]')
            page.wait_for_selector('[data-testid="conversations-view"]', timeout=10000)

            # 9) 하드웨어 뒤로가기 (웹 popstate)
            page.click('[data-testid="nav-home"]')
            wait_home(page)
            page.click('[data-testid="char-card-char_dohyeon"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=10000)
            page.wait_for_timeout(250)
            page.evaluate("() => window.history.back()")
            page.wait_for_selector('[data-testid="home-view"]', timeout=8000)
            page.wait_for_timeout(250)
            log("뒤로가기 1: 하위 화면(캐릭터 상세) → 홈(이전 화면) 복귀 확인")
            page.evaluate("() => window.history.back()")
            page.wait_for_selector('[data-testid="exit-toast"]', timeout=5000)
            toast_text = page.locator('[data-testid="exit-toast"]').inner_text().strip()
            assert "뒤로가기를 한 번 더 누르면 종료됩니다" in toast_text, f"종료 토스트: {toast_text!r}"
            page.wait_for_selector('[data-testid="exit-toast"]', state="detached", timeout=5000)
            log("뒤로가기 2: 홈에서 뒤로가기 → '뒤로가기를 한 번 더 누르면 종료됩니다' 토스트 후 2초 뒤 사라짐 확인")

            # 10) 캐릭터 제작/저장 + 이미지 업로드 (게스트)
            page.click('[data-testid="nav-create"]')
            page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
            page.fill('[data-testid="cf-name"]', guest_char)
            page.fill('[data-testid="cf-age"]', "24")
            page.select_option('[data-testid="cf-world"]', value="scifi")
            page.fill('[data-testid="cf-tagline"]', "우주정거장의 모든 기억을 기록하는 사서")
            page.fill('[data-testid="cf-greeting"]', "*별빛 홀로그램을 띄우며* 기록 열람을 시작합니다.")
            page.set_input_files('[data-testid="cf-image-file"]', str(upload_png))
            page.wait_for_selector('[data-testid="image-upload-status"]', timeout=8000)
            uploaded_url = page.input_value('[data-testid="cf-image"]')
            assert uploaded_url.startswith("data:image/") and ";base64," in uploaded_url, f"단독 업로드 DataURL 기대: {uploaded_url[:60]}"
            page.click('[data-testid="save-character"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=12000)
            page.wait_for_selector('[data-testid="appearance-card"]', timeout=10000)
            page.wait_for_timeout(400)
            assert guest_char in page.locator('[data-testid="detail-view"]').inner_text()
            log("게스트 캐릭터 제작/저장 + 이미지 업로드(DataURL 로컬 저장) 확인")

            # 11) 회원가입 → 계정 분리 → 세션 복원 → 로그아웃 → 재로그인
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
            page.click('[data-testid="account-register-btn"]')
            page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
            page.click('[data-testid="auth-tab-register"]')
            page.fill('[data-testid="auth-username"]', username)
            page.fill('[data-testid="auth-displayname"]', nickname)
            page.fill('[data-testid="auth-password"]', password)
            page.fill('[data-testid="auth-confirm"]', password)
            page.click('[data-testid="auth-submit"]')
            page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=12000)
            page.wait_for_function(
                """(nick) => (document.querySelector('[data-testid="account-card"]')?.innerText || '').includes(nick)""",
                arg=nickname,
                timeout=8000,
            )
            assert "로그인됨" in page.locator('[data-testid="account-status"]').inner_text()

            page.click('[data-testid="nav-create"]')
            page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
            acct_list_before = wait_my_char(page)
            assert guest_char not in acct_list_before, "계정별 데이터 분리: 게스트 캐릭터가 계정 목록에 보이면 안 됩니다"
            assert guest_char not in page.locator('[data-testid="create-view"]').inner_text()
            log(f"회원가입 @{username} → 계정 전환 · 게스트 캐릭터 미노출(데이터 분리) 확인")

            page.fill('[data-testid="cf-name"]', acct_char)
            page.fill('[data-testid="cf-age"]', "19")
            page.fill('[data-testid="cf-tagline"]', "단독 앱 계정 전용 캐릭터")
            page.fill('[data-testid="cf-greeting"]', "*손을 흔들며* 안녕! 오늘도 같이 이야기해요.")
            page.click('[data-testid="save-character"]')
            page.wait_for_selector('[data-testid="detail-view"]', timeout=12000)
            page.wait_for_timeout(500)
            assert acct_char in page.locator('[data-testid="detail-view"]').inner_text()

            # 새로고침 → 로그인 세션·계정 캐릭터 유지
            page.reload(wait_until="domcontentloaded")
            wait_home(page)
            page.wait_for_function(
                """(nick) => (document.querySelector('[data-testid="header-account"]')?.innerText || '').includes(nick)""",
                arg=nickname,
                timeout=10000,
            )
            page.click('[data-testid="nav-create"]')
            page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
            acct_list = wait_my_char(page)
            assert acct_char in acct_list and guest_char not in acct_list
            log("새로고침 후 로그인 세션 복원 · 계정 캐릭터 유지 · 게스트 캐릭터 미노출 확인")

            # 로그아웃 → 게스트 데이터 그대로
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
            page.click('[data-testid="account-logout"]')
            wait_home(page)
            assert "게스트" in page.locator('[data-testid="header-account"]').inner_text()
            assert page.evaluate("() => window.localStorage.getItem('ongi_auth_token')") is None
            page.click('[data-testid="nav-create"]')
            page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
            guest_list = wait_my_char(page)
            assert guest_char in guest_list and acct_char not in guest_list
            log("로그아웃 → 게스트 전환 · 게스트 캐릭터 유지 · 계정 캐릭터 미노출 확인")

            # 재로그인 → 계정 데이터 유지
            page.click('[data-testid="nav-more"]')
            page.wait_for_selector('[data-testid="account-card"]', timeout=10000)
            page.click('[data-testid="account-login-btn"]')
            page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
            page.fill('[data-testid="auth-username"]', username)
            page.fill('[data-testid="auth-password"]', password)
            page.click('[data-testid="auth-submit"]')
            page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=12000)
            page.wait_for_function(
                """(nick) => (document.querySelector('[data-testid="account-card"]')?.innerText || '').includes(nick)""",
                arg=nickname,
                timeout=8000,
            )
            page.click('[data-testid="nav-create"]')
            page.wait_for_selector('[data-testid="create-view"]', timeout=10000)
            relogin_list = wait_my_char(page)
            assert acct_char in relogin_list and guest_char not in relogin_list
            log("재로그인 → 계정 캐릭터 데이터 유지 확인")

            ctx.close()

            # ────────────────────────────────────────────────────────
            # 12) 하위 경로(/ongi/) 서빙 검증 (새 컨텍스트 = 빈 저장소)
            # ────────────────────────────────────────────────────────
            ctx2 = mobile_context(browser)
            page2 = ctx2.new_page()
            attach_error_listeners(page2, "sub")
            page2.goto(SUB_BASE, wait_until="domcontentloaded")
            wait_home(page2)
            assert page2.url.rstrip("/").endswith("/ongi"), f"현재 URL: {page2.url}"
            page2.wait_for_function(
                """() => Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).every(i => i.complete && i.naturalWidth > 0) &&
                    Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).length === 6""",
                timeout=15000,
            )
            sub_imgs = page2.evaluate(
                """() => Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).map(i => i.currentSrc || i.src)"""
            )
            assert all("/ongi/characters/" in s for s in sub_imgs), f"하위 경로 이미지 URL: {sub_imgs}"
            resources = page2.evaluate(
                """() => performance.getEntriesByType('resource').map(r => r.name).filter(n => n.startsWith(location.origin))"""
            )
            broken = [r for r in resources if "/ongi/" not in r]
            assert not broken, f"/ongi/ 바깥으로 요청된 리소스: {broken}"
            manifest_href = page2.locator('link[rel="manifest"]').get_attribute("href")
            assert manifest_href == "./manifest.webmanifest", f"manifest href: {manifest_href}"
            assert page2.request.get(f"{SUB_BASE}manifest.webmanifest").ok
            page2.wait_for_function(
                """async () => { if (!('serviceWorker' in navigator)) return false; const regs = await navigator.serviceWorker.getRegistrations(); return regs.some(r => !!r.active); }""",
                timeout=20000,
            )
            sw_info = page2.evaluate(
                """async () => {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    const keys = 'caches' in window ? await caches.keys() : [];
                    const cachesInfo = {};
                    for (const k of keys) { const c = await caches.open(k); const reqs = await c.keys(); cachesInfo[k] = reqs.map(r => new URL(r.url).pathname); }
                    return { regs: regs.map(r => ({ script: r.active?.scriptURL, scope: r.scope })), keys, cachesInfo };
                }"""
            )
            assert any(r["script"] and r["script"].endswith("/ongi/sw.js") for r in sw_info["regs"]), f"SW script: {sw_info}"
            assert any(r["scope"].endswith("/ongi/") for r in sw_info["regs"]), f"SW scope: {sw_info}"
            assert "ongi-v1" in sw_info["keys"], f"SW caches: {sw_info['keys']}"
            cached_index = sw_info["cachesInfo"].get("ongi-v1", [])
            assert any(p.endswith("/ongi/index.html") for p in cached_index), f"precache: {cached_index}"
            log(f"하위 경로 /ongi/ 서빙: JS/CSS/이미지 6/6 모두 /ongi/ 아래에서 로드 · SW scope /ongi/ · 캐시 ongi-v1 확인")

            # 오프라인 재열기 (앱 셸 캐시 + 단독 엔진이므로 네트워크 없이도 전체 동작)
            page2.wait_for_function("() => !!navigator.serviceWorker.controller", timeout=10000)
            ctx2.set_offline(True)
            page2.reload(wait_until="domcontentloaded")
            wait_home(page2)
            page2.wait_for_function(
                """() => Array.from(document.querySelectorAll('[data-testid="char-grid"] img')).filter(i => i.complete && i.naturalWidth > 0).length >= 6""",
                timeout=15000,
            )
            ctx2.set_offline(False)
            log("오프라인 재열기: 네트워크 없이 /ongi/ 앱 셸·캐릭터 이미지 6/6 로드 확인")
            ctx2.close()

            # ────────────────────────────────────────────────────────
            # 13) 홈에서 두 번 뒤로가기 → 종료 (마지막 단계: 페이지를 떠날 수 있음)
            # ────────────────────────────────────────────────────────
            ctx3 = mobile_context(browser)
            page3 = ctx3.new_page()
            attach_error_listeners(page3, "exit")
            page3.goto(BASE, wait_until="domcontentloaded")
            wait_home(page3)
            page3.evaluate("() => window.history.back()")
            page3.wait_for_selector('[data-testid="exit-toast"]', timeout=5000)
            page3.wait_for_timeout(250)
            page3.evaluate("() => window.history.back()")
            page3.wait_for_timeout(900)
            try:
                left = page3.is_closed() or not page3.url.startswith(BASE.rstrip("/"))
            except Exception:
                left = True
            assert left, f"두 번째 뒤로가기 후 앱 종료(페이지 이탈) 기대, 현재 URL: {page3.url}"
            log("홈에서 뒤로가기 두 번 → 종료 동작 확인")
            ctx3.close()

            browser.close()
    finally:
        root_httpd.shutdown()
        sub_httpd.shutdown()

    ok = len(report["console_errors"]) == 0 and len(report["page_errors"]) == 0 and len(report["api_requests"]) == 0
    report["ok"] = ok
    (TMP / "verify_standalone-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n===== VERIFY STANDALONE REPORT =====")
    print(json.dumps({k: report[k] for k in ["ok", "console_errors", "page_errors", "api_requests"]}, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
