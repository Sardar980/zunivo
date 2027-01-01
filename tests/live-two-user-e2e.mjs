/**
 * ZUNIVO v1.1.0 — Live Two-User Real-World Integration & RLS Penetration Test Suite
 * Tests real Supabase Auth, E2EE Messaging, File/Voice/PDF Storage, Group Chats,
 * Read Receipts, Reactions, Edits, Deletions, Social Feed, Stories, Clips, Communities,
 * Share Studio, Free-First AI, RLS Attack Resistance, and GDPR Data Export + Account Deletion.
 */
import { createClient } from '@supabase/supabase-js';
import { webcrypto } from 'node:crypto';

const crypto = webcrypto;
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://rhtdnscduxkvgqmshkje.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

const results = [];
const record = (name, pass, detail = '') => {
  results.push({ name, status: pass ? 'PASS' : 'FAIL', detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!pass) process.exitCode = 1;
};

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}
function base64ToBytes(b64) {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

async function run() {
  const emailA = process.env.QA_EMAIL_A;
  const emailB = process.env.QA_EMAIL_B;
  const pass = process.env.QA_PASSWORD;

  const clientA = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const clientB = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1. Login both real accounts
  const { data: loginA, error: errA } = await clientA.auth.signInWithPassword({ email: emailA, password: pass });
  const { data: loginB, error: errB } = await clientB.auth.signInWithPassword({ email: emailB, password: pass });
  record('Auth: User A & User B real signInWithPassword', Boolean(loginA.session && loginB.session && !errA && !errB), errA?.message || errB?.message || `uidA=${loginA.user?.id?.slice(0, 8)} uidB=${loginB.user?.id?.slice(0, 8)}`);
  if (!loginA.session || !loginB.session) return;

  const uidA = loginA.user.id;
  const uidB = loginB.user.id;

  // Verify auto-created profiles
  const { data: profA } = await clientA.from('profiles').select('*').eq('id', uidA).single();
  const { data: profB } = await clientB.from('profiles').select('*').eq('id', uidB).single();
  record('Auth Trigger: Auto-created profiles with ZNV UID', Boolean(profA?.zunivo_uid && profB?.zunivo_uid), `${profA?.username} & ${profB?.username}`);

  // 2. E2EE Keypair Generation & Device Registration for A & B
  const kpA = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const kpB = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pubA = await crypto.subtle.exportKey('jwk', kpA.publicKey);
  const pubB = await crypto.subtle.exportKey('jwk', kpB.publicKey);

  const { error: devErrA } = await clientA.from('user_devices').insert({ user_id: uidA, device_name: 'QA Device A', platform: 'web', device_fingerprint: `qa-a-${Date.now()}`, e2ee_identity_pub_jwk: pubA });
  const { error: devErrB } = await clientB.from('user_devices').insert({ user_id: uidB, device_name: 'QA Device B', platform: 'web', device_fingerprint: `qa-b-${Date.now()}`, e2ee_identity_pub_jwk: pubB });
  record('E2EE Registry: Register device public keys in user_devices', !devErrA && !devErrB, devErrA?.message || devErrB?.message || 'OK');

  // 3. Create 1:1 Direct Conversation & Test Real E2EE Encrypt/Decrypt across A -> B
  const { data: conv, error: convErr } = await clientA.from('conversations').insert({ type: 'direct', created_by: uidA, is_e2ee_enabled: true }).select('*').single();
  await clientA.from('conversation_participants').insert([
    { conversation_id: conv.id, user_id: uidA, role: 'owner', status: 'accepted' },
    { conversation_id: conv.id, user_id: uidB, role: 'member', status: 'accepted' },
  ]);
  record('Messaging: Create 1:1 conversation with User A & User B', Boolean(conv?.id && !convErr), conv?.id);

  // Derive shared AES-256-GCM key independently on A and B
  async function deriveShared(priv, peerPubJwk, convId) {
    const peerPub = await crypto.subtle.importKey('jwk', peerPubJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, priv, 256);
    const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(`zunivo-e2ee-v1:${convId}`), info: new TextEncoder().encode('zunivo-aes256-gcm-message-key') },
      hkdf,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }
  const keyA = await deriveShared(kpA.privateKey, pubB, conv.id);
  const keyB = await deriveShared(kpB.privateKey, pubA, conv.id);
  const secretPlaintext = 'Hello from User A — Real ZUNIVO E2EE Verified!';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keyA, new TextEncoder().encode(secretPlaintext));
  const { data: msg1, error: msg1Err } = await clientA.from('messages').insert({
    conversation_id: conv.id,
    sender_id: uidA,
    message_type: 'text',
    is_e2ee: true,
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(iv),
    body: null,
  }).select('*').single();

  const { data: fetchedByB } = await clientB.from('messages').select('*').eq('id', msg1.id).single();
  const decryptedBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(fetchedByB.iv) }, keyB, base64ToBytes(fetchedByB.ciphertext));
  const decryptedText = new TextDecoder().decode(decryptedBuf);
  record('Messaging E2EE: User A encrypts -> DB ciphertext -> User B decrypts exact plaintext', !msg1Err && decryptedText === secretPlaintext && fetchedByB.body === null, 'Plaintext never stored on server');

  // 4. Replies, Reactions, Read Receipts, Edit, Unread Count & Media/PDF/Voice Uploads
  const { data: replyMsg, error: repErr } = await clientB.from('messages').insert({
    conversation_id: conv.id,
    sender_id: uidB,
    message_type: 'text',
    body: 'Reply from User B',
    reply_to_id: msg1.id,
  }).select('*').single();
  const { error: reactErr } = await clientB.from('message_reactions').insert({ message_id: msg1.id, user_id: uidB, emoji: '🔥' });
  const { error: rcptErr } = await clientB.from('message_receipts').upsert({ message_id: msg1.id, user_id: uidB, read_at: new Date().toISOString() }, { onConflict: 'message_id,user_id' });
  const { error: editErr } = await clientB.from('messages').update({ body: 'Edited reply from User B', is_edited: true, edited_at: new Date().toISOString() }).eq('id', replyMsg.id);
  record('Messaging Features: Reply, Reaction, Read Receipt & Sender Edit', !repErr && !reactErr && !rcptErr && !editErr);

  // Upload test PDF + Voice blob to private chat-media and verify User B participant signed URL access!
  const pdfPath = `${uidA}/${conv.id}/test_doc.pdf`;
  const voicePath = `${uidA}/${conv.id}/voice_note.webm`;
  const { error: upPdfErr } = await clientA.storage.from('chat-media').upload(pdfPath, new Blob(['%PDF-1.4 ZUNIVO QA'], { type: 'application/pdf' }));
  const { error: upVoiceErr } = await clientA.storage.from('chat-media').upload(voicePath, new Blob(['WEBM_QA_VOICE'], { type: 'audio/webm' }));
  const { data: signedByB, error: signErrB } = await clientB.storage.from('chat-media').createSignedUrl(pdfPath, 60);
  record('Messaging Storage: Private chat-media PDF & Voice upload + Participant-scoped read by User B', !upPdfErr && !upVoiceErr && !signErrB && Boolean(signedByB?.signedUrl));

  // Group Chat test
  const { data: grp, error: grpErr } = await clientA.from('conversations').insert({ type: 'group', title: 'QA Group', created_by: uidA, is_e2ee_enabled: false }).select('*').single();
  await clientA.from('conversation_participants').insert([
    { conversation_id: grp.id, user_id: uidA, role: 'owner', status: 'accepted' },
    { conversation_id: grp.id, user_id: uidB, role: 'member', status: 'accepted' },
  ]);
  const { error: gMsgErr } = await clientB.from('messages').insert({ conversation_id: grp.id, sender_id: uidB, message_type: 'text', body: 'Hello Group!' });
  record('Messaging: Group chat creation & multi-user messaging', !grpErr && !gMsgErr);

  // 5. SECURITY RLS PENETRATION TESTS (MUST REJECT!)
  const { error: tamperMsgErr } = await clientB.from('messages').update({ body: 'HACKED BY B' }).eq('id', msg1.id);
  record('Security Attack 1: User B blocked from tampering with User A message body (Trigger Guard)', Boolean(tamperMsgErr), tamperMsgErr?.message || 'UNEXPECTEDLY ALLOWED!');

  const { error: normalProfErr } = await clientB.from('profiles').update({ bio: 'Updated QA bio cleanly' }).eq('id', uidB);
  record('Profile Update: User B updates own bio cleanly with zero RLS recursion', !normalProfErr, normalProfErr?.message || 'OK');

  const { error: roleEscErr } = await clientB.from('profiles').update({ role: 'super_admin' }).eq('id', uidB);
  record('Security Attack 2: User B blocked from self-escalating role to super_admin (Trigger Guard)', Boolean(roleEscErr) && roleEscErr.message.includes('Unauthorized'), roleEscErr?.message || 'UNEXPECTEDLY ALLOWED!');

  await clientA.from('share_studio_drafts').insert({ user_id: uidA, title: 'Private Draft A', base_caption: 'Top Secret' });
  const { data: leakedDrafts } = await clientB.from('share_studio_drafts').select('*').eq('user_id', uidA);
  record('Security Attack 3: User B receives 0 rows reading User A private Share Studio drafts (RLS)', (leakedDrafts?.length ?? 0) === 0);

  // 6. SOCIAL FEATURES END-TO-END (Posts, Atomic Likes/Comments, Follows, Stories, Clips, Communities & Polls)
  const { data: post } = await clientA.from('posts').insert({ author_id: uidA, post_type: 'text', content: 'ZUNIVO QA Post #zunivo', hashtags: ['zunivo'], visibility: 'public' }).select('*').single();
  await clientB.from('post_reactions').insert({ post_id: post.id, user_id: uidB, reaction_type: 'like' });
  await clientB.from('post_comments').insert({ post_id: post.id, author_id: uidB, content: 'Great post from User B!' });
  await clientB.from('post_bookmarks').insert({ user_id: uidB, post_id: post.id });
  await clientB.from('follows').insert({ follower_id: uidB, following_id: uidA, status: 'accepted' });
  const { data: postUpdated } = await clientA.from('posts').select('likes_count,comments_count').eq('id', post.id).single();
  record('Social Feed: Cross-user Like, Comment, Bookmark, Follow & Atomic DB Counters', postUpdated?.likes_count === 1 && postUpdated?.comments_count === 1, JSON.stringify(postUpdated));

  // Story + View
  const { data: story } = await clientA.from('stories').insert({ author_id: uidA, story_type: 'text', text_content: '24h QA Story', privacy: 'everyone', highlight_title: 'QA' }).select('*').single();
  const { error: stViewErr } = await clientB.from('story_views').insert({ story_id: story.id, viewer_id: uidB, reaction: '❤️' });
  record('Stories & Highlights: Create 24h story + cross-user view & reaction', Boolean(story?.id && !stViewErr));

  // Clip + Atomic Like/Save
  const { data: clip } = await clientA.from('clips').insert({ author_id: uidA, video_url: 'https://example.invalid/qa.mp4', caption: 'QA Clip', is_draft: false }).select('*').single();
  await clientB.from('clip_interactions').insert([
    { clip_id: clip.id, user_id: uidB, interaction_type: 'like' },
    { clip_id: clip.id, user_id: uidB, interaction_type: 'save' },
  ]);
  const { data: clipUpdated } = await clientA.from('clips').select('likes_count,saves_count').eq('id', clip.id).single();
  record('Clips: Publish + cross-user Like/Save atomic counters', clipUpdated?.likes_count === 1 && clipUpdated?.saves_count === 1, JSON.stringify(clipUpdated));

  // Community + Channels + Join + Poll Vote
  const { data: comm } = await clientA.from('communities').insert({ slug: `qa-comm-${Date.now().toString(36)}`, name: 'QA Community', owner_id: uidA, visibility: 'public' }).select('*').single();
  await clientA.from('community_members').insert({ community_id: comm.id, user_id: uidA, role: 'owner', status: 'approved' });
  await clientB.from('community_members').insert({ community_id: comm.id, user_id: uidB, role: 'member', status: 'approved' });
  const { data: poll } = await clientA.from('community_polls').insert({ community_id: comm.id, author_id: uidA, question: 'Ship v1.1.0?', options: ['Yes', 'Absolutely'] }).select('*').single();
  const { error: voteErr } = await clientB.from('community_poll_votes').insert({ poll_id: poll.id, user_id: uidB, option_index: 0 });
  const { data: commUpdated } = await clientA.from('communities').select('member_count').eq('id', comm.id).single();
  record('Communities & Polls: Create, Join, Atomic member_count & Cross-user Poll Vote', !voteErr && commUpdated?.member_count === 2, `members=${commUpdated?.member_count}`);

  // 7. Edge Functions (Free-First AI Status, Share Studio Status, GDPR Export & Account Deletion)
  const aiStatus = await fetch(`${SUPABASE_URL}/functions/v1/ai-assistant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${loginA.session.access_token}` },
    body: JSON.stringify({ action: 'status' }),
  }).then((r) => r.json());
  record('Edge Fn ai-assistant v2: Free-First policy & autoPaidSwitch=false verified', aiStatus.freeFirstPolicy === true && aiStatus.autoPaidSwitch === false);

  const shareStatus = await fetch(`${SUPABASE_URL}/functions/v1/social-oauth-publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${loginA.session.access_token}` },
    body: JSON.stringify({ action: 'status' }),
  }).then((r) => r.json());
  record('Edge Fn social-oauth-publish: Official platform capability matrix returned', Array.isArray(shareStatus.capabilities) && shareStatus.capabilities.length === 6);

  const expRes = await fetch(`${SUPABASE_URL}/functions/v1/account-data-ops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${loginA.session.access_token}` },
    body: JSON.stringify({ action: 'export' }),
  });
  const expJson = await expRes.json();
  record('GDPR Account Export (account-data-ops): Complete user JSON exported', expRes.status === 200 && expJson.account?.id === uidA);

  // Clean up test storage files & permanently delete BOTH QA users via account-data-ops!
  await clientA.storage.from('chat-media').remove([pdfPath, voicePath]);
  const delA = await fetch(`${SUPABASE_URL}/functions/v1/account-data-ops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${loginA.session.access_token}` },
    body: JSON.stringify({ action: 'delete_account', confirm: 'DELETE_MY_ZUNIVO_ACCOUNT' }),
  });
  const delB = await fetch(`${SUPABASE_URL}/functions/v1/account-data-ops`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${loginB.session.access_token}` },
    body: JSON.stringify({ action: 'delete_account', confirm: 'DELETE_MY_ZUNIVO_ACCOUNT' }),
  });
  record('GDPR Account Deletion & Cleanup: Both ephemeral QA users deleted cleanly', delA.status === 200 && delB.status === 200);

  console.log('\nSUMMARY:', JSON.stringify({ total: results.length, passed: results.filter((r) => r.status === 'PASS').length, failed: results.filter((r) => r.status === 'FAIL').length }));
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
