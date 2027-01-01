import { describe, expect, it, vi } from 'vitest';
import { COUNTRIES, formatPhoneToE164 } from '../src/lib/countries';
import { formatFriendlyPhoneOtpError } from '../src/lib/phoneAuth';
import {
  buildTextBeeOtpMessage,
  DEFAULT_TEXTBEE_BASE_URL,
  maskPhoneForLog,
  normalizePhoneToE164,
  redactSecrets,
  resolveTextBeeEndpoint,
  sendTextBeeSms,
  type SafeLogEntry,
} from '../supabase/functions/auth-phone-otp/textbee';

describe('ZUNIVO Official TextBee REST API Integration (Mocked)', () => {
  const MOCK_API_KEY = 'tb_live_mock_secret_key_99887766';
  const PK_PHONE = '+923001234567';
  const MOCK_OTP = '482910';

  it('resolves official TextBee endpoint with default base URL and optional deviceId', () => {
    expect(resolveTextBeeEndpoint()).toBe(`${DEFAULT_TEXTBEE_BASE_URL}/gateway/send-sms`);
    expect(resolveTextBeeEndpoint('https://api.textbee.dev/api/v1///')).toBe(
      'https://api.textbee.dev/api/v1/gateway/send-sms',
    );
    expect(resolveTextBeeEndpoint(undefined, 'dev_abc123')).toBe(
      'https://api.textbee.dev/api/v1/gateway/devices/dev_abc123/send-sms',
    );
  });

  it('sends exact official TextBee POST /gateway/send-sms request with x-api-key and JSON recipients payload', async () => {
    const capturedLogs: SafeLogEntry[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.textbee.dev/api/v1/gateway/send-sms');
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['x-api-key']).toBe(MOCK_API_KEY);
      expect(JSON.parse(String(init?.body))).toEqual({
        recipients: [PK_PHONE],
        message: buildTextBeeOtpMessage(MOCK_OTP),
      });

      return new Response(JSON.stringify({ data: { smsBatchId: 'batch_001', status: 'queued' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: (entry) => capturedLogs.push(entry),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.httpStatus).toBe(201);
      expect(result.providerMessageId).toBe('batch_001');
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Safe logging audit: API key, raw OTP, and full phone must NEVER appear in logs
    const serializedLogs = JSON.stringify(capturedLogs);
    expect(serializedLogs).not.toContain(MOCK_API_KEY);
    expect(serializedLogs).not.toContain(MOCK_OTP);
    expect(serializedLogs).not.toContain(PK_PHONE);
    expect(serializedLogs).toContain(maskPhoneForLog(PK_PHONE));
  });

  it('handles 401/403 auth failure safely without leaking API key', async () => {
    const logs: SafeLogEntry[] = [];
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: `Unauthorized key ${MOCK_API_KEY}` }), { status: 401 }),
    );

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: (e) => logs.push(e),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('SMS_PROVIDER_AUTH_FAILED');
      expect(result.httpStatus).toBe(502);
      expect(result.message).not.toContain(MOCK_API_KEY);
    }
    expect(JSON.stringify(logs)).not.toContain(MOCK_API_KEY);
  });

  it('handles 429 provider rate limit cleanly', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: 'Daily limit exceeded' }), { status: 429 }),
    );

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: () => {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('SMS_PROVIDER_RATE_LIMITED');
      expect(result.httpStatus).toBe(429);
    }
  });

  it('redacts secrets and OTP text if upstream 500 error echoes request details', async () => {
    const otpMsg = buildTextBeeOtpMessage(MOCK_OTP);
    const mockFetch = vi.fn(async () =>
      new Response(`Internal error echoing key=${MOCK_API_KEY} body=${otpMsg}`, { status: 500 }),
    );

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: otpMsg,
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: () => {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('SMS_GATEWAY_REJECTED');
      expect(result.message).not.toContain(MOCK_API_KEY);
      expect(result.message).not.toContain(MOCK_OTP);
      expect(result.message).toContain('[REDACTED]');
    }
    expect(redactSecrets(`leak ${MOCK_API_KEY}`, [MOCK_API_KEY])).toBe('leak [REDACTED]');
  });

  it('aborts cleanly on timeout and maps to SMS_PROVIDER_TIMEOUT (504)', async () => {
    const mockFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    );

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      timeoutMs: 1000,
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: () => {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('SMS_PROVIDER_TIMEOUT');
      expect(result.httpStatus).toBe(504);
    }
  });

  it('rejects missing API key and invalid E.164 recipient before making network calls', async () => {
    const mockFetch = vi.fn();

    const noKey = await sendTextBeeSms({
      apiKey: '   ',
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: () => {},
    });
    expect(noKey.ok).toBe(false);
    if (!noKey.ok) expect(noKey.errorCode).toBe('SMS_PROVIDER_NOT_CONFIGURED');

    const badPhone = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: '03001234567',
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: () => {},
    });
    expect(badPhone.ok).toBe(false);
    if (!badPhone.ok) expect(badPhone.errorCode).toBe('INVALID_PHONE');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('maps TextBee timeout/auth/rate-limit/device-offline error codes to safe frontend messages', () => {
    expect(formatFriendlyPhoneOtpError('SMS_PROVIDER_TIMEOUT')).toContain('timed out');
    expect(formatFriendlyPhoneOtpError('SMS_PROVIDER_AUTH_FAILED')).not.toContain('TEXTBEE_API_KEY');
    expect(formatFriendlyPhoneOtpError('SMS_PROVIDER_RATE_LIMITED')).toContain('limit');
    expect(formatFriendlyPhoneOtpError('SMS_GATEWAY_DEVICE_OFFLINE')).toContain('SIM');
  });

  it('detects offline gateway / SIM failures and redacts recipient phone numbers from upstream errors', async () => {
    const logs: SafeLogEntry[] = [];
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: `Device offline for recipient ${PK_PHONE}` }), { status: 400 }),
    );

    const result = await sendTextBeeSms({
      apiKey: MOCK_API_KEY,
      recipientE164: PK_PHONE,
      message: buildTextBeeOtpMessage(MOCK_OTP),
      fetchImpl: mockFetch as unknown as typeof fetch,
      logger: (e) => logs.push(e),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('SMS_GATEWAY_DEVICE_OFFLINE');
      expect(result.httpStatus).toBe(503);
      expect(result.message).not.toContain(PK_PHONE);
      expect(result.message).not.toContain(MOCK_API_KEY);
    }
    expect(JSON.stringify(logs)).not.toContain(PK_PHONE);
  });
});

