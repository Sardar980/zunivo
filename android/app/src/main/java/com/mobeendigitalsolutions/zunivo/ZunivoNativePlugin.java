package com.mobeendigitalsolutions.zunivo;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * ZUNIVO Native Android Bridge Plugin
 * Provides Android Keystore AES-256-GCM secure token storage, Foreground Call Service bridge,
 * adaptive screen/tablet capability metrics, Android notification settings & channel state,
 * active-conversation suppression tracking, and incoming Android Share Intent access.
 */
@CapacitorPlugin(name = "ZunivoNative")
public class ZunivoNativePlugin extends Plugin {
    private static final String KEYSTORE_ALIAS = "zunivo_secure_storage_aes256";
    private static final String PREFS_NAME = "zunivo_keystore_vault";
    public static String pendingShareText = null;
    public static String pendingShareUri = null;
    public static String pendingShareMime = null;
    public static String activeConversationId = "";
    public static boolean isAppInForeground = true;
    public static String latestRefreshedFcmToken = null;
    public static String pendingDeclinedCallId = null;

    private SecretKey getOrCreateKeystoreSecret() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEYSTORE_ALIAS)) {
            KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                    KEYSTORE_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build();
            keyGenerator.init(spec);
            return keyGenerator.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) ks.getEntry(KEYSTORE_ALIAS, null)).getSecretKey();
    }

    @PluginMethod
    public void saveSecureValue(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("key and value are required");
            return;
        }
        try {
            SecretKey secretKey = getOrCreateKeystoreSecret();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String encoded = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(key, encoded).apply();
            JSObject ret = new JSObject();
            ret.put("saved", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Keystore encryption failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecureValue(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("key is required");
            return;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String encoded = prefs.getString(key, null);
            JSObject ret = new JSObject();
            if (encoded == null || !encoded.contains(":")) {
                ret.put("value", JSObject.NULL);
                call.resolve(ret);
                return;
            }
            String[] parts = encoded.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] cipherBytes = Base64.decode(parts[1], Base64.NO_WRAP);
            SecretKey secretKey = getOrCreateKeystoreSecret();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
            String plaintext = new String(cipher.doFinal(cipherBytes), StandardCharsets.UTF_8);
            ret.put("value", plaintext);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Keystore decryption failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void startCallForegroundService(PluginCall call) {
        Intent serviceIntent = new Intent(getContext(), ZunivoCallService.class);
        serviceIntent.putExtra(ZunivoCallService.EXTRA_TITLE, call.getString("title", "ZUNIVO Call"));
        serviceIntent.putExtra(ZunivoCallService.EXTRA_ROOM_CODE, call.getString("roomCode", ""));
        serviceIntent.putExtra(ZunivoCallService.EXTRA_IS_VIDEO, call.getBoolean("isVideo", false));
        ContextCompat.startForegroundService(getContext(), serviceIntent);
        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopCallForegroundService(PluginCall call) {
        Intent serviceIntent = new Intent(getContext(), ZunivoCallService.class);
        getContext().stopService(serviceIntent);
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getDeviceCapabilities(PluginCall call) {
        Configuration cfg = getContext().getResources().getConfiguration();
        boolean isTablet = cfg.smallestScreenWidthDp >= 600;
        JSObject ret = new JSObject();
        ret.put("platform", "android");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("manufacturer", Build.MANUFACTURER);
        ret.put("model", Build.MODEL);
        ret.put("isTablet", isTablet);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPendingShareIntent(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("text", pendingShareText);
        ret.put("uri", pendingShareUri);
        ret.put("mimeType", pendingShareMime);
        pendingShareText = null;
        pendingShareUri = null;
        pendingShareMime = null;
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(android.net.Uri.fromParts("package", getContext().getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Android notification settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getNotificationPermissionStatus(PluginCall call) {
        boolean systemEnabled = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        boolean runtimeGranted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            runtimeGranted = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("systemEnabled", systemEnabled);
        ret.put("runtimeGranted", runtimeGranted);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void setActiveConversation(PluginCall call) {
        activeConversationId = call.getString("conversationId", "");
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void dismissCallNotification(PluginCall call) {
        String callId = call.getString("callId", "");
        if (callId != null && !callId.isEmpty()) {
            NotificationManagerCompat.from(getContext()).cancel(("call:" + callId).hashCode());
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingNativeState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("refreshedFcmToken", latestRefreshedFcmToken);
        ret.put("declinedCallId", pendingDeclinedCallId);
        latestRefreshedFcmToken = null;
        pendingDeclinedCallId = null;
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAndroidScreenCapture(PluginCall call) {
        try {
            if (ZunivoScreenCaptureService.isRunning) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                ret.put("serviceStarted", true);
                ret.put("alreadyRunning", true);
                ret.put("sdkInt", Build.VERSION.SDK_INT);
                call.resolve(ret);
                return;
            }
            android.media.projection.MediaProjectionManager mpm =
                    (android.media.projection.MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm == null) {
                JSObject ret = new JSObject();
                ret.put("granted", false);
                ret.put("reason", "MediaProjection service unavailable on this device.");
                call.resolve(ret);
                return;
            }
            // Android 14+ (API 34+) natively allows the user to choose "Share a single app" or "Share entire screen"
            Intent captureIntent = mpm.createScreenCaptureIntent();
            startActivityForResult(call, captureIntent, "handleScreenCaptureResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("reason", "Screen capture prompt failed: " + e.getMessage());
            call.resolve(ret);
        }
    }

    @com.getcapacitor.annotation.ActivityCallback
    private void handleScreenCaptureResult(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
            ZunivoScreenCaptureService.pendingResultCode = result.getResultCode();
            ZunivoScreenCaptureService.pendingResultData = result.getData();
            ZunivoScreenCaptureService.setFrameCallback(new ZunivoScreenCaptureService.FrameCallback() {
                @Override
                public void onFrame(String base64Jpeg, int width, int height, long timestampMs) {
                    JSObject payload = new JSObject();
                    payload.put("jpegBase64", base64Jpeg);
                    payload.put("width", width);
                    payload.put("height", height);
                    payload.put("ts", timestampMs);
                    notifyListeners("androidScreenFrame", payload);
                }

                @Override
                public void onStateChanged(String state, String reason) {
                    JSObject payload = new JSObject();
                    payload.put("state", state);
                    payload.put("reason", reason);
                    notifyListeners("androidScreenShareState", payload);
                }
            });

            Intent svc = new Intent(getContext(), ZunivoScreenCaptureService.class);
            ContextCompat.startForegroundService(getContext(), svc);
            ret.put("granted", true);
            ret.put("serviceStarted", true);
            ret.put("streamingNativeFrames", true);
            ret.put("singleAppPickerSupported", Build.VERSION.SDK_INT >= 34);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } else {
            ret.put("granted", false);
            ret.put("reason", "Screen sharing permission was declined.");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void pauseAndroidScreenCapture(PluginCall call) {
        ZunivoScreenCaptureService.setPaused(true);
        JSObject ret = new JSObject();
        ret.put("paused", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void resumeAndroidScreenCapture(PluginCall call) {
        ZunivoScreenCaptureService.setPaused(false);
        JSObject ret = new JSObject();
        ret.put("paused", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopAndroidScreenCapture(PluginCall call) {
        try {
            ZunivoScreenCaptureService.requestStopFromPlugin();
            ZunivoScreenCaptureService.setFrameCallback(null);
            Intent svc = new Intent(getContext(), ZunivoScreenCaptureService.class);
            getContext().stopService(svc);
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }
}
