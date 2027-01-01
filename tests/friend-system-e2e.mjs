import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://rhtdnscduxkvgqmshkje.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

const EMAIL_A = 'friendqa.a@example.com';
const EMAIL_B = 'friendqa.b@example.com';
const PASS = 'ZunivoFriendQA2027!';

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
  const clientA = makeClient();
  const clientB = makeClient();

  // 1. Google OAuth regression + Email login without phone verification
  const googleRes = await fetch(
    `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent('https://zunivo-lake.vercel.app/auth/callback')}`,
    { redirect: 'manual' },
  );
  check(
    'regression_google_oauth_302',
    googleRes.status === 302 && (googleRes.headers.get('location') || '').startsWith('https://accounts.google.com/'),
    { status: googleRes.status },
  );

  const [loginA, loginB] = await Promise.all([
    clientA.auth.signInWithPassword({ email: EMAIL_A, password: PASS }),
    clientB.auth.signInWithPassword({ email: EMAIL_B, password: PASS }),
  ]);
  const uidA = loginA.data.user?.id;
  const uidB = loginB.data.user?.id;
  check('email_only_login_no_phone_required', Boolean(uidA && uidB && !loginA.error && !loginB.error), { uidA, uidB });
  if (!uidA || !uidB) throw new Error('Failed to sign in QA users');

  // 2. Zero PII leakage: User A reading public.profiles sees ONLY own row
  const { data: allProfsSeenByA } = await clientA.from('profiles').select('*');
  check(
    'security_zero_pii_profiles_rls',
    Array.isArray(allProfsSeenByA) && allProfsSeenByA.length === 1 && allProfsSeenByA[0].id === uidA,
    { rowsVisible: allProfsSeenByA?.length ?? 0 },
  );

  const profA = allProfsSeenByA[0];
  const { data: profBRow } = await clientB.from('profiles').select('*').eq('id', uidB).single();

  // 3. Permanent ZUNIVO ID immutability
  const mutateUid = await clientA.from('profiles').update({ zunivo_uid: 'ZNV-TAMPER0001' }).eq('id', uidA);
  check('security_zunivo_uid_immutable', Boolean(mutateUid.error) && mutateUid.error.message.includes('permanent'), {
    error: mutateUid.error?.message,
  });

  // 4. Reserved username protection & availability RPC
  const { data: reservedCheck } = await clientA.rpc('check_username_availability', { p_username: '@ZUNIVO' });
  const reservedClaim = await clientA.rpc('claim_username', { p_username: 'admin' });
  check(
    'identity_reserved_username_blocked',
    reservedCheck?.available === false && Boolean(reservedClaim.error),
    { reservedCheck, claimErr: reservedClaim.error?.message },
  );

  // 5. Direct profiles.username UPDATE bypass blocked; onboarding claim_username succeeds; case-insensitive duplicate blocked; 14-day cooldown enforced
  const directUsernameBypass = await clientA.from('profiles').update({ username: 'bypassed_name' }).eq('id', uidA);
  const dupCaseClaim = await clientA.rpc('claim_username', { p_username: 'FRIENDQA_BETA' });
  const claimOk = await clientA.rpc('claim_username', {
    p_username: 'FriendQA_Alpha',
    p_display_name: 'Friend QA Alpha',
    p_bio: 'QA verified identity',
  });
  const secondChangeCooldown = await clientA.rpc('claim_username', { p_username: 'friendqa_alpha2' });

  check(
    'identity_onboarding_claim_and_14day_cooldown',
    Boolean(directUsernameBypass.error) &&
      Boolean(dupCaseClaim.error) &&
      !claimOk.error &&
      claimOk.data?.username === 'friendqa_alpha' &&
      claimOk.data?.username_confirmed === true &&
      Boolean(secondChangeCooldown.error) &&
      secondChangeCooldown.error.message.includes('14 days'),
    {
      bypassBlocked: Boolean(directUsernameBypass.error),
      dupCaseBlocked: Boolean(dupCaseClaim.error),
      claimed: claimOk.data?.username,
      cooldownErr: secondChangeCooldown.error?.message,
    },
  );

  // 6. Public profile lookup & People Search (exact @username, partial, exact ZNV-... ID, wildcard anti-scrape, zero PII keys)
  const { data: pubB } = await clientA.rpc('get_public_profile_by_identifier', { p_identifier: '@FRIENDQA_BETA' });
  const hasAnyPii = pubB && ('email' in pubB || 'phone_e164' in pubB || 'date_of_birth' in pubB);
  const { data: sExact } = await clientA.rpc('search_users_directory', { p_query: '@friendqa_beta' });
  const { data: sPartial } = await clientA.rpc('search_users_directory', { p_query: 'friendqa_b' });
  const { data: sUid } = await clientA.rpc('search_users_directory', { p_query: profBRow.zunivo_uid.toLowerCase() });
  const { data: sWildcard } = await clientA.rpc('search_users_directory', { p_query: '%%%' });

  check(
    'search_exact_partial_zunivo_id_and_zero_pii',
    Boolean(pubB?.id === uidB) &&
      !hasAnyPii &&
      sExact?.some((u) => u.id === uidB) &&
      sPartial?.some((u) => u.id === uidB) &&
      sUid?.some((u) => u.id === uidB) &&
      (sWildcard?.length ?? 0) === 0,
    {
      pubFound: pubB?.username,
      hasAnyPii,
      exactHits: sExact?.length,
      partialHits: sPartial?.length,
      uidHits: sUid?.length,
      wildcardHits: sWildcard?.length,
    },
  );

  // 7. Friend requests: self blocked, notification spoofing blocked, send + real notification, dup blocked, reverse dup blocked, cancel/withdraw, reject + 24h cooldown
  const selfReq = await clientA.rpc('send_friend_request', { p_target_id: uidA });
  const spoofNotif = await clientA.from('notifications').insert({
    recipient_id: uidB,
    actor_id: uidA,
    category: 'system',
    title: 'Spoofed',
    body: 'Fake alert',
  });
  const send1 = await clientA.rpc('send_friend_request', { p_target_id: uidB });
  const reqId1 = send1.data?.request_id;
  const dupOut = await clientA.rpc('send_friend_request', { p_target_id: uidB });
  const revDup = await clientB.rpc('send_friend_request', { p_target_id: uidA });
  const { data: bNotifs } = await clientB
    .from('notifications')
    .select('id,category,title,deep_link')
    .eq('recipient_id', uidB)
    .eq('category', 'friend_request');

  const cancel1 = await clientA.rpc('cancel_friend_request', { p_request_id: reqId1, p_mode: 'withdrawn' });
  const send2 = await clientA.rpc('send_friend_request', { p_target_id: uidB });
  const rej2 = await clientB.rpc('reject_friend_request', { p_request_id: send2.data?.request_id });
  const resendCooldown = await clientA.rpc('send_friend_request', { p_target_id: uidB });

  check(
    'friends_request_state_machine_and_abuse_guards',
    Boolean(selfReq.error) &&
      Boolean(spoofNotif.error) &&
      !send1.error &&
      Boolean(dupOut.error) &&
      Boolean(revDup.error) &&
      (bNotifs?.length ?? 0) >= 1 &&
      !cancel1.error &&
      cancel1.data?.status === 'withdrawn' &&
      !rej2.error &&
      Boolean(resendCooldown.error) &&
      resendCooldown.error.message.includes('COOLDOWN_ACTIVE'),
    {
      selfBlocked: Boolean(selfReq.error),
      notifSpoofBlocked: Boolean(spoofNotif.error),
      dupOutErr: dupOut.error?.message,
      revDupErr: revDup.error?.message,
      bNotifsCount: bNotifs?.length,
      postRejectCooldownErr: resendCooldown.error?.message,
    },
  );

  // 8. Chat & Call Privacy BEFORE friendship (message_privacy='contacts', call_privacy='contacts')
  await clientB.from('profiles').update({ message_privacy: 'contacts', call_privacy: 'contacts' }).eq('id', uidB);
  const dmDenied = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const callDenied = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'video_1to1' });
  const { data: bRoom } = await clientB
    .from('calls')
    .insert({ host_id: uidB, title: 'Private 1:1', call_type: 'video_1to1', max_participants: 2, status: 'ringing' })
    .select('*')
    .single();
  const roomJoinDenied = await clientA.rpc('join_call_by_room_code', { p_room_code: bRoom.room_code });

  check(
    'privacy_non_friend_dm_call_and_room_code_blocked',
    Boolean(dmDenied.error) && Boolean(callDenied.error) && Boolean(roomJoinDenied.error),
    {
      dmErr: dmDenied.error?.message,
      callErr: callDenied.error?.message,
      roomJoinErr: roomJoinDenied.error?.message,
    },
  );

  // 9. Accept friendship -> verify canonical friendship, call_privacy='nobody' still blocks, then contacts allows DM dedup + message + chat-media + 1:1 call
  const sendBtoA = await clientB.rpc('send_friend_request', { p_target_id: uidA });
  const accA = await clientA.rpc('accept_friend_request', { p_request_id: sendBtoA.data?.request_id });
  const dupFriendReq = await clientA.rpc('send_friend_request', { p_target_id: uidB });

  // call_privacy = 'nobody' blocks even friends
  await clientB.from('profiles').update({ call_privacy: 'nobody' }).eq('id', uidB);
  const callNobodyDenied = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'voice_1to1' });

  // Restore call_privacy = 'contacts' -> friends allowed!
  await clientB.from('profiles').update({ call_privacy: 'contacts' }).eq('id', uidB);
  const dm1 = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const dm2 = await clientA.rpc('start_direct_conversation', { p_target_id: uidB });
  const convId = dm1.data?.conversation_id;

  const msgOk = await clientA.from('messages').insert({
    conversation_id: convId,
    sender_id: uidA,
    message_type: 'text',
    body: 'Hello friend!',
  });

  const mediaUploadOk = await clientA.storage
    .from('chat-media')
    .upload(`${uidA}/${convId}/allowed.txt`, new Blob(['friend media ok'], { type: 'text/plain' }));

  const callFriendOk = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'video_1to1' });
  const { data: hubA } = await clientA.rpc('get_friends_hub_data');

  check(
    'friends_accept_dm_dedup_media_and_call_allowed',
    !accA.error &&
      Boolean(dupFriendReq.error) &&
      Boolean(callNobodyDenied.error) &&
      Boolean(convId) &&
      dm2.data?.existing === true &&
      dm2.data?.conversation_id === convId &&
      !msgOk.error &&
      !mediaUploadOk.error &&
      !callFriendOk.error &&
      hubA?.friends?.some((f) => f.profile.id === uidB) &&
      hubA?.recent?.some((r) => r.profile.id === uidB),
    {
      accepted: accA.data?.status,
      nobodyBlocked: Boolean(callNobodyDenied.error),
      dmDedupSameId: dm2.data?.conversation_id === convId && dm2.data?.existing === true,
      msgOk: !msgOk.error,
      mediaOk: !mediaUploadOk.error,
      callRoom: callFriendOk.data?.room_code,
      friendsCount: hubA?.friends?.length,
      recentCount: hubA?.recent?.length,
    },
  );

  // 10. Block cascade cleanup + block enforcement across search, profile, requests, messages, chat-media & calls + Unblock
  const blk = await clientB.rpc('block_user', { p_target_id: uidA, p_reason: 'QA block test' });
  const { data: searchWhileBlocked } = await clientA.rpc('search_users_directory', { p_query: 'friendqa_beta' });
  const { data: pubWhileBlocked } = await clientA.rpc('get_public_profile_by_identifier', { p_identifier: 'friendqa_beta' });
  const reqWhileBlocked = await clientA.rpc('send_friend_request', { p_target_id: uidB });
  const msgWhileBlocked = await clientA.from('messages').insert({
    conversation_id: convId,
    sender_id: uidA,
    message_type: 'text',
    body: 'Should fail while blocked',
  });
  const mediaWhileBlocked = await clientA.storage
    .from('chat-media')
    .upload(`${uidA}/${convId}/blocked.txt`, new Blob(['blocked media'], { type: 'text/plain' }));
  const callWhileBlocked = await clientA.rpc('start_direct_call', { p_target_id: uidB, p_call_type: 'voice_1to1' });
  const roomWhileBlocked = await clientA.rpc('join_call_by_room_code', { p_room_code: bRoom.room_code });

  const unblk = await clientB.rpc('unblock_user', { p_target_id: uidA });
  const { data: pubAfterUnblock } = await clientA.rpc('get_public_profile_by_identifier', { p_identifier: 'friendqa_beta' });

  // Clean up test storage file
  await clientA.storage.from('chat-media').remove([`${uidA}/${convId}/allowed.txt`]);

  check(
    'block_cascade_and_full_enforcement_plus_unblock',
    !blk.error &&
      (searchWhileBlocked?.length ?? 0) === 0 &&
      pubWhileBlocked === null &&
      Boolean(reqWhileBlocked.error) &&
      Boolean(msgWhileBlocked.error) &&
      Boolean(mediaWhileBlocked.error) &&
      Boolean(callWhileBlocked.error) &&
      Boolean(roomWhileBlocked.error) &&
      !unblk.error &&
      pubAfterUnblock?.id === uidB,
    {
      searchWhileBlocked: searchWhileBlocked?.length,
      pubWhileBlocked,
      reqBlocked: Boolean(reqWhileBlocked.error),
      msgBlocked: Boolean(msgWhileBlocked.error),
      mediaBlocked: Boolean(mediaWhileBlocked.error),
      callBlocked: Boolean(callWhileBlocked.error),
      roomBlocked: Boolean(roomWhileBlocked.error),
      unblockedAndVisible: pubAfterUnblock?.id === uidB,
    },
  );

  const allPassed = Object.values(results).every((r) => r.ok);
  console.log(
    JSON.stringify(
      {
        allPassed,
        passedCount: Object.values(results).filter((r) => r.ok).length,
        totalCount: Object.keys(results).length,
        zunivoUids: { a: profA.zunivo_uid, b: profBRow.zunivo_uid },
        results,
      },
      null,
      2,
    ),
  );
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
