'use client';

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';

type Locale = 'en' | 'th' | 'zh' | 'ja' | 'ko' | 'es' | 'fr' | 'de' | 'pt' | 'ar' | 'ru' | 'hi' | 'it';

const SUPPORTED_LOCALES: { code: Locale; label: string; dir?: 'rtl' }[] = [
  { code: 'en', label: 'English' },
  { code: 'zh', label: '中文（简体）' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'pt', label: 'Português' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
  { code: 'ru', label: 'Русский' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'it', label: 'Italiano' },
  { code: 'th', label: 'ไทย' },
];

const STORAGE_KEY = 'job-scout-locale';

type LocaleContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  supportedLocales: typeof SUPPORTED_LOCALES;
};

const LocaleContext = createContext<LocaleContextValue>({
  locale: 'en',
  setLocale: () => {},
  supportedLocales: SUPPORTED_LOCALES,
});

export function useLocale() {
  return useContext(LocaleContext);
}

const messageCache: Partial<Record<Locale, Record<string, unknown>>> = {};

async function loadMessages(locale: Locale) {
  if (messageCache[locale]) return messageCache[locale]!;
  const mod = await import(`@/messages/${locale}.json`);
  messageCache[locale] = mod.default;
  return mod.default;
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');
  const [messages, setMessages] = useState<Record<string, unknown> | null>(null);

  // Read saved locale on mount
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY) as Locale | null;
    if (saved && SUPPORTED_LOCALES.some((l) => l.code === saved)) {
      setLocaleState(saved);
    }
  }, []);

  // Load messages when locale changes
  useEffect(() => {
    loadMessages(locale).then(setMessages);
  }, [locale]);

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    localStorage.setItem(STORAGE_KEY, newLocale);
    document.documentElement.lang = newLocale;
    // Set text direction for RTL languages
    const localeData = SUPPORTED_LOCALES.find((l) => l.code === newLocale);
    document.documentElement.dir = localeData?.dir ?? 'ltr';
  }, []);

  // Don't render until messages are loaded
  if (!messages) return null;

  return (
    <LocaleContext.Provider value={{ locale, setLocale, supportedLocales: SUPPORTED_LOCALES }}>
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    </LocaleContext.Provider>
  );
}
