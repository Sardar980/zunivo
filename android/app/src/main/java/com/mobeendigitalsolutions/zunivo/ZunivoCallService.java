package com.mobeendigitalsolutions.zunivo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

/**
 * ZUNIVO Native Android Foreground Call Service
 * Keeps voice/video calls active cleanly across Android 10 (API 29) through Android 16 (API 36).
 * Designed & Developed by Sardar Mobeen • Mobeen Digital Solutions
 */
public class ZunivoCallService extends Service {
    public static final String CHANNEL_ID = "zunivo_active_calls";
    public static final int NOTIFICATION_ID = 9801;
    public static final String EXTRA_TITLE = "call_title";
    public static final String EXTRA_ROOM_CODE = "room_code";
    public static final String EXTRA_IS_VIDEO = "is_video";

    @Override
    public void onCreate() {
        super.onCreate();
        createCallNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null && intent.hasExtra(EXTRA_TITLE)
                ? intent.getStringExtra(EXTRA_TITLE)
                : "ZUNIVO Active Call";
        String roomCode = intent != null && intent.hasExtra(EXTRA_ROOM_CODE)
                ? intent.getStringExtra(EXTRA_ROOM_CODE)
                : "";
        boolean isVideo = intent != null && intent.getBooleanExtra(EXTRA_IS_VIDEO, false);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText((isVideo ? "Video call active" : "Voice call active") + (roomCode.isEmpty() ? "" : " • Room " + roomCode))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pendingIntent)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int serviceType = isVideo
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            startForeground(NOTIFICATION_ID, notification, serviceType);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createCallNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "ZUNIVO Voice & Video Calls",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Ongoing ZUNIVO encrypted voice and video call controls");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}
