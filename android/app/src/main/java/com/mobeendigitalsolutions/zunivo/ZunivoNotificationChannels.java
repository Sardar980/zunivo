package com.mobeendigitalsolutions.zunivo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

/**
 * Creates and maintains all ZUNIVO WhatsApp-style Android notification channels (API 29-36).
 */
public final class ZunivoNotificationChannels {
    public static final String MESSAGES = "zunivo_messages";
    public static final String MESSAGES_SILENT = "zunivo_messages_silent";
    public static final String GROUP_MESSAGES = "zunivo_group_messages";
    public static final String INCOMING_CALLS = "zunivo_incoming_calls";
    public static final String MISSED_CALLS = "zunivo_missed_calls";
    public static final String SOCIAL_ALERTS = "zunivo_social_alerts";
    public static final String ACTIVE_CALLS = "zunivo_active_calls";

    private ZunivoNotificationChannels() {}

    public static void ensureAll(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;

        String pkg = context.getPackageName();
        Uri msgSound = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + pkg + "/" + R.raw.zunivo_message_tone);
        Uri pingSound = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + pkg + "/" + R.raw.zunivo_notification_ping);
        Uri ringSound = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + pkg + "/" + R.raw.zunivo_call_ringtone);

        AudioAttributes notifAttr = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        AudioAttributes ringAttr = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        // 1. Direct Messages
        NotificationChannel chMessages = new NotificationChannel(
                MESSAGES, "Direct Messages", NotificationManager.IMPORTANCE_HIGH
        );
        chMessages.setDescription("Incoming private one-to-one messages on ZUNIVO.");
        chMessages.setSound(msgSound, notifAttr);
        chMessages.enableVibration(true);
        chMessages.setVibrationPattern(new long[]{0, 140, 80, 140});
        chMessages.setShowBadge(true);
        chMessages.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(chMessages);

        // 2. Silent Messages (when user disables sound in Notification Settings)
        NotificationChannel chSilent = new NotificationChannel(
                MESSAGES_SILENT, "Silent Messages", NotificationManager.IMPORTANCE_DEFAULT
        );
        chSilent.setDescription("Messages delivered silently without alert sound.");
        chSilent.setSound(null, null);
        chSilent.enableVibration(false);
        chSilent.setShowBadge(true);
        chSilent.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(chSilent);

        // 3. Group Messages
        NotificationChannel chGroups = new NotificationChannel(
                GROUP_MESSAGES, "Group Conversations", NotificationManager.IMPORTANCE_HIGH
        );
        chGroups.setDescription("Incoming group chat messages and mentions.");
        chGroups.setSound(msgSound, notifAttr);
        chGroups.enableVibration(true);
        chGroups.setVibrationPattern(new long[]{0, 120, 90, 120});
        chGroups.setShowBadge(true);
        chGroups.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(chGroups);

        // 4. Incoming Voice & Video Calls
        NotificationChannel chCalls = new NotificationChannel(
                INCOMING_CALLS, "Incoming Voice & Video Calls", NotificationManager.IMPORTANCE_HIGH
        );
        chCalls.setDescription("High-priority incoming ZUNIVO voice and video call alerts.");
        chCalls.setSound(ringSound, ringAttr);
        chCalls.enableVibration(true);
        chCalls.setVibrationPattern(new long[]{0, 600, 400, 600, 400, 600});
        chCalls.setShowBadge(true);
        chCalls.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(chCalls);

        // 5. Missed Calls
        NotificationChannel chMissed = new NotificationChannel(
                MISSED_CALLS, "Missed Calls", NotificationManager.IMPORTANCE_HIGH
        );
        chMissed.setDescription("Missed voice and video call notifications.");
        chMissed.setSound(pingSound, notifAttr);
        chMissed.enableVibration(true);
        chMissed.setShowBadge(true);
        nm.createNotificationChannel(chMissed);

        // 6. Friend Requests & Social Activity
        NotificationChannel chSocial = new NotificationChannel(
                SOCIAL_ALERTS, "Friend Requests & Activity", NotificationManager.IMPORTANCE_DEFAULT
        );
        chSocial.setDescription("Friend requests, acceptances, security and system notifications.");
        chSocial.setSound(pingSound, notifAttr);
        chSocial.enableVibration(true);
        chSocial.setShowBadge(true);
        nm.createNotificationChannel(chSocial);

        // 7. Ongoing Active Calls Foreground Service
        NotificationChannel chActive = new NotificationChannel(
                ACTIVE_CALLS, "Active Voice & Video Calls", NotificationManager.IMPORTANCE_LOW
        );
        chActive.setDescription("Ongoing call status while connected to a ZUNIVO call.");
        chActive.setSound(null, null);
        chActive.setShowBadge(false);
        nm.createNotificationChannel(chActive);
    }
}
