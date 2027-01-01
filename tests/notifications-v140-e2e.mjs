import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://rhtdnscduxkvgqmshkje.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

const EMAIL_A = 'v140qa.alpha@example.com';
const EMAIL_B = 'v140qa.beta@example.com';
const PASS = 'ZunivoV140QA2027!';

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false },
  });
}

async function callFcmNotify(token, body) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/fcm-notify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const results = {};
function check(name, ok, detail = {}) {
  results[name] = { ok: Boolean(ok), detail };
}

async function main() {
  // 1. Auth regressions (read-only; ZERO SMS sent)
  const otpRes = await fetch(`${SUPABASE_URL}/functions/v1/auth-phone-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ action: 'status' }),
  });
  const otpJson = await otpRes.json().catch(() => ({}));
  check(
    'regression_textbee_otp_status',
    otpRes.status === 200 && otpJson.configured === true && otpJson.activeProvider === 'textbee',
    { http: otpRes.status, configured: otpJson.configured, activeProvider: otpJson.activeProvider },
  );

  const googleRes = await fetch(
    `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent('https://zunivo-lake.vercel.app/auth/callback')}`,
    { redirect: 'manual' },
  );
  check(
    'regression_google_oauth_302',
    googleRes.status === 302 && (googleRes.headers.get('location') || '').startsWith('https://accounts.google.com/'),
    { status: googleRes.status },
  );

  // 2. Sign in QA User A & QA User B
  const clientA = makeClient();
  let clientB = makeClient();
  const [loginA, loginB] = await Promise.all([
    clientA.auth.signInWithPassword({ email: EMAIL_A, password: PASS }),
    clientB.auth.signInWithPassword({ email: EMAIL_B, password: PASS }),
  ]);
  const uidA = loginA.data.user?.id;
  const uidB = loginB.data.user?.id;
  const tokA = loginA.data.session?.access_token;
  const tokB = loginB.data.session?.access_token;
  check('qa_users_login', Boolean(uidA && uidB && tokA && tokB), { okA: Boolean(uidA), okB: Boolean(uidB) });
  if (!uidA || !uidB || !tokA || !tokB) throw new Error('QA login failed');

  // 3. FCM HTTP v1 status endpoint
  const fcmStatus = await callFcmNotify(tokA, { action: 'status' });
  check(
    'fcm_status_endpoint_truthful',
    fcmStatus.status === 200 &&
      typeof fcmStatus.data?.configured === 'boolean' &&
      Array.isArray(fcmStatus.data?.channels) &&
      fcmStatus.data.channels.length === 7,
    { http: fcmStatus.status, configured: fcmStatus.data?.configured, channelsCount: fcmStatus.data?.channels?.length },
  );

  // 4. Push Token Registration, Owner-Only RLS Isolation, Account Switch Detach & Logout Cleanup
  const sharedFakeHandsetToken = 'qa_synthetic_token_' + 'x'.repeat(48);
  const regA = await clientA.rpc('register_push_token', {
    p_device_fingerprint: 'qa-android-fp-1',
    p_fcm_token: sharedFakeHandsetToken,
    p_platform: 'android',
    p_device_name: 'QA Pixel',
    p_app_version: '1.4.0',
  });
  const { data: bSeesTokens } = await clientB.from('user_push_tokens').select('*');
  // Now User B signs into the same handset -> must detach User A's stale row
  const regB = await clientB.rpc('register_push_token', {
    p_device_fingerprint: 'qa-android-fp-2',
    p_fcm_token: sharedFakeHandsetToken,
    p_platform: 'android',
    p_device_name: 'QA Pixel',
    p_app_version: '1.4.0',
  });
  const { data: aAfterSwitch } = await clientA.from('user_push_tokens').select('*');
  const unregB = await clientB.rpc('unregister_push_token', { p_device_fingerprint: 'qa-android-fp-2' });
  const { data: bAfterUnreg } = await clientB.from('user_push_tokens').select('*');

  check(
    'push_token_registration_rls_isolation_and_cleanup',
    !regA.error &&
      (bSeesTokens?.length ?? -1) === 0 &&
      !regB.error &&
      (aAfterSwitch?.length ?? -1) === 0 &&
      !unregB.error &&
      (bAfterUnreg?.length ?? -1) === 0,
    {
      regAOk: !regA.error,
      bSawOtherUsersTokens: bSeesTokens?.length,
      aDetachedOnAccountSwitch: (aAfterSwitch?.length ?? -1) === 0,
      bCleanedOnLogout: (bAfterUnreg?.length ?? -1) === 0,
    },
  );

  // 5. Notification Preferences Persistence Across Logout / Login
  const prefSave = await clientB.from('notification_preferences').upsert(
    {
      user_id: uidB,
      push_enabled: true,
      messages_enabled: true,
      group_messages_enabled: false,
      voice_calls_enabled: true,
      video_calls_enabled: false,
      missed_calls_enabled: true,
      friend_requests_enabled: true,
      other_activity_enabled: false,
      sound_enabled: true,
      vibration_enabled: false,
      previews_enabled: false,
      lockscreen_previews_enabled: false,
      quiet_hours_enabled: false,
      quiet_hours_start: '22:30',
      quiet_hours_end: '06:30',
    },
    { onConflict: 'user_id' },
  );
  await clientB.auth.signOut();
  clientB = makeClient();
  const reloginB = await clientB.auth.signInWithPassword({ email: EMAIL_B, password: PASS });
  const tokB2 = reloginB.data.session?.access_token;
  const { data: bPrefs } = await clientB.from('notification_preferences').select('*').eq('user_id', uidB).single();

  check(
    'notification_preferences_persist_across_logout_login',
    !prefSave.error &&
      bPrefs?.group_messages_enabled === false &&
      bPrefs?.video_calls_enabled === false &&
      bPrefs?.previews_enabled === false &&
      bPrefs?.lockscreen_previews_enabled === false &&
      bPrefs?.vibration_enabled === false &&
      String(bPrefs?.quiet_hours_start).startsWith('22:30'),
    { prefErr: prefSave.error?.message, bPrefsSummary: { group: bPrefs?.group_messages_enabled, video: bPrefs?.video_calls_enabled, previews: bPrefs?.previews_enabled } },
  );

  // 6. Server-Side Authorization: Arbitrary spoofed notifications MUST be rejected!
  const spoofAttempt = await callFcmNotify(tokA, {
    recipientId: uidB,
    title: 'Fake Spoof',
    body: 'Arbitrary payload',
    category: 'message',
  });
  check(
    'security_arbitrary_notification_spoofing_blocked',
    spoofAttempt.status === 400 && spoofAttempt.data?.error === 'INVALID_EVENT_TYPE',
    { http: spoofAttempt.status, error: spoofAttempt.data?.error },
  );

  // 7. Verified Message Notification + Preview Redaction + Deduplication + Wrong-Sender Rejection
  const dmRes = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const convId = dmRes.data?.conversation_id;
  const msg1 = await clientA
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidA, message_type: 'text', body: 'Secret message body' })
    .select('id')
    .single();

  // User B trying to trigger message notification for User A's message -> MUST be 403
  const wrongSenderRes = await callFcmNotify(tokB2, { eventType: 'message', messageId: msg1.data.id });
  // User A legitimately dispatches -> User B has previews_enabled=false -> body MUST be redacted to 'New message'
  const msgDispatch1 = await callFcmNotify(tokA, { eventType: 'message', messageId: msg1.data.id });
  // Duplicate dispatch for same messageId -> MUST be deduplicated!
  const msgDispatchDup = await callFcmNotify(tokA, { eventType: 'message', messageId: msg1.data.id });
  const { data: bNotifs1 } = await clientB
    .from('notifications')
    .select('id,title,body,deep_link,dedupe_key')
    .eq('recipient_id', uidB)
    .eq('dedupe_key', `msg:${msg1.data.id}`);

  check(
    'message_notification_auth_redaction_and_dedupe',
    wrongSenderRes.status === 403 &&
      msgDispatch1.status === 200 &&
      msgDispatch1.data?.inAppSaved === 1 &&
      msgDispatchDup.status === 200 &&
      msgDispatchDup.data?.duplicatesSkipped === 1 &&
      bNotifs1?.length === 1 &&
      bNotifs1[0].body === 'New message' &&
      String(bNotifs1[0].deep_link).includes(convId),
    {
      wrongSenderHttp: wrongSenderRes.status,
      firstInApp: msgDispatch1.data?.inAppSaved,
      dupSkipped: msgDispatchDup.data?.duplicatesSkipped,
      storedBody: bNotifs1?.[0]?.body,
      deepLink: bNotifs1?.[0]?.deep_link,
    },
  );

  // 8. Server-Side Category Enforcement: Disable messages_enabled -> backend skips notification
  await clientB.from('notification_preferences').update({ messages_enabled: false }).eq('user_id', uidB);
  const msg2 = await clientA
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidA, message_type: 'text', body: 'Should be suppressed' })
    .select('id')
    .single();
  const msg2Dispatch = await callFcmNotify(tokA, { eventType: 'message', messageId: msg2.data.id });

  check(
    'server_enforces_disabled_message_category',
    msg2Dispatch.status === 200 &&
      msg2Dispatch.data?.skippedByPreference === 1 &&
      msg2Dispatch.data?.inAppSaved === 0,
    { http: msg2Dispatch.status, skipped: msg2Dispatch.data?.skippedByPreference, inAppSaved: msg2Dispatch.data?.inAppSaved },
  );

  // 9. Incoming Video Call suppressed (video_calls_enabled=false), Voice Call delivered + Missed Call delivered
  const videoCallRes = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'video_1to1' });
  const videoDispatch = await callFcmNotify(tokA, { eventType: 'call_incoming', callId: videoCallRes.data?.id });

  const voiceCallRes = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'voice_1to1' });
  const voiceDispatch = await callFcmNotify(tokA, { eventType: 'call_incoming', callId: voiceCallRes.data?.id });
  const statusUpdate = await clientA.rpc('update_call_status', { p_call_id: voiceCallRes.data?.id, p_status: 'missed' });
  const missedDispatch = await callFcmNotify(tokA, { eventType: 'call_missed', callId: voiceCallRes.data?.id });

  check(
    'call_notifications_respect_voice_vs_video_and_missed_calls',
    videoDispatch.status === 200 &&
      videoDispatch.data?.skippedByPreference === 1 &&
      voiceDispatch.status === 200 &&
      voiceDispatch.data?.inAppSaved === 1 &&
      !statusUpdate.error &&
      missedDispatch.status === 200 &&
      missedDispatch.data?.inAppSaved === 1,
    {
      videoSkipped: videoDispatch.data?.skippedByPreference,
      voiceDelivered: voiceDispatch.data?.inAppSaved,
      missedStatusOk: !statusUpdate.error,
      missedDelivered: missedDispatch.data?.inAppSaved,
    },
  );

  // 10. Controlled self-test notification works for caller only
  const selfRes = await callFcmNotify(tokA, { eventType: 'self_test', nonce: 'qa-nonce-1' });
  const selfDup = await callFcmNotify(tokA, { eventType: 'self_test', nonce: 'qa-nonce-1' });
  check(
    'self_test_notification_and_dedupe',
    selfRes.status === 200 && selfRes.data?.inAppSaved === 1 && selfDup.data?.duplicatesSkipped === 1,
    { first: selfRes.data?.inAppSaved, dupSkipped: selfDup.data?.duplicatesSkipped },
  );

  const total = Object.keys(results).length;
  const passed = Object.values(results).filter((r) => r.ok).length;
  console.log(JSON.stringify({ total, passed, failed: total - passed, results }, null, 2));
  if (passed !== total) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
