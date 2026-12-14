import { useCallback } from 'react';
import { useWorkbenchStore, type Locale } from '../store/workbench';
import { messages, type MessageKey } from './messages';

export function translate(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const dict = messages[locale] ?? messages.en;
  let template: string = dict[key] ?? messages.en[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export function useI18n() {
  const locale = useWorkbenchStore((s) => s.locale);
  const setLocale = useWorkbenchStore((s) => s.setLocale);
  const toggleLocale = useWorkbenchStore((s) => s.toggleLocale);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    [locale],
  );

  const pick = useCallback(
    <T,>(zh: T, en: T): T => (locale === 'zh' ? zh : en),
    [locale],
  );

  return {
    locale,
    isZh: locale === 'zh',
    setLocale,
    toggleLocale,
    t,
    pick,
  };
}
