package com.mobeendigitalsolutions.zunivo;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * ZUNIVO Native Firebase Cloud Messaging Service.
 * Handles high-priority FCM HTTP v1 data payloads across foreground, background, minimized,
 * terminated, and lock-screen states with active-chat suppression, lock-screen preview controls,
 * and Answer/Decline incoming call notifications.
 */
public class ZunivoFirebaseMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        ZunivoNativePlugin.latestRefreshedFcmToken = token;
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        ZunivoNotificationChannels.ensureAll(this);

        Map<String, String> data = remoteMessage.getData();
        if (data.isEmpty()) return;

        String eventType = safeStr(data.get("eventType"), "message");
        String title = safeStr(data.get("title"), "ZUNIVO");
        String body = safeStr(data.get("body"), "New activity on ZUNIVO");
        String redactedBody = safeStr(data.get("redactedBody"), "New notification");
        String deepLink = safeStr(data.get("deepLink"), "/notifications");
        String channelId = safeStr(data.get("channelId"), ZunivoNotificationChannels.MESSAGES);
        String conversationId = safeStr(data.get("conversationId"), "");
        String callId = safeStr(data.get("callId"), "");
        String roomCode = safeStr(data.get("roomCode"), "");
        boolean lockscreenPreviews = !"false".equalsIgnoreCase(data.get("lockscreenPreviews"));
        boolean vibrationEnabled = !"false".equalsIgnoreCase(data.get("vibrationEnabled"));
        int unreadCount = 1;
        try {
            unreadCount = Math.max(1, Integer.parseInt(safeStr(data.get("unreadCount"), "1")));
        } catch (NumberFormatException ignored) {}

        // Handle call ended / declined -> immediately cancel the active incoming-call notification
        if ("call_ended".equals(eventType) || "call_declined".equals(eventType)) {
            if (!callId.isEmpty()) {
                NotificationManagerCompat.from(this).cancel(("call:" + callId).hashCode());
            }
            return;
        }

        // Suppress noisy message notifications when user is actively viewing that exact conversation in foreground
        if ("message".equals(eventType)
                && !conversationId.isEmpty()
                && conversationId.equals(ZunivoNativePlugin.activeConversationId)
                && ZunivoNativePlugin.isAppInForeground) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        int notificationId = computeNotificationId(eventType, callId, conversationId, data.get("dedupeKey"));

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setAction(Intent.ACTION_VIEW);
        openIntent.setData(Uri.parse("zunivo://" + deepLink.replaceFirst("^/+", "")));
        openIntent.putExtra(MainActivity.EXTRA_DEEP_LINK, deepLink);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent openPending = PendingIntent.getActivity(
                this,
                notificationId,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(!"call_incoming".equals(eventType))
                .setContentIntent(openPending)
                .setNumber(unreadCount)
                .setVisibility(lockscreenPreviews ? NotificationCompat.VISIBILITY_PUBLIC : NotificationCompat.VISIBILITY_PRIVATE);

        if (!lockscreenPreviews) {
            Notification publicVersion = new NotificationCompat.Builder(this, channelId)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle("ZUNIVO")
                    .setContentText(redactedBody)
                    .build();
            builder.setPublicVersion(publicVersion);
        }

        if (!vibrationEnabled) {
            builder.setVibrate(new long[]{0L});
        }

        if ("call_incoming".equals(eventType)) {
            builder.setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_CALL)
                    .setOngoing(true)
                    .setTimeoutAfter(45_000L)
                    .setFullScreenIntent(openPending, true);

            // Answer Action
            String answerLink = "/calls?room=" + Uri.encode(roomCode) + "&callId=" + Uri.encode(callId) + "&action=answer";
            Intent answerIntent = new Intent(this, MainActivity.class);
            answerIntent.setAction(Intent.ACTION_VIEW);
            answerIntent.setData(Uri.parse("zunivo://" + answerLink.replaceFirst("^/+", "")));
            answerIntent.putExtra(MainActivity.EXTRA_DEEP_LINK, answerLink);
            answerIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent answerPending = PendingIntent.getActivity(
                    this,
                    notificationId + 1,
                    answerIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(android.R.drawable.ic_menu_call, "Answer", answerPending);

            // Decline Action
            Intent declineIntent = new Intent(this, ZunivoCallActionReceiver.class);
            declineIntent.setAction(ZunivoCallActionReceiver.ACTION_DECLINE_CALL);
            declineIntent.putExtra(ZunivoCallActionReceiver.EXTRA_CALL_ID, callId);
            declineIntent.putExtra(ZunivoCallActionReceiver.EXTRA_NOTIFICATION_ID, notificationId);
            PendingIntent declinePending = PendingIntent.getBroadcast(
                    this,
                    notificationId + 2,
                    declineIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Decline", declinePending);
        } else {
            builder.setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory("message".equals(eventType) ? NotificationCompat.CATEGORY_MESSAGE : NotificationCompat.CATEGORY_SOCIAL);
        }

        NotificationManagerCompat.from(this).notify(notificationId, builder.build());
    }

    private int computeNotificationId(String eventType, String callId, String conversationId, String dedupeKey) {
        if ("call_incoming".equals(eventType) && !callId.isEmpty()) {
            return ("call:" + callId).hashCode();
        }
        if (dedupeKey != null && !dedupeKey.isEmpty()) {
            return dedupeKey.hashCode();
        }
        if (!conversationId.isEmpty()) {
            return ("conv:" + conversationId).hashCode();
        }
        return (int) (System.currentTimeMillis() & 0x7fffffff);
    }

    private String safeStr(String val, String fallback) {
        return (val == null || val.trim().isEmpty()) ? fallback : val.trim();
    }
}
