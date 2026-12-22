#!/usr/bin/env python3
"""
온기(Ongi) Android 런처 아이콘·스플래시·다크 테마 리소스 생성기
- 소스: web/public/icons/icon-512.png (기존 '온' 그라디언트 아이콘)
- 출력: android/app/src/main/res/
    mipmap-*/ic_launcher.png, ic_launcher_round.png, ic_launcher_foreground.png
    drawable*/splash.png, drawable/ic_launcher_background.xml, mipmap-anydpi-v26/*.xml
    values/colors.xml, values/ic_launcher_background.xml, values/styles.xml
실행: python3 scripts/gen_android_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "web" / "public" / "icons" / "icon-512.png"
RES = ROOT / "android" / "app" / "src" / "main" / "res"

BG = (7, 7, 12)  # #07070c — 온기 다크 배경
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

SPLASH_SIZES = {
    "drawable/splash.png": (480, 320),
    "drawable-land-mdpi/splash.png": (480, 320),
    "drawable-land-hdpi/splash.png": (800, 480),
    "drawable-land-xhdpi/splash.png": (1280, 720),
    "drawable-land-xxhdpi/splash.png": (1600, 960),
    "drawable-land-xxxhdpi/splash.png": (1920, 1280),
    "drawable-port-mdpi/splash.png": (320, 480),
    "drawable-port-hdpi/splash.png": (480, 800),
    "drawable-port-xhdpi/splash.png": (720, 1280),
    "drawable-port-xxhdpi/splash.png": (960, 1600),
    "drawable-port-xxxhdpi/splash.png": (1280, 1920),
}


def circular(im: Image.Image) -> Image.Image:
    size = im.size[0]
    mask = Image.new("L", (size * 4, size * 4), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = im.copy()
    out.putalpha(mask)
    return out


def extract_glyph(src: Image.Image) -> Image.Image:
    """icon-512 에서 흰색 '온' 글리프만 뽑아 투명 배경 RGBA 로 만든다."""
    im = src.convert("RGBA")
    px = im.load()
    mask = Image.new("L", im.size, 0)
    mp = mask.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a < 100:
                continue
            # 흰색에 가까울수록 불투명 (안티앨리어싱 유지)
            whiteness = min(r, g, b)
            if whiteness > 150:
                mp[x, y] = max(0, min(255, int((whiteness - 150) * (255 / 90))))
    bbox = mask.getbbox()
    mask = mask.crop(bbox)
    out = Image.new("RGBA", mask.size, (255, 255, 255, 0))
    out.putalpha(mask)
    return out


def resize_square(im: Image.Image, size: int) -> Image.Image:
    return im.resize((size, size), Image.LANCZOS)


def write_xml_resources() -> None:
    (RES / "values").mkdir(parents=True, exist_ok=True)
    (RES / "values" / "colors.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="colorPrimary">#7C5CFF</color>
    <color name="colorPrimaryDark">#07070C</color>
    <color name="colorAccent">#EC4899</color>
    <color name="ongi_background">#07070C</color>
    <color name="ongi_accent">#7C5CFF</color>
</resources>
""",
        encoding="utf-8",
    )
    (RES / "values" / "ic_launcher_background.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#7C5CFF</color>
</resources>
""",
        encoding="utf-8",
    )
    # 적응형 아이콘 배경 — '온' 그라디언트(#7C5CFF → #EC4899)
    (RES / "drawable").mkdir(parents=True, exist_ok=True)
    (RES / "drawable" / "ic_launcher_background.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <gradient
        android:angle="315"
        android:startColor="#7C5CFF"
        android:centerColor="#B85CFF"
        android:endColor="#EC4899"
        android:type="linear" />
</shape>
""",
        encoding="utf-8",
    )
    adaptive = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
"""
    (RES / "mipmap-anydpi-v26").mkdir(parents=True, exist_ok=True)
    (RES / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(adaptive, encoding="utf-8")
    (RES / "mipmap-anydpi-v26" / "ic_launcher_round.xml").write_text(adaptive, encoding="utf-8")
    # Capacitor 템플릿의 기본 로봇 벡터(사용 안 함) 제거
    legacy_fg = RES / "drawable-v24" / "ic_launcher_foreground.xml"
    if legacy_fg.exists():
        legacy_fg.unlink()

    (RES / "values" / "styles.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<resources>

    <!-- 온기 다크 테마 (배경 #07070c · 상태바/내비게이션바 다크) -->
    <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="colorPrimary">@color/colorPrimary</item>
        <item name="colorPrimaryDark">@color/colorPrimaryDark</item>
        <item name="colorAccent">@color/colorAccent</item>
        <item name="android:windowBackground">@color/ongi_background</item>
        <item name="android:statusBarColor">@color/ongi_background</item>
        <item name="android:navigationBarColor">@color/ongi_background</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@color/ongi_background</item>
        <item name="android:statusBarColor">@color/ongi_background</item>
        <item name="android:navigationBarColor">@color/ongi_background</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
        <item name="windowSplashScreenBackground">@color/ongi_background</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
""",
        encoding="utf-8",
    )


def main():
    src = Image.open(SRC).convert("RGBA")
    glyph = extract_glyph(src)
    data = SRC.read_bytes()

    # 1) 레거시 런처 아이콘 + 원형 + 적응형 전경
    for name, scale in DENSITIES.items():
        folder = RES / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        edge = int(48 * scale)
        folder.joinpath("ic_launcher.png").write_bytes(_png(resize_square(src, edge)))
        folder.joinpath("ic_launcher_round.png").write_bytes(_png(circular(resize_square(src, edge))))
        fg_canvas = int(108 * scale)
        fg = Image.new("RGBA", (fg_canvas, fg_canvas), (0, 0, 0, 0))
        target_h = int(fg_canvas * 0.46)
        ratio = target_h / glyph.height
        gw, gh = max(1, int(glyph.width * ratio)), target_h
        g = glyph.resize((gw, gh), Image.LANCZOS)
        # 안전 영역(중앙 66/108) 안에 들어오도록 배치
        fg.alpha_composite(g, ((fg_canvas - gw) // 2, (fg_canvas - gh) // 2))
        folder.joinpath("ic_launcher_foreground.png").write_bytes(_png(fg))

    # 2) 다크모드 스플래시
    for rel, (w, h) in SPLASH_SIZES.items():
        out = RES / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        canvas = Image.new("RGB", (w, h), BG)
        icon_edge = max(64, int(min(w, h) * 0.28))
        icon = resize_square(src, icon_edge)
        # 은은한 보라빛 글로우
        glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        r = int(icon_edge * 0.95)
        cx, cy = w // 2, int(h * 0.44)
        gd.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(124, 92, 255, 90))
        glow = glow.filter(ImageFilter.GaussianBlur(max(8, icon_edge // 5)))
        canvas = Image.alpha_composite(canvas.convert("RGBA"), glow).convert("RGB")
        canvas.paste(icon, (cx - icon_edge // 2, cy - icon_edge // 2), icon)
        canvas.save(out, "PNG")

    write_xml_resources()
    print("[gen-android-icons] 아이콘·적응형 전경·다크 스플래시·테마 리소스 생성 완료:", RES)


def _png(im: Image.Image) -> bytes:
    from io import BytesIO

    buf = BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


if __name__ == "__main__":
    main()