describe('ZUNIVO Pakistan (+92) & International E.164 Phone Number Handling', () => {
  const pk = COUNTRIES.find((c) => c.code === 'PK')!;

  it('normalizes local, spaced, dashed, and pasted +92 / 0092 / 92 Pakistan mobile formats on frontend', () => {
    expect(formatPhoneToE164(pk, '0300 1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(formatPhoneToE164(pk, '300-123-4567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(formatPhoneToE164(pk, '+92 300 1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(formatPhoneToE164(pk, '0092 300 1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(formatPhoneToE164(pk, '923001234567')).toEqual({ valid: true, e164: '+923001234567' });
  });

  it('rejects malformed, non-mobile, too-short, and too-long Pakistan phone inputs on frontend', () => {
    expect(formatPhoneToE164(pk, '03001234').valid).toBe(false);
    expect(formatPhoneToE164(pk, '0300123456789').valid).toBe(false);
    expect(formatPhoneToE164(pk, '1234567890').valid).toBe(false);
    expect(formatPhoneToE164(pk, '').valid).toBe(false);
  });

  it('normalizes Pakistan & international numbers accurately on backend normalizePhoneToE164', () => {
    expect(normalizePhoneToE164('0300-1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(normalizePhoneToE164('+92 0300 1234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(normalizePhoneToE164('00923001234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(normalizePhoneToE164('923001234567')).toEqual({ valid: true, e164: '+923001234567' });
    expect(normalizePhoneToE164('3001234567', 'PK')).toEqual({ valid: true, e164: '+923001234567' });
    expect(normalizePhoneToE164('+44 7700 900123')).toEqual({ valid: true, e164: '+447700900123' });
    expect(normalizePhoneToE164('0014155550199')).toEqual({ valid: true, e164: '+14155550199' });
    expect(normalizePhoneToE164('+920001234567').valid).toBe(false);
    expect(normalizePhoneToE164('+921234567890').valid).toBe(false);
    expect(normalizePhoneToE164('abc123').valid).toBe(false);
  });
});
