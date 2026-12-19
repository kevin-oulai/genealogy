/**
 * Lightweight i18n. Keys are the English source strings (gettext style), so
 * the code stays readable and a missing translation falls back to English.
 * `{name}` placeholders are interpolated; plural forms use Intl.PluralRules
 * with keys suffixed "|one" / "|other".
 */
import { create } from 'zustand';
import { fr } from './fr';
import { es } from './es';
import { de } from './de';
import { en } from './en';
import { setDateLocale } from '../model/dates';
import { setPeopleStrings } from '../model/people';

export type Locale = 'en' | 'fr' | 'es' | 'de';
export const LOCALES: { id: Locale; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'fr', name: 'Français' },
  { id: 'es', name: 'Español' },
  { id: 'de', name: 'Deutsch' },
];
const DICTS: Record<Locale, Record<string, string>> = { en, fr, es, de };
const LS = 'roots:lang';

function detect(): Locale {
  try {
    const saved = localStorage.getItem(LS) as Locale | null;
    if (saved && saved in DICTS) return saved;
  } catch { /* ignore */ }
  const nav = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : ['en'];
  for (const l of nav) { const base = l.slice(0, 2).toLowerCase(); if (base in DICTS) return base as Locale; }
  return 'en';
}

export const useLocale = create<{ locale: Locale; setLocale: (l: Locale) => void }>((set) => ({
  locale: detect(),
  setLocale: (locale) => {
    try { localStorage.setItem(LS, locale); } catch { /* ignore */ }
    applyLocale(locale);
    set({ locale });
  },
}));

function applyLocale(l: Locale) {
  setDateLocale(l);
  setPeopleStrings({ unnamed: translate(l, 'Unnamed'), unknown: translate(l, 'Unknown'), unknownPartner: translate(l, 'Unknown partner'), unknownParents: translate(l, 'Unknown parents') });
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}
applyLocale(useLocale.getState().locale);

export type Vars = Record<string, string | number | undefined>;

export function translate(locale: Locale, key: string, vars?: Vars): string {
  const dict = DICTS[locale];
  let s: string | undefined;
  const plural = vars && typeof vars.count === 'number' ? vars.count : undefined;
  if (plural !== undefined) {
    const form = new Intl.PluralRules(locale).select(plural);
    s = dict[`${key}|${form}`] ?? dict[`${key}|other`];
  }
  s ??= dict[key];
  if (s === undefined && plural !== undefined && locale !== 'en') s = DICTS.en[`${key}|${new Intl.PluralRules('en').select(plural)}`];
  s ??= DICTS.en[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k]))) : s;
}

/** Translate outside React (uses the current locale). */
export const t = (key: string, vars?: Vars) => translate(useLocale.getState().locale, key, vars);

/** React hook: re-renders on locale change. */
export function useT() {
  const locale = useLocale((s) => s.locale);
  return Object.assign((key: string, vars?: Vars) => translate(locale, key, vars), { locale });
}
