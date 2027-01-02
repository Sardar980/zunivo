package com.mobeendigitalsolutions.zunivo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * ZUNIVO v4.0.0 Real Native Android MediaProjection Screen Capture Service.
 *
 * Captures real OS-level screen frames (full device or Android 14+ single-app picker)
 * via MediaProjection -> VirtualDisplay -> ImageReader (RGBA_8888), adapts cleanly to
 * orientation changes, screen lock/unlock, pause/resume, and OS revocation, and streams
 * adaptive JPEG frames to the Capacitor WebRTC bridge so CallContext publishes a genuine
 * outgoing MediaStreamTrack over RTCPeerConnection to remote 1:1 and group participants.
 */
public class ZunivoScreenCaptureService extends Service {
    public static final String CHANNEL_ID = "zunivo_screen_share";
    public static final int NOTIFICATION_ID = 4402;
    public static final String ACTION_STOP = "com.mobeendigitalsolutions.zunivo.ACTION_STOP_SCREEN_SHARE";
    public static final String ACTION_TOGGLE_PAUSE = "com.mobeendigitalsolutions.zunivo.ACTION_TOGGLE_PAUSE_SCREEN_SHARE";

    public interface FrameCallback {
        void onFrame(String base64Jpeg, int width, int height, long timestampMs);
        void onStateChanged(String state, String reason);
    }

    public static volatile boolean isRunning = false;
    public static volatile boolean isUserPaused = false;
    public static volatile boolean isScreenLocked = false;
    public static volatile int pendingResultCode = 0;
    public static volatile Intent pendingResultData = null;
    private static volatile FrameCallback frameCallback = null;
    private static volatile ZunivoScreenCaptureService activeInstance = null;

    private static final int MAX_CAPTURE_EDGE = 960;
    private static final long MIN_FRAME_INTERVAL_MS = 80L; // ~12.5 fps smooth + battery-friendly
    private static final int JPEG_QUALITY = 68;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private final AtomicBoolean encodingFrame = new AtomicBoolean(false);
    private volatile long lastFrameSentAt = 0L;
    private int captureWidth = 720;
    private int captureHeight = 1280;
    private int densityDpi = 320;
    private boolean screenReceiverRegistered = false;

