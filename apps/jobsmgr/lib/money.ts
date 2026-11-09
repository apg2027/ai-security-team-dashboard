export function formatMoney(
  amount: number,
  currency: string = 'GBP',
  locale: string = 'en-GB',
  maximumFractionDigits: number = 0
): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits,
  }).format(amount);
}

const REGION_CURRENCY: Record<string, string> = {
  US: 'USD',
  GB: 'GBP',
  AU: 'AUD',
  CA: 'CAD',
  NZ: 'NZD',
  IE: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
  BE: 'EUR',
  PT: 'EUR',
  SA: 'SAR',
  AE: 'AED',
  QA: 'QAR',
  KW: 'KWD',
  BH: 'BHD',
  OM: 'OMR',
  EG: 'EGP',
  JO: 'JOD',
  MA: 'MAD',
  TN: 'TND',
  ZA: 'ZAR',
  SG: 'SGD',
  HK: 'HKD',
  JP: 'JPY',
  KR: 'KRW',
  TH: 'THB',
  IN: 'INR',
  MY: 'MYR',
  PH: 'PHP',
  ID: 'IDR',
  BR: 'BRL',
  MX: 'MXN',
  AR: 'ARS',
  CL: 'CLP',
  CO: 'COP',
};

export function currencyFromLocale(localeOrTag?: string, fallback = 'GBP'): string {
  const tag = (localeOrTag || '').trim();
  if (!tag) return fallback;

  const normalized = tag.replace('_', '-');
  const regionMatch = normalized.match(/-([A-Z]{2}|\d{3})(?:-|$)/i);
  if (regionMatch) {
    const region = regionMatch[1].toUpperCase();
    return REGION_CURRENCY[region] ?? fallback;
  }

  const language = normalized.split('-')[0].toLowerCase();
  if (language === 'en') return fallback;
  if (language === 'ar') return fallback;
  if (language === 'th') return 'THB';
  if (language === 'ja') return 'JPY';
  if (language === 'ko') return 'KRW';
  if (language === 'zh') return 'CNY';
  if (language === 'hi') return 'INR';
  if (language === 'pt') return 'EUR';
  if (language === 'es') return 'EUR';
  if (language === 'fr') return 'EUR';
  if (language === 'de') return 'EUR';
  return fallback;
}

export function currencyFromCountry(countryCode?: string, fallback = 'GBP'): string {
  const country = (countryCode || '').trim().toUpperCase();
  if (!country) return fallback;
  return REGION_CURRENCY[country] ?? fallback;
}
