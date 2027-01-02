package com.mobeendigitalsolutions.zunivo;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_DEEP_LINK = "zunivo_deep_link";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ZunivoNativePlugin.class);
        super.onCreate(savedInstanceState);
        ZunivoNotificationChannels.ensureAll(this);
        applySafeEdgeToEdgeAndImeInsets();
        captureShareIntent(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        ZunivoNativePlugin.isAppInForeground = true;
    }

    @Override
    public void onPause() {
        super.onPause();
        ZunivoNativePlugin.isAppInForeground = false;
        // Keep WebRTC screen-share frame pipeline alive when user switches to another app while sharing screen
        if (ZunivoScreenCaptureService.isRunning && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().resumeTimers();
        }
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (ZunivoNativePlugin.activeConversationId != null && !ZunivoNativePlugin.activeConversationId.isEmpty()) {
            outState.putString("zunivo_active_conversation_id", ZunivoNativePlugin.activeConversationId);
        }
    }

    @Override
    protected void onRestoreInstanceState(Bundle savedInstanceState) {
        super.onRestoreInstanceState(savedInstanceState);
        if (savedInstanceState != null) {
            String restoredConv = savedInstanceState.getString("zunivo_active_conversation_id", "");
            if (restoredConv != null && !restoredConv.isEmpty()) {
                ZunivoNativePlugin.activeConversationId = restoredConv;
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureShareIntent(intent);
    }

    /**
     * Android 10-16 (especially enforced edge-to-edge on API 35/36):
     * Keeps system status bar, gesture nav bar, display cutouts, and soft IME keyboard
     * from overlapping the top app bar or hiding the chat input composer.
     */
    private void applySafeEdgeToEdgeAndImeInsets() {
        View rootView = findViewById(android.R.id.content);
        if (rootView == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                            | WindowInsetsCompat.Type.displayCutout()
                            | WindowInsetsCompat.Type.ime()
            );
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private void captureShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }
        String type = intent.getType();
        if (type == null) return;
        ZunivoNativePlugin.pendingShareMime = type;
        if ("text/plain".equals(type)) {
            ZunivoNativePlugin.pendingShareText = intent.getStringExtra(Intent.EXTRA_TEXT);
        } else if (type.startsWith("image/") || type.startsWith("video/")) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) {
                ZunivoNativePlugin.pendingShareUri = uri.toString();
            }
        }
    }
}
