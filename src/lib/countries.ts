export interface CountryDialCode {
  code: string;
  name: string;
  dial: string;
  flag: string;
  placeholder: string;
  minDigits: number;
  maxDigits: number;
}

export function isoToFlag(iso2: string): string {
  const upper = iso2.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '🌐';
  return String.fromCodePoint(
    0x1f1e6 + (upper.charCodeAt(0) - 65),
    0x1f1e6 + (upper.charCodeAt(1) - 65),
  );
}

type RawCountryTuple = [code: string, name: string, dial: string, placeholder: string, minDigits: number, maxDigits: number];

const RAW_COUNTRIES: RawCountryTuple[] = [
  // Featured / Priority Countries
  ['PK', 'Pakistan', '+92', '300 1234567', 10, 10],
  ['QA', 'Qatar', '+974', '5512 3456', 8, 8],
  ['SA', 'Saudi Arabia', '+966', '50 123 4567', 9, 9],
  ['AE', 'United Arab Emirates', '+971', '50 123 4567', 9, 9],
  ['US', 'United States', '+1', '415 555 0199', 10, 10],
  ['GB', 'United Kingdom', '+44', '7700 900123', 10, 10],

  // Complete International Directory (Alphabetical)
  ['AF', 'Afghanistan', '+93', '70 123 4567', 9, 9],
  ['AL', 'Albania', '+355', '67 212 3456', 9, 9],
  ['DZ', 'Algeria', '+213', '551 23 45 67', 9, 9],
  ['AD', 'Andorra', '+376', '312 345', 6, 9],
  ['AO', 'Angola', '+244', '923 123 456', 9, 9],
  ['AG', 'Antigua and Barbuda', '+1268', '464 1234', 7, 7],
  ['AR', 'Argentina', '+54', '9 11 2345 6789', 10, 11],
  ['AM', 'Armenia', '+374', '77 123456', 8, 8],
  ['AU', 'Australia', '+61', '412 345 678', 9, 9],
  ['AT', 'Austria', '+43', '664 123456', 10, 13],
  ['AZ', 'Azerbaijan', '+994', '40 123 45 67', 9, 9],
  ['BS', 'Bahamas', '+1242', '359 1234', 7, 7],
  ['BH', 'Bahrain', '+973', '3600 1234', 8, 8],
  ['BD', 'Bangladesh', '+880', '1711 123456', 10, 10],
  ['BB', 'Barbados', '+1246', '250 1234', 7, 7],
  ['BY', 'Belarus', '+375', '29 491 1911', 9, 9],
  ['BE', 'Belgium', '+32', '470 12 34 56', 9, 9],
  ['BZ', 'Belize', '+501', '622 1234', 7, 7],
  ['BJ', 'Benin', '+229', '90 01 12 34', 8, 8],
  ['BT', 'Bhutan', '+975', '17 12 34 56', 8, 8],
  ['BO', 'Bolivia', '+591', '712 34567', 8, 8],
  ['BA', 'Bosnia and Herzegovina', '+387', '61 123 456', 8, 9],
  ['BW', 'Botswana', '+267', '71 123 456', 7, 8],
  ['BR', 'Brazil', '+55', '11 91234 5678', 10, 11],
  ['BN', 'Brunei', '+673', '712 3456', 7, 7],
  ['BG', 'Bulgaria', '+359', '88 123 4567', 8, 9],
  ['BF', 'Burkina Faso', '+226', '70 12 34 56', 8, 8],
  ['BI', 'Burundi', '+257', '79 56 12 34', 8, 8],
  ['KH', 'Cambodia', '+855', '91 234 567', 8, 9],
  ['CM', 'Cameroon', '+237', '6 71 23 45 67', 9, 9],
  ['CA', 'Canada', '+1', '416 555 0199', 10, 10],
  ['CV', 'Cape Verde', '+238', '991 12 34', 7, 7],
  ['CF', 'Central African Republic', '+236', '70 01 23 45', 8, 8],
  ['TD', 'Chad', '+235', '63 01 23 45', 8, 8],
  ['CL', 'Chile', '+56', '9 6123 4567', 9, 9],
  ['CN', 'China', '+86', '131 2345 6789', 11, 11],
  ['CO', 'Colombia', '+57', '321 1234567', 10, 10],
  ['KM', 'Comoros', '+269', '321 23 45', 7, 7],
  ['CG', 'Congo', '+242', '06 123 4567', 9, 9],
  ['CD', 'Congo (DRC)', '+243', '991 234 567', 9, 9],
  ['CR', 'Costa Rica', '+506', '8312 3456', 8, 8],
  ['CI', 'Côte d’Ivoire', '+225', '01 23 45 67 89', 8, 10],
  ['HR', 'Croatia', '+385', '91 234 5678', 8, 9],
  ['CU', 'Cuba', '+53', '5 1234567', 8, 8],
  ['CY', 'Cyprus', '+357', '96 123456', 8, 8],
  ['CZ', 'Czechia', '+420', '601 123 456', 9, 9],
  ['DK', 'Denmark', '+45', '32 12 34 56', 8, 8],
  ['DJ', 'Djibouti', '+253', '77 83 10 01', 8, 8],
  ['DM', 'Dominica', '+1767', '225 1234', 7, 7],
  ['DO', 'Dominican Republic', '+1809', '234 5678', 7, 7],
  ['EC', 'Ecuador', '+593', '99 123 4567', 9, 9],
  ['EG', 'Egypt', '+20', '100 123 4567', 10, 10],
  ['SV', 'El Salvador', '+503', '7012 3456', 8, 8],
  ['GQ', 'Equatorial Guinea', '+240', '222 123 456', 9, 9],
  ['ER', 'Eritrea', '+291', '7 123 456', 7, 7],
  ['EE', 'Estonia', '+372', '5123 4567', 7, 8],
  ['SZ', 'Eswatini', '+268', '7612 3456', 8, 8],
  ['ET', 'Ethiopia', '+251', '91 123 4567', 9, 9],
  ['FJ', 'Fiji', '+679', '701 2345', 7, 7],
  ['FI', 'Finland', '+358', '41 2345678', 7, 10],
  ['FR', 'France', '+33', '6 12 34 56 78', 9, 9],
  ['GA', 'Gabon', '+241', '06 03 12 34', 7, 8],
  ['GM', 'Gambia', '+220', '301 2345', 7, 7],
  ['GE', 'Georgia', '+995', '555 12 34 56', 9, 9],
  ['DE', 'Germany', '+49', '151 23456789', 10, 11],
  ['GH', 'Ghana', '+233', '23 123 4567', 9, 9],
  ['GR', 'Greece', '+30', '691 234 5678', 10, 10],
  ['GD', 'Grenada', '+1473', '403 1234', 7, 7],
  ['GT', 'Guatemala', '+502', '5123 4567', 8, 8],
  ['GN', 'Guinea', '+224', '601 12 34 56', 9, 9],
  ['GW', 'Guinea-Bissau', '+245', '955 012 345', 7, 9],
  ['GY', 'Guyana', '+592', '609 1234', 7, 7],
  ['HT', 'Haiti', '+509', '34 10 1234', 8, 8],
  ['HN', 'Honduras', '+504', '9123 4567', 8, 8],
  ['HK', 'Hong Kong', '+852', '5123 4567', 8, 8],
  ['HU', 'Hungary', '+36', '20 123 4567', 9, 9],
  ['IS', 'Iceland', '+354', '611 1234', 7, 7],
  ['IN', 'India', '+91', '98765 43210', 10, 10],
  ['ID', 'Indonesia', '+62', '812 3456 7890', 9, 12],
  ['IR', 'Iran', '+98', '912 345 6789', 10, 10],
  ['IQ', 'Iraq', '+964', '791 234 5678', 10, 10],
  ['IE', 'Ireland', '+353', '85 012 3456', 9, 9],
  ['IL', 'Israel', '+972', '50 123 4567', 9, 9],
  ['IT', 'Italy', '+39', '312 345 6789', 9, 10],
  ['JM', 'Jamaica', '+1876', '210 1234', 7, 7],
  ['JP', 'Japan', '+81', '90 1234 5678', 10, 10],
  ['JO', 'Jordan', '+962', '7 9012 3456', 9, 9],
  ['KZ', 'Kazakhstan', '+7', '771 000 9998', 10, 10],
  ['KE', 'Kenya', '+254', '712 123456', 9, 9],
  ['KI', 'Kiribati', '+686', '7200 1234', 5, 8],
  ['KP', 'North Korea', '+850', '192 123 4567', 8, 10],
  ['KR', 'South Korea', '+82', '10 1234 5678', 9, 10],
  ['XK', 'Kosovo', '+383', '43 201 234', 8, 9],
  ['KW', 'Kuwait', '+965', '5001 2345', 8, 8],
  ['KG', 'Kyrgyzstan', '+996', '700 123 456', 9, 9],
  ['LA', 'Laos', '+856', '20 23 123 456', 8, 10],
  ['LV', 'Latvia', '+371', '21 234 567', 8, 8],
  ['LB', 'Lebanon', '+961', '71 123 456', 7, 8],
  ['LS', 'Lesotho', '+266', '5012 3456', 8, 8],
  ['LR', 'Liberia', '+231', '77 012 3456', 7, 9],
  ['LY', 'Libya', '+218', '91 2345678', 9, 9],
  ['LI', 'Liechtenstein', '+423', '660 234 567', 7, 9],
  ['LT', 'Lithuania', '+370', '612 34567', 8, 8],
  ['LU', 'Luxembourg', '+352', '628 123 456', 6, 11],
  ['MO', 'Macao', '+853', '6612 3456', 8, 8],
  ['MG', 'Madagascar', '+261', '32 12 345 67', 9, 9],
  ['MW', 'Malawi', '+265', '991 23 45 67', 7, 9],
  ['MY', 'Malaysia', '+60', '12 345 6789', 9, 10],
  ['MV', 'Maldives', '+960', '771 2345', 7, 7],
  ['ML', 'Mali', '+223', '65 01 23 45', 8, 8],
  ['MT', 'Malta', '+356', '9696 1234', 8, 8],
  ['MH', 'Marshall Islands', '+692', '235 1234', 7, 7],
  ['MR', 'Mauritania', '+222', '22 12 34 56', 8, 8],
  ['MU', 'Mauritius', '+230', '5251 2345', 7, 8],
  ['MX', 'Mexico', '+52', '222 123 4567', 10, 10],
  ['FM', 'Micronesia', '+691', '350 1234', 7, 7],
  ['MD', 'Moldova', '+373', '621 12 345', 8, 8],
  ['MC', 'Monaco', '+377', '6 12 34 56 78', 8, 9],
  ['MN', 'Mongolia', '+976', '8812 3456', 8, 8],
  ['ME', 'Montenegro', '+382', '67 622 901', 8, 9],
  ['MA', 'Morocco', '+212', '650 123456', 9, 9],
  ['MZ', 'Mozambique', '+258', '82 123 4567', 9, 9],
  ['MM', 'Myanmar', '+95', '9 212 3456', 8, 10],
  ['NA', 'Namibia', '+264', '81 123 4567', 8, 10],
  ['NR', 'Nauru', '+674', '555 1234', 7, 7],
  ['NP', 'Nepal', '+977', '984 1234567', 10, 10],
  ['NL', 'Netherlands', '+31', '6 12345678', 9, 9],
  ['NZ', 'New Zealand', '+64', '21 123 4567', 8, 10],
  ['NI', 'Nicaragua', '+505', '8123 4567', 8, 8],
  ['NE', 'Niger', '+227', '93 12 34 56', 8, 8],
  ['NG', 'Nigeria', '+234', '802 123 4567', 10, 10],
  ['MK', 'North Macedonia', '+389', '72 345 678', 8, 8],
  ['NO', 'Norway', '+47', '406 12 345', 8, 8],
  ['OM', 'Oman', '+968', '9212 3456', 8, 8],
  ['PW', 'Palau', '+680', '620 1234', 7, 7],
  ['PS', 'Palestine', '+970', '599 123 456', 9, 9],
  ['PA', 'Panama', '+507', '6123 4567', 8, 8],
  ['PG', 'Papua New Guinea', '+675', '7012 3456', 8, 8],
  ['PY', 'Paraguay', '+595', '961 456789', 9, 9],
  ['PE', 'Peru', '+51', '912 345 678', 9, 9],
  ['PH', 'Philippines', '+63', '905 123 4567', 10, 10],
  ['PL', 'Poland', '+48', '512 345 678', 9, 9],
  ['PT', 'Portugal', '+351', '912 345 678', 9, 9],
  ['PR', 'Puerto Rico', '+1787', '234 5678', 7, 7],
  ['RO', 'Romania', '+40', '712 034 567', 9, 9],
  ['RU', 'Russia', '+7', '912 345 67 89', 10, 10],
  ['RW', 'Rwanda', '+250', '720 123 456', 9, 9],
  ['KN', 'Saint Kitts and Nevis', '+1869', '765 2917', 7, 7],
  ['LC', 'Saint Lucia', '+1758', '284 5678', 7, 7],
  ['VC', 'Saint Vincent and the Grenadines', '+1784', '430 1234', 7, 7],
  ['WS', 'Samoa', '+685', '72 23456', 5, 7],
  ['SM', 'San Marino', '+378', '66 66 12 12', 8, 10],
  ['ST', 'São Tomé and Príncipe', '+239', '981 2345', 7, 7],
  ['SN', 'Senegal', '+221', '70 123 45 67', 9, 9],
  ['RS', 'Serbia', '+381', '60 1234567', 8, 9],
  ['SC', 'Seychelles', '+248', '2 510 123', 7, 7],
  ['SL', 'Sierra Leone', '+232', '25 123456', 8, 8],
  ['SG', 'Singapore', '+65', '8123 4567', 8, 8],
  ['SK', 'Slovakia', '+421', '912 123 456', 9, 9],
  ['SI', 'Slovenia', '+386', '31 234 567', 8, 8],
  ['SB', 'Solomon Islands', '+677', '74 21234', 5, 7],
  ['SO', 'Somalia', '+252', '7 1123456', 7, 9],
  ['ZA', 'South Africa', '+27', '71 123 4567', 9, 9],
  ['SS', 'South Sudan', '+211', '977 123 456', 9, 9],
  ['ES', 'Spain', '+34', '612 345 678', 9, 9],
  ['LK', 'Sri Lanka', '+94', '71 234 5678', 9, 9],
  ['SD', 'Sudan', '+249', '91 123 1234', 9, 9],
  ['SR', 'Suriname', '+597', '741 2345', 6, 7],
  ['SE', 'Sweden', '+46', '70 123 45 67', 7, 10],
  ['CH', 'Switzerland', '+41', '78 123 45 67', 9, 9],
  ['SY', 'Syria', '+963', '944 567 890', 9, 9],
  ['TW', 'Taiwan', '+886', '912 345 678', 9, 9],
  ['TJ', 'Tajikistan', '+992', '917 12 3456', 9, 9],
  ['TZ', 'Tanzania', '+255', '621 234 567', 9, 9],
  ['TH', 'Thailand', '+66', '81 234 5678', 9, 9],
  ['TL', 'Timor-Leste', '+670', '7721 2345', 7, 8],
  ['TG', 'Togo', '+228', '90 11 23 45', 8, 8],
  ['TO', 'Tonga', '+676', '771 5123', 5, 7],
  ['TT', 'Trinidad and Tobago', '+1868', '291 1234', 7, 7],
  ['TN', 'Tunisia', '+216', '20 123 456', 8, 8],
  ['TR', 'Turkey', '+90', '532 123 4567', 10, 10],
  ['TM', 'Turkmenistan', '+993', '66 123456', 8, 8],
  ['TV', 'Tuvalu', '+688', '901234', 5, 6],
  ['UG', 'Uganda', '+256', '712 345678', 9, 9],
  ['UA', 'Ukraine', '+380', '50 123 4567', 9, 9],
  ['UY', 'Uruguay', '+598', '94 231 234', 8, 8],
  ['UZ', 'Uzbekistan', '+998', '91 234 56 78', 9, 9],
  ['VU', 'Vanuatu', '+678', '591 2345', 5, 7],
  ['VA', 'Vatican City', '+379', '06 6981 2345', 6, 10],
  ['VE', 'Venezuela', '+58', '412 1234567', 10, 10],
  ['VN', 'Vietnam', '+84', '91 234 56 78', 9, 10],
  ['YE', 'Yemen', '+967', '712 345 678', 9, 9],
  ['ZM', 'Zambia', '+260', '95 5123456', 9, 9],
  ['ZW', 'Zimbabwe', '+263', '71 234 5678', 9, 9],
];

