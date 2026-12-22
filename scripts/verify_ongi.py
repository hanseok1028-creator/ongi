#!/usr/bin/env python3
"""
온기(Ongi) 리브랜딩 실제 브라우저 검증 (Playwright · 390x844 모바일 다크모드)
검증 항목:
  1) 홈 화면: <title>·메타·헤더 로고(온 + 온기) — 화면에 ZETA 문자열 없음
  2) 로그인/회원가입 모달: '온기 계정 만들기' · '온' 로고 · ZETA 없음
  3) 더보기: PWA 설치 카드·푸터 '온기 v0.4.0' · ZETA 없음
  4) PWA: manifest(name/short_name) · 아이콘 192/512/apple-touch 200·크기 · 서비스 워커 캐시 'ongi-v1'
  5) localStorage 마이그레이션: 이전 'zeta_auth_token' → 'ongi_auth_token' 자동 이전
콘솔/페이지 에러 0.
스크린샷: screenshots/18-ongi-home.png, 19-ongi-auth.png
실행: python3 scripts/verify_ongi.py [base_url]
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
    print(f"[verify-ongi] {msg}", flush=True)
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
    page.wait_for_timeout(500)


def main():
    username = "ongiv_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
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

        # 1) 게스트 홈 — 온기 브랜딩 확인 + 스크린샷 18
        page.goto(BASE, wait_until="networkidle")
        wait_home(page)

        assert page.title() == "온기 · AI 캐릭터 · 자유 역할극", f"<title> = {page.title()!r}"
        desc = page.locator('meta[name="description"]').get_attribute("content") or ""
        assert desc.startswith("온기 —"), f'meta description = {desc!r}'
        assert "ZETA" not in desc
        apple_title = page.locator('meta[name="apple-mobile-web-app-title"]').get_attribute("content") or ""
        assert apple_title == "온기", f"apple-mobile-web-app-title = {apple_title!r}"

        logo_name = page.locator('[data-testid="home-view"] .logo-name').inner_text().strip()
        logo_mark = page.locator('[data-testid="home-view"] .logo-mark').inner_text().strip()
        assert logo_name == "온기", f"홈 로고 이름 = {logo_name!r}"
        assert logo_mark == "온", f"홈 로고 심볼 = {logo_mark!r}"

        body_text = page.locator("body").inner_text()
        assert "ZETA" not in body_text and "zeta" not in body_text.lower(), "홈 화면에 이전 브랜드 문자열이 남아 있음"

        page.wait_for_timeout(300)
        shot18 = SHOTS / "18-ongi-home.png"
        page.screenshot(path=str(shot18))
        log(f"홈: title '{page.title()}' · 로고 '{logo_mark} {logo_name}' · ZETA 문자열 없음 → {shot18.name}")

        # 2) manifest · 아이콘 · 서비스 워커
        manifest_res = page.request.get(f"{BASE}/manifest.webmanifest")
        assert manifest_res.ok, f"manifest HTTP {manifest_res.status}"
        manifest = manifest_res.json()
        assert manifest["name"] == "온기 — AI 캐릭터 · 자유 역할극", f"manifest.name = {manifest['name']!r}"
        assert manifest["short_name"] == "온기", f"manifest.short_name = {manifest['short_name']!r}"
        assert "zeta" not in json.dumps(manifest, ensure_ascii=False).lower()
        log(f"manifest: name '{manifest['name']}' · short_name '{manifest['short_name']}'")

        for rel, expect_size in [
            ("/icons/icon-192.png", (192, 192)),
            ("/icons/icon-512.png", (512, 512)),
            ("/icons/apple-touch-icon.png", (180, 180)),
        ]:
            r = page.request.get(f"{BASE}{rel}")
            assert r.ok, f"{rel} HTTP {r.status}"
            assert "image/png" in (r.headers.get("content-type") or ""), f"{rel} content-type"
            raw = r.body()
            tmp = TMP / ("_ongi_" + rel.strip("/").replace("/", "_"))
            tmp.write_bytes(raw)
            im = Image.open(tmp).convert("RGBA")
            assert im.size == expect_size, f"{rel} 크기 {im.size} != {expect_size}"
            # 둥근 모서리(투명/반투명) + 중앙 흰색 글리프 존재 확인
            corner_alpha = im.getpixel((0, 0))[3]
            assert corner_alpha < 80, f"{rel} 모서리가 둥글지 않음 alpha={corner_alpha}"
            cx, cy = im.size[0] // 2, im.size[1] // 2
            center = im.getpixel((cx, cy))
            assert center[0] > 230 and center[1] > 230 and center[2] > 230, f"{rel} 중앙 심볼 픽셀 {center}"
            log(f"아이콘 {rel}: {im.size[0]}x{im.size[1]} PNG · 라운드 코너 · 중앙 '온' 심볼 확인")

        sw_text = page.request.get(f"{BASE}/sw.js").text()
        assert "ongi-v1" in sw_text and "zeta" not in sw_text.lower(), "sw.js 캐시 이름이 ongi-v1 이 아님"
        page.wait_for_function(
            "async () => { if (!('serviceWorker' in navigator)) return false; const regs = await navigator.serviceWorker.getRegistrations(); return regs.length > 0; }",
            timeout=15000,
        )
        sw_info = page.evaluate(
            """async () => {
                const regs = await navigator.serviceWorker.getRegistrations();
                const keys = 'caches' in window ? await caches.keys() : [];
                return { active: regs.map(r => r.active && r.active.scriptURL), keys };
            }"""
        )
        assert any(u and u.endswith("/sw.js") for u in sw_info["active"]), f"활성 SW 없음: {sw_info}"
        assert "ongi-v1" in sw_info["keys"], f"캐시에 ongi-v1 없음: {sw_info['keys']}"
        assert not any("zeta" in k.lower() for k in sw_info["keys"]), f"이전 캐시 남음: {sw_info['keys']}"
        log(f"서비스 워커 활성({sw_info['active'][0].split('/')[-1]}) · 캐시 {sw_info['keys']}")

        # 3) 로그인/회원가입 모달 — '온기 계정 만들기' + 스크린샷 19
        page.click('[data-testid="header-account"]')
        page.wait_for_selector('[data-testid="auth-modal"]', timeout=5000)
        page.click('[data-testid="auth-tab-register"]')
        page.wait_for_timeout(200)
        auth_title = page.locator(".auth-title").inner_text().strip()
        auth_logo = page.locator(".auth-logo").inner_text().strip()
        assert auth_title == "온기 계정 만들기", f"회원가입 모달 제목 = {auth_title!r}"
        assert auth_logo == "온", f"모달 로고 심볼 = {auth_logo!r}"
        modal_text = page.locator('[data-testid="auth-modal"]').inner_text()
        assert "ZETA" not in modal_text and "zeta" not in modal_text.lower(), "모달에 이전 브랜드 문자열이 남아 있음"

        page.fill('[data-testid="auth-username"]', "ongi_user")
        page.fill('[data-testid="auth-displayname"]', "한석")
        page.fill('[data-testid="auth-password"]', password)
        page.fill('[data-testid="auth-confirm"]', password)
        page.wait_for_timeout(350)
        shot19 = SHOTS / "19-ongi-auth.png"
        page.screenshot(path=str(shot19))
        log(f"로그인/회원가입 모달: '{auth_title}' · 로고 '{auth_logo}' · ZETA 없음 → {shot19.name}")
        page.click('[data-testid="auth-close"]')
        page.wait_for_selector('[data-testid="auth-modal"]', state="detached", timeout=5000)

        # 4) 더보기 — PWA 설치 카드 · 푸터 온기 v0.4.0
        page.click('[data-testid="nav-more"]')
        page.wait_for_selector('[data-testid="more-view"]', timeout=10000)
        page.wait_for_selector('[data-testid="pwa-install-card"]', timeout=10000)
        page.wait_for_timeout(400)
        more_text = page.locator('[data-testid="more-view"]').inner_text()
        assert "온기 v0.4.0" in more_text, "더보기 푸터에 '온기 v0.4.0' 없음"
        assert "ZETA" not in more_text and "zeta" not in more_text.lower(), "더보기에 이전 브랜드 문자열이 남아 있음"
        log("더보기: PWA 설치 카드 · 푸터 '온기 v0.4.0' · ZETA 없음")

        # 5) localStorage 마이그레이션 (zeta_auth_token → ongi_auth_token)
        reg = page.request.post(
            f"{BASE}/api/auth/register",
            data={"username": username, "password": password, "displayName": "한석온기테스터"},
        )
        assert reg.ok, f"회원가입 API 실패: {reg.status}"
        token = reg.json()["token"]
        page.evaluate(
            """(t) => {
                window.localStorage.removeItem('ongi_auth_token');
                window.localStorage.setItem('zeta_auth_token', t);
            }""",
            token,
        )
        page.reload(wait_until="networkidle")
        wait_home(page)
        migrated = page.evaluate(
            """() => ({
                ongi: window.localStorage.getItem('ongi_auth_token'),
                legacy: window.localStorage.getItem('zeta_auth_token'),
            })"""
        )
        assert migrated["ongi"] == token, "zeta_auth_token 이 ongi_auth_token 으로 이전되지 않음"
        assert migrated["legacy"] is None, "이전 zeta_auth_token 키가 삭제되지 않음"
        page.wait_for_function(
            """() => (document.querySelector('[data-testid="header-account"]')?.innerText || '').includes('한석온기테스터')""",
            timeout=8000,
        )
        log("localStorage 마이그레이션: zeta_auth_token → ongi_auth_token 자동 이전 · 계정 유지 확인")

        report["ok"] = True
        report["console_errors"] = report["console_errors"]
        browser.close()

    assert not report["console_errors"], f"콘솔 에러: {report['console_errors']}"
    assert not report["page_errors"], f"페이지 에러: {report['page_errors']}"
    log("콘솔/페이지 에러 0")
    (TMP / "verify_ongi-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n===== ONGI VERIFY: PASS =====")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        report["error"] = repr(e)
        (TMP / "verify_ongi-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\n[verify-ongi] FAIL: {e}", file=sys.stderr)
        raise
