export interface CountryDialCode {
  code: string;
  name: string;
  dial: string;
  placeholder: string;
  minDigits: number;
  maxDigits: number;
}

export const COUNTRIES: CountryDialCode[] = [
  { code: 'PK', name: 'Pakistan', dial: '+92', placeholder: '300 1234567', minDigits: 10, maxDigits: 10 },
  { code: 'AE', name: 'United Arab Emirates', dial: '+971', placeholder: '50 123 4567', minDigits: 9, maxDigits: 9 },
  { code: 'SA', name: 'Saudi Arabia', dial: '+966', placeholder: '50 123 4567', minDigits: 9, maxDigits: 9 },
  { code: 'GB', name: 'United Kingdom', dial: '+44', placeholder: '7700 900123', minDigits: 10, maxDigits: 10 },
  { code: 'US', name: 'United States', dial: '+1', placeholder: '415 555 0199', minDigits: 10, maxDigits: 10 },
  { code: 'CA', name: 'Canada', dial: '+1', placeholder: '416 555 0199', minDigits: 10, maxDigits: 10 },
  { code: 'IN', name: 'India', dial: '+91', placeholder: '98765 43210', minDigits: 10, maxDigits: 10 },
  { code: 'TR', name: 'Turkey', dial: '+90', placeholder: '532 123 4567', minDigits: 10, maxDigits: 10 },
  { code: 'DE', name: 'Germany', dial: '+49', placeholder: '151 23456789', minDigits: 10, maxDigits: 11 },
  { code: 'FR', name: 'France', dial: '+33', placeholder: '6 12 34 56 78', minDigits: 9, maxDigits: 9 },
  { code: 'AU', name: 'Australia', dial: '+61', placeholder: '412 345 678', minDigits: 9, maxDigits: 9 },
  { code: 'QA', name: 'Qatar', dial: '+974', placeholder: '5512 3456', minDigits: 8, maxDigits: 8 },
  { code: 'KW', name: 'Kuwait', dial: '+965', placeholder: '5001 2345', minDigits: 8, maxDigits: 8 },
  { code: 'OM', name: 'Oman', dial: '+968', placeholder: '9212 3456', minDigits: 8, maxDigits: 8 },
  { code: 'MY', name: 'Malaysia', dial: '+60', placeholder: '12 345 6789', minDigits: 9, maxDigits: 10 },
  { code: 'SG', name: 'Singapore', dial: '+65', placeholder: '8123 4567', minDigits: 8, maxDigits: 8 },
  { code: 'ID', name: 'Indonesia', dial: '+62', placeholder: '812 3456 7890', minDigits: 9, maxDigits: 12 },
  { code: 'EG', name: 'Egypt', dial: '+20', placeholder: '100 123 4567', minDigits: 10, maxDigits: 10 },
  { code: 'NG', name: 'Nigeria', dial: '+234', placeholder: '802 123 4567', minDigits: 10, maxDigits: 10 },
  { code: 'ZA', name: 'South Africa', dial: '+27', placeholder: '71 123 4567', minDigits: 9, maxDigits: 9 },
  { code: 'BR', name: 'Brazil', dial: '+55', placeholder: '11 91234 5678', minDigits: 10, maxDigits: 11 },
  { code: 'JP', name: 'Japan', dial: '+81', placeholder: '90 1234 5678', minDigits: 10, maxDigits: 10 },
  { code: 'KR', name: 'South Korea', dial: '+82', placeholder: '10 1234 5678', minDigits: 9, maxDigits: 10 },
  { code: 'NL', name: 'Netherlands', dial: '+31', placeholder: '6 12345678', minDigits: 9, maxDigits: 9 },
  { code: 'ES', name: 'Spain', dial: '+34', placeholder: '612 345 678', minDigits: 9, maxDigits: 9 },
  { code: 'IT', name: 'Italy', dial: '+39', placeholder: '312 345 6789', minDigits: 9, maxDigits: 10 },
  { code: 'BD', name: 'Bangladesh', dial: '+880', placeholder: '1711 123456', minDigits: 10, maxDigits: 10 },
];

export function formatPhoneToE164(country: CountryDialCode, rawLocal: string): { valid: boolean; e164: string; error?: string } {
  const dialDigits = country.dial.replace(/\D/g, '');
  let digits = rawLocal.replace(/\D/g, '');

  // Support users pasting "+92 300 1234567", "0092 300 1234567", or "923001234567" while Pakistan (+92) is selected
  if (digits.startsWith(`00${dialDigits}`) && digits.length - (dialDigits.length + 2) >= country.minDigits) {
    digits = digits.slice(dialDigits.length + 2);
  } else if (digits.startsWith(dialDigits) && digits.length - dialDigits.length >= country.minDigits && digits.length > country.maxDigits) {
    digits = digits.slice(dialDigits.length);
  }

  digits = digits.replace(/^0+/, '');
  if (digits.length < country.minDigits || digits.length > country.maxDigits) {
    return {
      valid: false,
      e164: `${country.dial}${digits}`,
      error: `${country.name} numbers require ${country.minDigits}${country.minDigits === country.maxDigits ? '' : `–${country.maxDigits}`} digits (without leading 0).`,
    };
  }
  if (country.code === 'PK' && !/^3\d{9}$/.test(digits)) {
    return {
      valid: false,
      e164: `${country.dial}${digits}`,
      error: 'Pakistan mobile numbers must start with 3 (e.g. 300 1234567).',
    };
  }
  const e164 = `${country.dial}${digits}`;
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
    return { valid: false, e164, error: 'Phone number does not match international E.164 format.' };
  }
  return { valid: true, e164 };
}

export function validateUsername(username: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Username must be 3–30 characters using lowercase letters, numbers, or underscores.',
    };
  }
  return { valid: true, normalized };
}
