package com.mobeendigitalsolutions.zunivo;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ZunivoNativePlugin.class);
        super.onCreate(savedInstanceState);
        captureShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        captureShareIntent(intent);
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