    private final BroadcastReceiver screenStateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || intent.getAction() == null) return;
            String act = intent.getAction();
            if (Intent.ACTION_SCREEN_OFF.equals(act)) {
                isScreenLocked = true;
                updateNotification();
                notifyState("paused_screen_locked", "Screen locked — screen sharing paused automatically.");
            } else if (Intent.ACTION_USER_PRESENT.equals(act) || Intent.ACTION_SCREEN_ON.equals(act)) {
                isScreenLocked = false;
                updateNotification();
                if (!isUserPaused) {
                    notifyState("active", "Screen unlocked — screen sharing resumed.");
                }
            }
        }
    };

    public static void setFrameCallback(@Nullable FrameCallback cb) {
        frameCallback = cb;
    }

    public static void setPaused(boolean paused) {
        isUserPaused = paused;
        ZunivoScreenCaptureService inst = activeInstance;
        if (inst != null) {
            inst.updateNotification();
        }
        notifyState(paused ? "paused" : "active", paused ? "Screen sharing paused." : "Screen sharing resumed.");
    }

    public static void requestStopFromPlugin() {
        ZunivoScreenCaptureService inst = activeInstance;
        if (inst != null) {
            inst.teardownProjectionAndStop("stopped_by_user", "Screen sharing stopped.");
        } else {
            isRunning = false;
            isUserPaused = false;
            isScreenLocked = false;
            pendingResultCode = 0;
            pendingResultData = null;
        }
    }

    private static void notifyState(String state, String reason) {
        FrameCallback cb = frameCallback;
        if (cb != null) {
            cb.onStateChanged(state, reason);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createNotificationChannel();
        captureThread = new HandlerThread("ZunivoScreenCaptureThread");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());

        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenStateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenStateReceiver, filter);
            }
            screenReceiverRegistered = true;
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            teardownProjectionAndStop("stopped_from_notification", "Screen sharing stopped from notification.");
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_TOGGLE_PAUSE.equals(intent.getAction())) {
            setPaused(!isUserPaused);
            return START_NOT_STICKY;
        }

        // Android 10-16 requires startForeground(FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION) BEFORE getMediaProjection
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        if (mediaProjection != null) {
            // Prevent duplicate MediaProjection session
            isRunning = true;
            notifyState("active", "Screen sharing already active.");
            return START_NOT_STICKY;
        }

        int code = pendingResultCode;
        Intent data = pendingResultData;
        pendingResultCode = 0;
        pendingResultData = null;

        if (code == 0 || data == null) {
            teardownProjectionAndStop("error", "Missing MediaProjection permission token.");
            return START_NOT_STICKY;
        }

        try {
            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm == null) {
                teardownProjectionAndStop("error", "MediaProjectionManager unavailable on device.");
                return START_NOT_STICKY;
            }
            mediaProjection = mpm.getMediaProjection(code, data);
            if (mediaProjection == null) {
                teardownProjectionAndStop("error", "System denied MediaProjection token.");
                return START_NOT_STICKY;
            }

            isUserPaused = false;
            isScreenLocked = false;
            isRunning = true;

            // Register MediaProjection.Callback BEFORE createVirtualDisplay (mandatory on Android 14+ / API 34+)
            mediaProjection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    teardownProjectionAndStop("revoked_by_os", "Screen sharing ended by Android system.");
                }

                @Override
                public void onCapturedContentResize(int width, int height) {
                    if (width > 0 && height > 0) {
                        resizeCaptureSurface(width, height);
                    }
                }

                @Override
                public void onCapturedContentVisibilityChanged(boolean isVisible) {
                    if (!isVisible) {
                        notifyState("paused_visibility", "Shared app is currently hidden.");
                    } else if (!isUserPaused && !isScreenLocked) {
                        notifyState("active", "Shared app is visible.");
                    }
                }
            }, new Handler(Looper.getMainLooper()));

            computeCurrentDisplayDimensions();
            setupVirtualDisplay();
            notifyState("active", "Real-time Android screen capture active.");
        } catch (Exception e) {
            teardownProjectionAndStop("error", "Failed to start MediaProjection: " + e.getMessage());
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!isRunning || mediaProjection == null) return;
        int prevW = captureWidth;
        int prevH = captureHeight;
        computeCurrentDisplayDimensions();
        if (captureWidth != prevW || captureHeight != prevH) {
            resizeCaptureSurface(captureWidth, captureHeight);
        }
    }

    private void computeCurrentDisplayDimensions() {
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        int rawW = Math.max(metrics.widthPixels, 360);
        int rawH = Math.max(metrics.heightPixels, 360);
        densityDpi = Math.max(metrics.densityDpi, 160);

        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            android.graphics.Rect bounds = wm.getCurrentWindowMetrics().getBounds();
            if (bounds.width() > 0 && bounds.height() > 0) {
                rawW = bounds.width();
                rawH = bounds.height();
            }
        }
        applyScaledDimensions(rawW, rawH);
    }

    private void applyScaledDimensions(int rawW, int rawH) {
        int maxSide = Math.max(rawW, rawH);
        float scale = maxSide > MAX_CAPTURE_EDGE ? ((float) MAX_CAPTURE_EDGE / (float) maxSide) : 1.0f;
        int w = Math.max(240, Math.round(rawW * scale));
        int h = Math.max(240, Math.round(rawH * scale));
        // Keep even dimensions for WebRTC H.264/VP8 encoder compatibility
        captureWidth = (w % 2 == 0) ? w : (w - 1);
        captureHeight = (h % 2 == 0) ? h : (h - 1);
    }

    private void setupVirtualDisplay() {
        if (mediaProjection == null || captureHandler == null) return;
        if (imageReader != null) {
            try {
                imageReader.setOnImageAvailableListener(null, null);
                imageReader.close();
            } catch (Exception ignored) {
            }
            imageReader = null;
        }

        imageReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
        imageReader.setOnImageAvailableListener(reader -> {
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null) return;
                if (!isRunning || isUserPaused || isScreenLocked) return;

                long now = System.currentTimeMillis();
                if (now - lastFrameSentAt < MIN_FRAME_INTERVAL_MS) return;
                if (!encodingFrame.compareAndSet(false, true)) return;

                try {
                    lastFrameSentAt = now;
                    int imgW = image.getWidth();
                    int imgH = image.getHeight();
                    Image.Plane[] planes = image.getPlanes();
                    if (planes == null || planes.length == 0) return;

                    ByteBuffer buffer = planes[0].getBuffer();
                    int pixelStride = planes[0].getPixelStride();
                    int rowStride = planes[0].getRowStride();
                    int rowPadding = rowStride - pixelStride * imgW;
                    int paddedWidth = imgW + (pixelStride > 0 ? rowPadding / pixelStride : 0);

                    Bitmap rawBitmap = Bitmap.createBitmap(paddedWidth, imgH, Bitmap.Config.ARGB_8888);
                    rawBitmap.copyPixelsFromBuffer(buffer);

                    Bitmap finalBitmap = rawBitmap;
                    if (paddedWidth != imgW) {
                        finalBitmap = Bitmap.createBitmap(rawBitmap, 0, 0, imgW, imgH);
                        rawBitmap.recycle();
                    }

                    ByteArrayOutputStream baos = new ByteArrayOutputStream(32768);
                    finalBitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos);
                    finalBitmap.recycle();

                    String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                    FrameCallback cb = frameCallback;
                    if (cb != null && isRunning) {
                        cb.onFrame(b64, imgW, imgH, now);
                    }
                } finally {
                    encodingFrame.set(false);
                }
            } catch (Exception ignored) {
                encodingFrame.set(false);
            } finally {
                if (image != null) {
                    try {
                        image.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        }, captureHandler);

        if (virtualDisplay == null) {
            virtualDisplay = mediaProjection.createVirtualDisplay(
                    "ZunivoScreenShare",
                    captureWidth,
                    captureHeight,
                    densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    imageReader.getSurface(),
                    null,
                    captureHandler
            );
        } else {
            virtualDisplay.resize(captureWidth, captureHeight, densityDpi);
            virtualDisplay.setSurface(imageReader.getSurface());
        }
    }

    private void resizeCaptureSurface(int rawW, int rawH) {
        if (captureHandler == null) return;
        captureHandler.post(() -> {
            if (!isRunning || mediaProjection == null) return;
            applyScaledDimensions(rawW, rawH);
            setupVirtualDisplay();
        });
    }

    private void teardownProjectionAndStop(String finalState, String reason) {
        boolean wasRunning = isRunning;
        isRunning = false;
        isUserPaused = false;
        isScreenLocked = false;

        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {
            }
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.setOnImageAvailableListener(null, null);
                imageReader.close();
            } catch (Exception ignored) {
            }
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {
            }
            mediaProjection = null;
        }
        if (wasRunning) {
            notifyState(finalState, reason);
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
                this, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Intent stopIntent = new Intent(this, ZunivoScreenCaptureService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
                this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Intent pauseIntent = new Intent(this, ZunivoScreenCaptureService.class);
        pauseIntent.setAction(ACTION_TOGGLE_PAUSE);
        PendingIntent pausePi = PendingIntent.getService(
                this, 2, pauseIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        String title = isUserPaused || isScreenLocked
                ? "ZUNIVO Screen Sharing Paused"
                : "ZUNIVO Screen Sharing Live";
        String body = isScreenLocked
                ? "Paused while device is locked."
                : isUserPaused
                    ? "Tap Resume to continue sharing your screen."
                    : "Your screen is streaming live in your call. Tap to return.";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(android.R.drawable.ic_menu_share)
                .setContentIntent(openPi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .addAction(0, isUserPaused ? "Resume" : "Pause", pausePi)
                .addAction(0, "Stop Sharing", stopPi)
                .build();
    }

    private void updateNotification() {
        if (!isRunning) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    @Override
    public void onDestroy() {
        activeInstance = null;
        if (screenReceiverRegistered) {
            try {
                unregisterReceiver(screenStateReceiver);
            } catch (Exception ignored) {
            }
            screenReceiverRegistered = false;
        }
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {
            }
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.close();
            } catch (Exception ignored) {
            }
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {
            }
            mediaProjection = null;
        }
        if (captureThread != null) {
            captureThread.quitSafely();
            captureThread = null;
        }
        isRunning = false;
        isUserPaused = false;
        isScreenLocked = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "ZUNIVO Screen Sharing",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Visible while you are sharing your screen in a ZUNIVO call or meeting.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}