export const POPULAR_COUNTRY_CODES = ['PK', 'QA', 'SA', 'AE', 'US', 'GB'] as const;

export const COUNTRIES: CountryDialCode[] = RAW_COUNTRIES.map(([code, name, dial, placeholder, minDigits, maxDigits]) => ({
  code,
  name,
  dial,
  flag: isoToFlag(code),
  placeholder,
  minDigits,
  maxDigits,
}));

export function findCountryByCode(code?: string | null): CountryDialCode {
  if (!code) return COUNTRIES[0];
  const upper = code.trim().toUpperCase();
  return COUNTRIES.find((c) => c.code === upper) ?? COUNTRIES[0];
}

export function searchCountries(query: string): CountryDialCode[] {
  const q = query.trim().toLowerCase();
  if (!q) return COUNTRIES;
  const cleanDial = q.replace(/^\+/, '');
  return COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase() === q ||
      c.dial.toLowerCase().includes(q) ||
      c.dial.replace(/\D/g, '').startsWith(cleanDial),
  );
}

export function formatPhoneToE164(country: CountryDialCode, rawLocal: string): { valid: boolean; e164: string; error?: string } {
  const dialDigits = country.dial.replace(/\D/g, '');
  let digits = rawLocal.replace(/\D/g, '');

  // Support users pasting "+92 300 1234567", "0092 300 1234567", or "923001234567" while matching country is selected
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
