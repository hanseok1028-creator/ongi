package com.hanseok.ongi;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * 온기(Ongi) Android 15+ / Capacitor 8 edge-to-edge 대응.
     * · 상태바·내비게이션바 배경을 온기 배경(#07070C)으로 통일하고 아이콘은 밝게 표시한다.
     * · WebView 콘텐츠는 Capacitor SystemBars(css)가 주입하는 --safe-area-inset-top / env(safe-area-inset-top)
     *   값을 styles.css 의 상단 헤더 패딩(.chat-header / .page)이 사용해 상태바 아래에 안전하게 배치된다.
     */
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        int ongiBg = Color.parseColor("#07070C");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            window.setStatusBarColor(ongiBg);
            window.setNavigationBarColor(ongiBg);
        }
        /* 시스템 바 영역까지 WebView 를 확장(edge-to-edge)하되, 안전 여백은 CSS safe-area 패딩으로 처리 */
        WindowCompat.setDecorFitsSystemWindows(window, false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }
    }
}
