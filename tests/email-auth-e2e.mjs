import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://rhtdnscduxkvgqmshkje.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YcRhUNgtmLjLBtUxyjsExg_mrGDM80B';

const TEST_EMAIL = process.env.QA_EMAIL || `zunivo.emailqa.${Date.now()}@example.com`;
const TEST_USERNAME = process.env.QA_USERNAME || `emailqa_${String(Date.now()).slice(-6)}`;
const TEST_PASS = 'ZunivoQa2027!';

const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false },
});

async function main() {
  const results = {};

  const settingsRes = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
  const settings = await settingsRes.json();
  results.supabase_auth_settings = {
    ok: settingsRes.ok,
    email_enabled: settings?.external?.email,
    google_enabled: settings?.external?.google,
    mailer_autoconfirm: settings?.mailer_autoconfirm,
    disable_signup: settings?.disable_signup,
  };

  const googleRes = await fetch(
    `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent('https://zunivo-lake.vercel.app/auth/callback')}`,
    { redirect: 'manual' },
  );
  results.google_oauth_intact = {
    ok: googleRes.status === 302 && (googleRes.headers.get('location') || '').startsWith('https://accounts.google.com/'),
    status: googleRes.status,
  };

  const rpcAvail = await client.rpc('is_username_available', { p_username: TEST_USERNAME });
  results.rpc_username_available = { ok: !rpcAvail.error && rpcAvail.data === true, data: rpcAvail.data };

  const signUpRes = await client.auth.signUp({
    email: TEST_EMAIL,
    password: TEST_PASS,
    options: {
      data: {
        username: TEST_USERNAME,
        display_name: 'ZUNIVO Email QA',
        date_of_birth: '1998-05-14',
        country_code: 'PK',
        is_private: true,
      },
      emailRedirectTo: 'https://zunivo-lake.vercel.app/auth/callback',
    },
  });

  results.signup_smtp_probe = {
    ok: !signUpRes.error && Boolean(signUpRes.data.user?.id),
    userId: signUpRes.data.user?.id ?? null,
    confirmationSentAt: signUpRes.data.user?.confirmation_sent_at ?? null,
    error: signUpRes.error ? { status: signUpRes.error.status, message: signUpRes.error.message } : null,
  };

  const recoverRes = await client.auth.resetPasswordForEmail(TEST_EMAIL, {
    redirectTo: 'https://zunivo-lake.vercel.app/auth/reset-password',
  });
  results.forgot_password_smtp_probe = {
    ok: !recoverRes.error,
    error: recoverRes.error ? { status: recoverRes.error.status, message: recoverRes.error.message } : null,
  };

  console.log(JSON.stringify({ email: TEST_EMAIL, username: TEST_USERNAME, results }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
