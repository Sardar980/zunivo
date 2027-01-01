import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://rhtdnscduxkvgqmshkje.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

const EMAIL_A = process.env.QA_EMAIL_A || 'v130qa.alpha@example.com';
const EMAIL_B = process.env.QA_EMAIL_B || 'v130qa.beta@example.com';
const PASS = process.env.QA_PASS || 'ZunivoV130QA2027!';

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false },
  });
}

const results = {};
function check(name, ok, detail = {}) {
  results[name] = { ok: Boolean(ok), detail };
}

async function main() {
  // 1. Regression: TextBee Phone OTP status (read-only, NO SMS sent) & Google OAuth 302
  const otpStatusRes = await fetch(`${SUPABASE_URL}/functions/v1/auth-phone-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ action: 'status' }),
  });
  const otpStatusJson = await otpStatusRes.json().catch(() => ({}));
  check(
    'regression_phone_otp_textbee_status',
    otpStatusRes.status === 200 &&
      otpStatusJson.configured === true &&
      otpStatusJson.activeProvider === 'textbee',
    {
      httpStatus: otpStatusRes.status,
      configured: otpStatusJson.configured,
      activeProvider: otpStatusJson.activeProvider,
    },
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

  // 2. Email/password login for QA User A and QA User B
  let clientA = makeClient();
  const clientB = makeClient();

  const [loginA, loginB] = await Promise.all([
    clientA.auth.signInWithPassword({ email: EMAIL_A, password: PASS }),
    clientB.auth.signInWithPassword({ email: EMAIL_B, password: PASS }),
  ]);
  const uidA = loginA.data.user?.id;
  const uidB = loginB.data.user?.id;
  check('email_login_two_users', Boolean(uidA && uidB && !loginA.error && !loginB.error), {
    okA: Boolean(uidA),
    okB: Boolean(uidB),
    errA: loginA.error?.message,
    errB: loginB.error?.message,
  });
  if (!uidA || !uidB) throw new Error('Could not sign in QA users');

  // 3. Appearance & Privacy persistence across Logout -> Login
  const prefUpdate = await clientA
    .from('profiles')
    .update({
      dashboard_wallpaper: 'karakoram-dusk',
      chat_wallpaper: 'aurora-fjord',
      chat_wallpaper_opacity: 0.48,
      accent_theme: 'emerald',
      online_status_visibility: 'contacts',
      last_seen_visibility: 'nobody',
      read_receipts_enabled: false,
    })
    .eq('id', uidA);

  await clientA.auth.signOut();
  clientA = makeClient();
  const reloginA = await clientA.auth.signInWithPassword({ email: EMAIL_A, password: PASS });
  const { data: persistedProfile } = await clientA
    .from('profiles')
    .select(
      'dashboard_wallpaper,chat_wallpaper,chat_wallpaper_opacity,accent_theme,online_status_visibility,last_seen_visibility,read_receipts_enabled',
    )
    .eq('id', uidA)
    .single();

  check(
    'appearance_and_privacy_persist_across_logout_login',
    !prefUpdate.error &&
      !reloginA.error &&
      persistedProfile?.dashboard_wallpaper === 'karakoram-dusk' &&
      persistedProfile?.chat_wallpaper === 'aurora-fjord' &&
      Math.abs(Number(persistedProfile?.chat_wallpaper_opacity) - 0.48) < 0.01 &&
      persistedProfile?.accent_theme === 'emerald' &&
      persistedProfile?.online_status_visibility === 'contacts' &&
      persistedProfile?.last_seen_visibility === 'nobody' &&
      persistedProfile?.read_receipts_enabled === false,
    { prefErr: prefUpdate.error?.message, persistedProfile },
  );

  // 4. Start Direct Conversation & Exchange Messages
  const startDm = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const convId = startDm.data?.conversation_id;
  check('chat_start_direct_conversation', Boolean(convId && !startDm.error), {
    convId,
    err: startDm.error?.message,
  });
  if (!convId) {
    console.log(JSON.stringify(results, null, 2));
    throw new Error('Could not start DM: ' + (startDm.error?.message || JSON.stringify(startDm.data)));
  }

  const msg1Res = await clientA
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidA, message_type: 'text', body: 'Message 1 from Alpha' })
    .select()
    .single();
  const msg2Res = await clientB
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidB, message_type: 'text', body: 'Message 2 from Beta' })
    .select()
    .single();
  const msg3Res = await clientA
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidA, message_type: 'text', body: 'Message 3 delete for everyone' })
    .select()
    .single();

  const msg1Id = msg1Res.data?.id;
  const msg2Id = msg2Res.data?.id;
  const msg3Id = msg3Res.data?.id;
  check('chat_send_messages_both_users', Boolean(msg1Id && msg2Id && msg3Id), {
    err1: msg1Res.error?.message,
    err2: msg2Res.error?.message,
    err3: msg3Res.error?.message,
  });

  // 5. Conversation Preferences: Pin, Mute, Archive, Per-Chat Wallpaper & Restore Default
  const setPrefs = await clientA.rpc('update_conversation_preferences', {
    p_conversation_id: convId,
    p_is_pinned: true,
    p_is_muted: true,
    p_is_archived: true,
    p_chat_wallpaper: 'obsidian-silk',
  });
  const { data: partAfterSet } = await clientA
    .from('conversation_participants')
    .select('is_pinned,is_muted,is_archived,chat_wallpaper')
    .eq('conversation_id', convId)
    .eq('user_id', uidA)
    .single();

  const resetWallpaperAndUnarchive = await clientA.rpc('update_conversation_preferences', {
    p_conversation_id: convId,
    p_is_archived: false,
    p_clear_wallpaper: true,
  });
  const { data: partAfterReset } = await clientA
    .from('conversation_participants')
    .select('is_pinned,is_muted,is_archived,chat_wallpaper')
    .eq('conversation_id', convId)
    .eq('user_id', uidA)
    .single();

  check(
    'chat_pin_mute_archive_and_per_chat_wallpaper_rpc',
    !setPrefs.error &&
      !resetWallpaperAndUnarchive.error &&
      partAfterSet?.is_pinned === true &&
      partAfterSet?.is_muted === true &&
      partAfterSet?.is_archived === true &&
      partAfterSet?.chat_wallpaper === 'obsidian-silk' &&
      partAfterReset?.is_pinned === true &&
      partAfterReset?.is_archived === false &&
      partAfterReset?.chat_wallpaper === null,
    { partAfterSet, partAfterReset, err1: setPrefs.error?.message, err2: resetWallpaperAndUnarchive.error?.message },
  );

  // 6. Delete Message for Me (hides from A via RLS, stays visible to B)
  const delForMe = await clientA.rpc('delete_message_for_me', { p_message_id: msg2Id });
  const { data: aMsgsAfterDelMe } = await clientA.from('messages').select('id').eq('conversation_id', convId);
  const { data: bMsgsAfterDelMe } = await clientB.from('messages').select('id').eq('conversation_id', convId);

  check(
    'chat_delete_message_for_me_rls_enforced',
    !delForMe.error &&
      !aMsgsAfterDelMe?.some((m) => m.id === msg2Id) &&
      Boolean(bMsgsAfterDelMe?.some((m) => m.id === msg2Id)),
    {
      err: delForMe.error?.message,
      aSeesMsg2: aMsgsAfterDelMe?.some((m) => m.id === msg2Id),
      bSeesMsg2: bMsgsAfterDelMe?.some((m) => m.id === msg2Id),
    },
  );

  // 7. Delete Message for Everyone (non-sender rejected; sender clears for both A and B)
  const delEveryoneByB = await clientB.rpc('delete_message_for_everyone', { p_message_id: msg3Id });
  const delEveryoneByA = await clientA.rpc('delete_message_for_everyone', { p_message_id: msg3Id });
  const { data: msg3SeenByB } = await clientB
    .from('messages')
    .select('id,body,ciphertext,media_url,deleted_for_everyone_at')
    .eq('id', msg3Id)
    .single();

  check(
    'chat_delete_message_for_everyone_sender_only_and_clears_peer',
    Boolean(delEveryoneByB.error) &&
      !delEveryoneByA.error &&
      Boolean(msg3SeenByB?.deleted_for_everyone_at) &&
      msg3SeenByB?.body === null &&
      msg3SeenByB?.ciphertext === null &&
      msg3SeenByB?.media_url === null,
    {
      nonSenderRejected: Boolean(delEveryoneByB.error),
      senderErr: delEveryoneByA.error?.message,
      msg3SeenByB,
    },
  );

  // 8. Clear Chat History (hides prior messages from A via RLS, preserves for B, new messages appear for A)
  const clearHist = await clientA.rpc('clear_conversation_history', { p_conversation_id: convId });
  const { data: aMsgsAfterClear } = await clientA.from('messages').select('id').eq('conversation_id', convId);
  const { data: bMsgsAfterClear } = await clientB.from('messages').select('id').eq('conversation_id', convId);

  // Small delay so timestamp is strictly greater than cleared_at
  await new Promise((r) => setTimeout(r, 150));
  const msg4Res = await clientB
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidB, message_type: 'text', body: 'Message 4 after clear' })
    .select()
    .single();
  const { data: aMsgsAfterMsg4 } = await clientA.from('messages').select('id').eq('conversation_id', convId);

  check(
    'chat_clear_history_hides_old_preserves_peer_allows_new',
    !clearHist.error &&
      (aMsgsAfterClear?.length ?? -1) === 0 &&
      (bMsgsAfterClear?.length ?? 0) >= 3 &&
      Boolean(msg4Res.data?.id) &&
      aMsgsAfterMsg4?.length === 1 &&
      aMsgsAfterMsg4[0].id === msg4Res.data.id,
    {
      clearErr: clearHist.error?.message,
      aCountAfterClear: aMsgsAfterClear?.length,
      bCountAfterClear: bMsgsAfterClear?.length,
      aCountAfterMsg4: aMsgsAfterMsg4?.length,
    },
  );

  // 9. Block User -> Directory check (zero PII) -> RLS blocks B from sending -> Persists across Logout/Login
  const blockRes = await clientA.rpc('block_user', { p_target_id: uidB, p_reason: 'QA blacklist check' });
  const { data: blockedDir1 } = await clientA.rpc('get_blocked_users_directory');
  const blockedEntry = (blockedDir1 || []).find((row) => row.profile?.id === uidB);
  const blockedHasPii = Boolean(
    blockedEntry?.profile &&
      ('email' in blockedEntry.profile ||
        'phone_e164' in blockedEntry.profile ||
        'date_of_birth' in blockedEntry.profile),
  );

  const bBlockedMsgAttempt = await clientB
    .from('messages')
    .insert({ conversation_id: convId, sender_id: uidB, message_type: 'text', body: 'Should be blocked' });

  // Logout & re-login User A to verify block persists
  await clientA.auth.signOut();
  clientA = makeClient();
  await clientA.auth.signInWithPassword({ email: EMAIL_A, password: PASS });
  const { data: blockedDirAfterRelogin } = await clientA.rpc('get_blocked_users_directory');

  check(
    'block_enforces_rls_zero_pii_and_persists_after_logout_login',
    !blockRes.error &&
      Boolean(blockedEntry) &&
      blockedEntry.reason === 'QA blacklist check' &&
      !blockedHasPii &&
      Boolean(bBlockedMsgAttempt.error) &&
      Boolean((blockedDirAfterRelogin || []).some((row) => row.profile?.id === uidB)),
    {
      blockErr: blockRes.error?.message,
      blockedHasPii,
      bMessageRejected: Boolean(bBlockedMsgAttempt.error),
      bRejectMsg: bBlockedMsgAttempt.error?.message,
      persistedAfterRelogin: (blockedDirAfterRelogin || []).some((row) => row.profile?.id === uidB),
    },
  );

  // 10. Strict Independence: Deleting conversation MUST NOT unblock; Unblocking MUST NOT restore deleted conversation
  const delConvRes = await clientA.rpc('delete_conversation_for_me', { p_conversation_id: convId });
  const { data: partAfterDelConv } = await clientA
    .from('conversation_participants')
    .select('deleted_at,cleared_at')
    .eq('conversation_id', convId)
    .eq('user_id', uidA)
    .single();
  const { data: blockedDirAfterDelConv } = await clientA.rpc('get_blocked_users_directory');
  const { data: aMsgsAfterDelConv } = await clientA.from('messages').select('id').eq('conversation_id', convId);

  const unblockRes = await clientA.rpc('unblock_user', { p_target_id: uidB });
  const { data: blockedDirAfterUnblock } = await clientA.rpc('get_blocked_users_directory');
  const { data: partAfterUnblock } = await clientA
    .from('conversation_participants')
    .select('deleted_at,cleared_at')
    .eq('conversation_id', convId)
    .eq('user_id', uidA)
    .single();

  check(
    'independence_delete_does_not_unblock_and_unblock_does_not_restore_chat',
    !delConvRes.error &&
      Boolean(partAfterDelConv?.deleted_at) &&
      (aMsgsAfterDelConv?.length ?? -1) === 0 &&
      Boolean((blockedDirAfterDelConv || []).some((r) => r.profile?.id === uidB)) &&
      !unblockRes.error &&
      !(blockedDirAfterUnblock || []).some((r) => r.profile?.id === uidB) &&
      Boolean(partAfterUnblock?.deleted_at),
    {
      delConvErr: delConvRes.error?.message,
      deletedAtAfterDel: Boolean(partAfterDelConv?.deleted_at),
      stillBlockedAfterDelConv: (blockedDirAfterDelConv || []).some((r) => r.profile?.id === uidB),
      unblockedNow: !(blockedDirAfterUnblock || []).some((r) => r.profile?.id === uidB),
      deletedAtStillSetAfterUnblock: Boolean(partAfterUnblock?.deleted_at),
    },
  );

  // 11. Explicit DM restart after unblock unhides thread without restoring old cleared history
  const restartDm = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const { data: partAfterRestart } = await clientA
    .from('conversation_participants')
    .select('deleted_at,cleared_at')
    .eq('conversation_id', convId)
    .eq('user_id', uidA)
    .single();
  const { data: aMsgsAfterRestart } = await clientA.from('messages').select('id').eq('conversation_id', convId);

  check(
    'chat_restart_dm_after_unblock_keeps_cleared_history',
    !restartDm.error &&
      restartDm.data?.conversation_id === convId &&
      partAfterRestart?.deleted_at === null &&
      Boolean(partAfterRestart?.cleared_at) &&
      (aMsgsAfterRestart?.length ?? -1) === 0,
    {
      restartErr: restartDm.error?.message,
      sameConvId: restartDm.data?.conversation_id === convId,
      deletedAtCleared: partAfterRestart?.deleted_at === null,
      clearedAtPreserved: Boolean(partAfterRestart?.cleared_at),
      aOldMsgsStillHidden: (aMsgsAfterRestart?.length ?? -1) === 0,
    },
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
