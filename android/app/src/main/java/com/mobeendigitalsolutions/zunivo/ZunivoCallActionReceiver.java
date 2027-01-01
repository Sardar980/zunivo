package com.mobeendigitalsolutions.zunivo;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.core.app.NotificationManagerCompat;

/**
 * Handles Decline / Dismiss action clicks directly from ZUNIVO incoming-call notifications.
 */
public class ZunivoCallActionReceiver extends BroadcastReceiver {
    public static final String ACTION_DECLINE_CALL = "com.mobeendigitalsolutions.zunivo.ACTION_DECLINE_CALL";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_NOTIFICATION_ID = "notificationId";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (ACTION_DECLINE_CALL.equals(intent.getAction())) {
            int notifId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
            String callId = intent.getStringExtra(EXTRA_CALL_ID);
            if (notifId != -1) {
                NotificationManagerCompat.from(context).cancel(notifId);
            }
            if (callId != null && !callId.isEmpty()) {
                ZunivoNativePlugin.pendingDeclinedCallId = callId;
            }
        }
    }
}
