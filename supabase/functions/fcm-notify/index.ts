import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonRes(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function b64Url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem: string): Uint8Array {
  const clean = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getGoogleAccessToken(sa: { client_email: string; private_key: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64Url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  const assertion = `${signingInput}.${b64Url(new Uint8Array(sig))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(`FCM OAuth2 token exchange failed (HTTP ${tokenRes.status})`);
  }
  return String(tokenJson.access_token);
}

function parseTimeToMinutes(val: string | null | undefined, fallback: number): number {
  if (!val) return fallback;
  const m = String(val).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isInQuietHours(prefs: Record<string, unknown> | null): boolean {
  if (!prefs || prefs.quiet_hours_enabled !== true) return false;
  const offsetMin = Number(prefs.timezone_offset_minutes ?? 0);
  const nowUtc = new Date();
  const localMs = nowUtc.getTime() - offsetMin * 60_000;
  const local = new Date(localMs);
  const currentMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  const startMin = parseTimeToMinutes(prefs.quiet_hours_start as string | undefined, 22 * 60);
  const endMin = parseTimeToMinutes(prefs.quiet_hours_end as string | undefined, 7 * 60);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight quiet hours (e.g. 22:00 -> 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

function isCategoryAllowed(
  prefs: Record<string, unknown> | null,
  eventType: string,
  isGroup: boolean,
  isVideoCall: boolean,
): { allowed: boolean; reason?: string } {
  if (!prefs) return { allowed: true };
  if (prefs.push_enabled === false) return { allowed: false, reason: "all_notifications_disabled" };

  if (eventType === "message") {
    if (isGroup && prefs.group_messages_enabled === false) {
      return { allowed: false, reason: "group_messages_disabled" };
    }
    if (!isGroup && prefs.messages_enabled === false) {
      return { allowed: false, reason: "messages_disabled" };
    }
  } else if (eventType === "call_incoming") {
    if (prefs.calls_enabled === false) return { allowed: false, reason: "calls_disabled" };
    if (isVideoCall && prefs.video_calls_enabled === false) return { allowed: false, reason: "video_calls_disabled" };
    if (!isVideoCall && prefs.voice_calls_enabled === false) return { allowed: false, reason: "voice_calls_disabled" };
  } else if (eventType === "call_missed") {
    if (prefs.missed_calls_enabled === false) return { allowed: false, reason: "missed_calls_disabled" };
  } else if (eventType === "friend_request" || eventType === "friend_accepted") {
    if (prefs.friend_requests_enabled === false) return { allowed: false, reason: "friend_requests_disabled" };
  } else if (eventType !== "call_ended" && eventType !== "call_declined" && eventType !== "self_test") {
    if (prefs.other_activity_enabled === false) return { allowed: false, reason: "other_activity_disabled" };
  }

  // Quiet hours suppress alerts except explicit call cancellation/self_test
  if (eventType !== "call_ended" && eventType !== "call_declined" && eventType !== "self_test" && isInQuietHours(prefs)) {
    return { allowed: false, reason: "quiet_hours_active" };
  }

  return { allowed: true };
}

async function sendFcmWithRetry(
  projectId: string,
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; invalidToken: boolean }> {
  const delays = [0, 250, 750];
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt] > 0) await new Promise((r) => setTimeout(r, delays[attempt]));
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) return { ok: true, status: res.status, invalidToken: false };
    const text = await res.text().catch(() => "");
    const invalidToken =
      res.status === 404 ||
      text.includes("UNREGISTERED") ||
      text.includes("INVALID_ARGUMENT") ||
      text.includes("Requested entity was not found");
    if (invalidToken) return { ok: false, status: res.status, invalidToken: true };
    if (res.status < 500 && res.status !== 429) {
      return { ok: false, status: res.status, invalidToken: false };
    }
  }
  return { ok: false, status: 503, invalidToken: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return jsonRes({ error: "UNAUTHORIZED" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return jsonRes({ error: "UNAUTHORIZED" }, 401);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const fcmJsonRaw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");

    if (body.action === "status") {
      return jsonRes({
        configured: Boolean(fcmJsonRaw),
        protocol: "FCM HTTP v1 (RS256 OAuth2)",
        requiredSecret: "FCM_SERVICE_ACCOUNT_JSON",
        requiredAndroidFile: "android/app/google-services.json",
        channels: [
          "zunivo_messages",
          "zunivo_messages_silent",
          "zunivo_group_messages",
          "zunivo_incoming_calls",
          "zunivo_missed_calls",
          "zunivo_social_alerts",
          "zunivo_active_calls",
        ],
      });
    }

    const eventType = String(body.eventType ?? "").trim();
    if (
      ![
        "message",
        "call_incoming",
        "call_missed",
        "call_ended",
        "call_declined",
        "friend_request",
        "friend_accepted",
        "self_test",
      ].includes(eventType)
    ) {
      return jsonRes(
        {
          error: "INVALID_EVENT_TYPE",
          message: "Arbitrary notifications are disabled. Supply a verified eventType and database entity ID.",
        },
        400,
      );
    }

    const admin = createClient(supabaseUrl, serviceRole);
    const { data: actorProf } = await admin
      .from("profiles")
      .select("id, display_name, username, avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    const actorName = actorProf?.display_name || actorProf?.username || "ZUNIVO Member";
    const actorAvatar = actorProf?.avatar_url || "";

    interface TargetNotification {
      recipientId: string;
      category: string;
      title: string;
      body: string;
      redactedBody: string;
      deepLink: string;
      dedupeKey: string;
      isGroup: boolean;
      isVideoCall: boolean;
      channelId: string;
      highPriority: boolean;
      metadata: Record<string, unknown>;
    }

    const targets: TargetNotification[] = [];

    if (eventType === "message") {
      const messageId = String(body.messageId ?? "").trim();
      if (!messageId) return jsonRes({ error: "MISSING_MESSAGE_ID" }, 400);

      const { data: msg } = await admin
        .from("messages")
        .select("id, conversation_id, sender_id, message_type, body, is_e2ee, media_filename, reply_to_id")
        .eq("id", messageId)
        .maybeSingle();

      if (!msg || msg.sender_id !== user.id) {
        return jsonRes({ error: "FORBIDDEN_EVENT_ACCESS", message: "Only the message sender may trigger message notifications." }, 403);
      }

      const { data: conv } = await admin
        .from("conversations")
        .select("id, type, title")
        .eq("id", msg.conversation_id)
        .maybeSingle();
      if (!conv) return jsonRes({ error: "CONVERSATION_NOT_FOUND" }, 404);

      const isGroup = conv.type === "group";
      const { data: parts } = await admin
        .from("conversation_participants")
        .select("user_id, is_muted, deleted_at, status")
        .eq("conversation_id", msg.conversation_id)
        .neq("user_id", user.id)
        .is("deleted_at", null);

      let preview = "Sent a new message";
      if (msg.is_e2ee) {
        preview = msg.message_type === "text" ? "Encrypted message" : `Encrypted ${msg.message_type}`;
      } else if (msg.message_type === "image") {
        preview = "Photo";
      } else if (msg.message_type === "video") {
        preview = "Video";
      } else if (msg.message_type === "voice") {
        preview = "Voice message";
      } else if (msg.message_type === "document") {
        preview = msg.media_filename ? `Document: ${msg.media_filename}` : "Document";
      } else if (msg.body) {
        preview = String(msg.body).slice(0, 140);
      }

      for (const p of parts ?? []) {
        if (p.is_muted) {
          await admin.from("notification_delivery_audit").insert({
            recipient_id: p.user_id,
            actor_id: user.id,
            category: "message",
            dedupe_key: `msg:${msg.id}`,
            delivery_status: "skipped_muted",
            reason: "conversation_muted",
          });
          continue;
        }
        // Mutual block enforcement
        const { data: blk } = await admin
          .from("user_blocks")
          .select("id")
          .or(`and(blocker_id.eq.${p.user_id},blocked_id.eq.${user.id}),and(blocker_id.eq.${user.id},blocked_id.eq.${p.user_id})`)
          .limit(1);
        if (blk && blk.length > 0) continue;

        targets.push({
          recipientId: p.user_id,
          category: "message",
          title: isGroup ? `${conv.title || "Group Chat"}` : actorName,
          body: isGroup ? `${actorName}: ${preview}` : preview,
          redactedBody: isGroup ? `New message in ${conv.title || "group"}` : "New message",
          deepLink: `/chats?c=${encodeURIComponent(msg.conversation_id)}`,
          dedupeKey: `msg:${msg.id}`,
          isGroup,
          isVideoCall: false,
          channelId: isGroup ? "zunivo_group_messages" : "zunivo_messages",
          highPriority: true,
          metadata: {
            eventType: "message",
            messageId: msg.id,
            conversationId: msg.conversation_id,
            senderName: actorName,
            senderAvatar: actorAvatar,
            isGroup,
            replyToId: msg.reply_to_id || "",
          },
        });
      }
    } else if (eventType.startsWith("call_")) {
      const callId = String(body.callId ?? "").trim();
      if (!callId) return jsonRes({ error: "MISSING_CALL_ID" }, 400);

      const { data: call } = await admin
        .from("calls")
        .select("id, host_id, co_host_ids, call_type, title, room_code, status")
        .eq("id", callId)
        .maybeSingle();

      if (!call) return jsonRes({ error: "CALL_NOT_FOUND" }, 404);

      const { data: cParts } = await admin
        .from("call_participants")
        .select("user_id")
        .eq("call_id", call.id);
      const participantIds = new Set<string>((cParts ?? []).map((r) => r.user_id));
      if (call.host_id) participantIds.add(call.host_id);

      if (!participantIds.has(user.id)) {
        return jsonRes({ error: "FORBIDDEN_EVENT_ACCESS", message: "Only call participants may dispatch call alerts." }, 403);
      }

      const isVideoCall = String(call.call_type || "").includes("video");
      const label = isVideoCall ? "video call" : "voice call";

      for (const recipientId of participantIds) {
        if (recipientId === user.id) continue;
        const { data: blk } = await admin
          .from("user_blocks")
          .select("id")
          .or(`and(blocker_id.eq.${recipientId},blocked_id.eq.${user.id}),and(blocker_id.eq.${user.id},blocked_id.eq.${recipientId})`)
          .limit(1);
        if (blk && blk.length > 0) continue;

        let title = actorName;
        let msgBody = `Incoming ${label}`;
        let channelId = "zunivo_incoming_calls";
        let category = "call";
        let deepLink = `/calls?room=${encodeURIComponent(call.room_code)}&callId=${encodeURIComponent(call.id)}`;

        if (eventType === "call_missed") {
          title = `Missed ${label}`;
          msgBody = `You missed a ${label} from ${actorName}`;
          channelId = "zunivo_missed_calls";
          category = "missed_call";
          deepLink = "/calls";
        } else if (eventType === "call_ended" || eventType === "call_declined") {
          title = `${actorName}`;
          msgBody = eventType === "call_declined" ? `Declined ${label}` : `Ended ${label}`;
          channelId = "zunivo_missed_calls";
          category = "call_status";
          deepLink = "/calls";
        }

        targets.push({
          recipientId,
          category,
          title,
          body: msgBody,
          redactedBody: eventType === "call_incoming" ? `Incoming ${label}` : msgBody,
          deepLink,
          dedupeKey: `call:${eventType}:${call.id}`,
          isGroup: false,
          isVideoCall,
          channelId,
          highPriority: true,
          metadata: {
            eventType,
            callId: call.id,
            roomCode: call.room_code,
            callType: call.call_type,
            callerName: actorName,
            callerAvatar: actorAvatar,
            isVideo: isVideoCall,
          },
        });
      }
    } else if (eventType === "friend_request" || eventType === "friend_accepted") {
      const requestId = String(body.requestId ?? "").trim();
      if (!requestId) return jsonRes({ error: "MISSING_REQUEST_ID" }, 400);

      const { data: fr } = await admin
        .from("friend_requests")
        .select("id, sender_id, recipient_id, status")
        .eq("id", requestId)
        .maybeSingle();

      if (!fr) return jsonRes({ error: "FRIEND_REQUEST_NOT_FOUND" }, 404);

      const isReqSender = eventType === "friend_request" && fr.sender_id === user.id;
      const isReqAccepter = eventType === "friend_accepted" && fr.recipient_id === user.id;
      if (!isReqSender && !isReqAccepter) {
        return jsonRes({ error: "FORBIDDEN_EVENT_ACCESS", message: "Not authorized to notify for this friend request." }, 403);
      }

      const recipientId = eventType === "friend_request" ? fr.recipient_id : fr.sender_id;
      targets.push({
        recipientId,
        category: eventType === "friend_request" ? "friend_request" : "social",
        title: eventType === "friend_request" ? "New Friend Request" : "Friend Request Accepted",
        body:
          eventType === "friend_request"
            ? `${actorName} (@${actorProf?.username || "member"}) sent you a friend request.`
            : `${actorName} accepted your friend request. You can now chat and call.`,
        redactedBody: eventType === "friend_request" ? "New friend request" : "Friend request accepted",
        deepLink: eventType === "friend_request" ? `/friends?tab=incoming&req=${encodeURIComponent(fr.id)}` : "/friends",
        dedupeKey: `fr:${eventType}:${fr.id}`,
        isGroup: false,
        isVideoCall: false,
        channelId: "zunivo_social_alerts",
        highPriority: false,
        metadata: {
          eventType,
          requestId: fr.id,
          senderName: actorName,
          senderAvatar: actorAvatar,
        },
      });
    } else if (eventType === "self_test") {
      // Strictly self-only controlled test notification
      const nonce = String(body.nonce ?? Date.now()).slice(0, 64);
      targets.push({
        recipientId: user.id,
        category: "system",
        title: "ZUNIVO Notification Test",
        body: "Controlled self-test notification verified through backend preferences & deduplication.",
        redactedBody: "ZUNIVO notification",
        deepLink: "/notifications",
        dedupeKey: `selftest:${user.id}:${nonce}`,
        isGroup: false,
        isVideoCall: false,
        channelId: "zunivo_social_alerts",
        highPriority: false,
        metadata: { eventType: "self_test", senderName: actorName },
      });
    }

    if (targets.length === 0) {
      return jsonRes({ ok: true, processed: 0, inAppSaved: 0, pushDelivered: 0, duplicatesSkipped: 0 });
    }

    let googleAccessToken: string | null = null;
    let fcmProjectId: string | null = null;
    if (fcmJsonRaw) {
      const sa = JSON.parse(fcmJsonRaw) as { project_id: string; client_email: string; private_key: string };
      fcmProjectId = sa.project_id;
      googleAccessToken = await getGoogleAccessToken(sa);
    }

    let inAppSaved = 0;
    let pushDelivered = 0;
    let tokensPruned = 0;
    let duplicatesSkipped = 0;
    let skippedByPreference = 0;
    const perRecipient: Array<Record<string, unknown>> = [];

    for (const t of targets) {
      // Deduplication check
      const { data: existingNotif } = await admin
        .from("notifications")
        .select("id")
        .eq("recipient_id", t.recipientId)
        .eq("dedupe_key", t.dedupeKey)
        .maybeSingle();

      if (existingNotif) {
        duplicatesSkipped += 1;
        perRecipient.push({ recipientId: t.recipientId, status: "duplicate_skipped" });
        continue;
      }

      const { data: prefs } = await admin
        .from("notification_preferences")
        .select("*")
        .eq("user_id", t.recipientId)
        .maybeSingle();

      const prefCheck = isCategoryAllowed(prefs as Record<string, unknown> | null, eventType, t.isGroup, t.isVideoCall);
      if (!prefCheck.allowed) {
        skippedByPreference += 1;
        await admin.from("notification_delivery_audit").insert({
          recipient_id: t.recipientId,
          actor_id: user.id,
          category: t.category,
          dedupe_key: t.dedupeKey,
          delivery_status: prefCheck.reason === "quiet_hours_active" ? "skipped_quiet_hours" : "skipped_pref",
          reason: prefCheck.reason,
        });
        perRecipient.push({ recipientId: t.recipientId, status: "skipped_preference", reason: prefCheck.reason });
        continue;
      }

      const showPreview = prefs?.previews_enabled !== false;
      const showLockscreenPreview = prefs?.lockscreen_previews_enabled !== false;
      const soundEnabled = prefs?.sound_enabled !== false;
      const vibrationEnabled = prefs?.vibration_enabled !== false;
      const effectiveBody = showPreview ? t.body : t.redactedBody;

      // Save in-app notification row (triggers Realtime immediately across web & Android)
      if (eventType !== "call_ended" && eventType !== "call_declined") {
        const { error: insErr } = await admin.from("notifications").insert({
          recipient_id: t.recipientId,
          actor_id: user.id,
          category: t.category,
          title: t.title,
          body: effectiveBody,
          deep_link: t.deepLink,
          dedupe_key: t.dedupeKey,
          metadata: {
            ...t.metadata,
            soundEnabled,
            vibrationEnabled,
            previewsEnabled: showPreview,
          },
        });
        if (!insErr) inAppSaved += 1;
      }

      // Compute unread count badge for recipient
      const { count: unreadCount } = await admin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", t.recipientId)
        .eq("is_read", false);

      if (!googleAccessToken || !fcmProjectId) {
        await admin.from("notification_delivery_audit").insert({
          recipient_id: t.recipientId,
          actor_id: user.id,
          category: t.category,
          dedupe_key: t.dedupeKey,
          delivery_status: "skipped_unconfigured",
          reason: "FCM_SERVICE_ACCOUNT_JSON_MISSING",
        });
        perRecipient.push({
          recipientId: t.recipientId,
          status: "in_app_only",
          reason: "FCM_SERVICE_ACCOUNT_JSON_MISSING",
        });
        continue;
      }

      // Fetch owner-isolated active push tokens
      const { data: tokenRows } = await admin
        .from("user_push_tokens")
        .select("id, fcm_token, platform")
        .eq("user_id", t.recipientId)
        .eq("is_active", true);

      const activeTokens = (tokenRows ?? []).filter((r) => Boolean(r.fcm_token));
      let sentForRecipient = 0;
      let prunedForRecipient = 0;

      // Choose silent channel if user disabled sound for messages
      const resolvedChannel =
        !soundEnabled && (t.channelId === "zunivo_messages" || t.channelId === "zunivo_group_messages")
          ? "zunivo_messages_silent"
          : t.channelId;

      for (const row of activeTokens) {
        const dataPayload: Record<string, string> = {
          eventType,
          category: t.category,
          title: t.title,
          body: effectiveBody,
          redactedBody: t.redactedBody,
          deepLink: t.deepLink,
          dedupeKey: t.dedupeKey,
          channelId: resolvedChannel,
          unreadCount: String(unreadCount ?? 1),
          soundEnabled: String(soundEnabled),
          vibrationEnabled: String(vibrationEnabled),
          lockscreenPreviews: String(showLockscreenPreview),
          senderName: String(t.metadata.senderName ?? t.metadata.callerName ?? actorName),
          senderAvatar: String(t.metadata.senderAvatar ?? t.metadata.callerAvatar ?? ""),
          conversationId: String(t.metadata.conversationId ?? ""),
          callId: String(t.metadata.callId ?? ""),
          roomCode: String(t.metadata.roomCode ?? ""),
          isVideo: String(t.isVideoCall),
        };

        // Send data-only high-priority payload on Android so ZunivoFirebaseMessagingService controls
        // channels, active-chat suppression, lock-screen redaction, custom sounds, and Answer/Decline call actions
        const fcmPayload: Record<string, unknown> = {
          message: {
            token: row.fcm_token,
            data: dataPayload,
            android: {
              priority: t.highPriority ? "HIGH" : "NORMAL",
              ttl: eventType === "call_incoming" ? "45s" : "86400s",
              collapse_key: eventType === "call_incoming" ? `call_${t.metadata.callId}` : undefined,
            },
          },
        };

        const res = await sendFcmWithRetry(fcmProjectId, googleAccessToken, fcmPayload);
        if (res.ok) {
          sentForRecipient += 1;
          pushDelivered += 1;
        } else if (res.invalidToken) {
          await admin.from("user_push_tokens").delete().eq("id", row.id);
          prunedForRecipient += 1;
          tokensPruned += 1;
        }
      }

      await admin.from("notification_delivery_audit").insert({
        recipient_id: t.recipientId,
        actor_id: user.id,
        category: t.category,
        dedupe_key: t.dedupeKey,
        delivery_status: sentForRecipient > 0 ? "sent" : activeTokens.length === 0 ? "no_tokens" : "failed",
        tokens_targeted: activeTokens.length,
        tokens_delivered: sentForRecipient,
        tokens_pruned: prunedForRecipient,
      });

      perRecipient.push({
        recipientId: t.recipientId,
        status: sentForRecipient > 0 ? "push_sent" : "in_app_saved",
        tokensTargeted: activeTokens.length,
        tokensDelivered: sentForRecipient,
        tokensPruned: prunedForRecipient,
      });
    }

    return jsonRes({
      ok: true,
      fcmConfigured: Boolean(googleAccessToken),
      inAppSaved,
      pushDelivered,
      tokensPruned,
      duplicatesSkipped,
      skippedByPreference,
      perRecipient,
    });
  } catch (err) {
    return jsonRes({ error: "INTERNAL_ERROR", message: err instanceof Error ? err.message : String(err) }, 500);
  }
});
