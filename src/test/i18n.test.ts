import { describe, expect, it } from 'vitest';
import { fr } from '../i18n/fr';
import { es } from '../i18n/es';
import { de } from '../i18n/de';
import { translate } from '../i18n';
import { kinLabel } from '../i18n/kinship';
import type { Kin } from '../model/relationship';
import { formatDate, setDateLocale } from '../model/dates';

// Raw source of every app module (Vite inlines these at test time).
const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../i18n/**', '!../test/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('i18n', () => {
  it('every literal t() key in the UI has a translation in each language', () => {
    const keys = new Set<string>();
    for (const src of Object.values(sources)) {
      for (const m of src.matchAll(/\b(?:t|tr|tt)\(\s*'((?:\\.|[^'\\])*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
      for (const m of src.matchAll(/\b(?:t|tr|tt)\(\s*"((?:\\.|[^"\\])*)"/g)) keys.add(m[1]);
      // strings that reach t() indirectly: evidence keys, source descriptions, record definitions, label maps
      for (const m of src.matchAll(/\bE\(\s*'\w+',\s*[^,]+,\s*'((?:\\.|[^'\\])*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
      for (const m of src.matchAll(/\b(?:title|detail|description|coverage|kind|reason): '([A-Z](?:\\.|[^'\\])*)'/g)) if (!/\$\{/.test(m[1])) keys.add(m[1].replace(/\\'/g, "'"));
      for (const m of src.matchAll(/\bkey: '([A-Z][^'\\]{12,})'/g)) keys.add(m[1]);
      for (const m of src.matchAll(/const (?:FIELD|FACT_LABEL|STATUS_LABEL|KIND_LABEL|TYPE_LABEL|ROLE_LABEL|ACT_FIELD|ACT_STATUS)\b[^=]*=\s*\{([^}]*)\}/g)) for (const v of m[1].matchAll(/:\s*'([^']+)'/g)) keys.add(v[1]);
    }
    // enumerated values substituted into evidence sentences
    for (const k of ['No birth date found: the registration date is used (births were declared within three days).', 'No date of death found: the registration date is used.', 'Civil registration act', 'Record', 'Family situation', 'Birthplace', 'Place of death', 'Birth', 'Death', 'Reference', 'Unit', 'Collection', 'Note', 'Marriage', 'Occupation', '{place}, {km} km away', '{place}, another country', 'full name', 'initial', 'surname first', 'as Mrs.', 'father', 'mother', 'spouse', 'child', 'sibling', 'exact', 'equivalent', 'phonetic', 'similar', 'different']) keys.add(k);
    expect(keys.size).toBeGreaterThan(200);
    for (const [name, dict] of Object.entries({ fr, es, de })) {
      const missing = [...keys].filter((k) => !(k in dict));
      expect(missing, name).toEqual([]);
    }
  });

  it('keeps placeholders intact in translations', () => {
    for (const dict of [fr, es, de]) for (const [k, v] of Object.entries(dict)) {
      const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
      // a translation may drop {count} when the plural form spells it out, but never invents one
      for (const p of ph(v).split(',').filter(Boolean)) expect(ph(k.split('|')[0]).split(','), `${k} → ${v}`).toContain(p);
    }
  });

  it('interpolates and picks plural forms', () => {
    expect(translate('en', 'Imported {count} people', { count: 1 })).toBe('Imported 1 person');
    expect(translate('en', 'Imported {count} people', { count: 3 })).toBe('Imported 3 people');
    expect(translate('fr', 'Imported {count} people', { count: 1 })).toBe('1 personne importée');
    expect(translate('fr', 'Imported {count} people', { count: 0 })).toBe('0 personne importée'); // French: 0 is singular
    expect(translate('de', '{count} generations', { count: 1 })).toBe('1 Generation');
    expect(translate('es', 'Find records for {name}', { name: 'Ana' })).toBe('Buscar registros de Ana');
    expect(translate('de', 'no such key')).toBe('no such key');
  });

  it('formats dates per language', () => {
    setDateLocale('fr');
    expect(formatDate('ABT 1850')).toBe('vers 1850');
    expect(formatDate('3 MAR 1850')).toBe('3 mars 1850');
    setDateLocale('de');
    expect(formatDate('BEF 1900')).toBe('vor 1900');
    setDateLocale('en');
    expect(formatDate('ABT 1850')).toBe('c. 1850');
  });
});

describe('kinship terms', () => {
  const b = (a: number, bb: number, sex: 'M' | 'F' | 'U', half = false): Kin => ({ k: 'blood', a, b: bb, sex, half });
  it('French', () => {
    expect(kinLabel(b(2, 2, 'M'), 'fr')).toBe('cousin germain');
    expect(kinLabel(b(3, 3, 'F'), 'fr')).toBe('cousine issue de germain');
    expect(kinLabel(b(4, 0, 'M'), 'fr')).toBe('arrière-arrière-grand-père');
    expect(kinLabel(b(1, 1, 'F', true), 'fr')).toBe('demi-sœur');
    expect(kinLabel(b(3, 1, 'F'), 'fr')).toBe('grand-tante');
    expect(kinLabel({ k: 'childInLaw', sex: 'M' }, 'fr')).toBe('gendre');
  });
  it('Spanish', () => {
    expect(kinLabel(b(2, 2, 'F'), 'es')).toBe('prima hermana');
    expect(kinLabel(b(3, 3, 'M'), 'es')).toBe('primo segundo');
    expect(kinLabel(b(4, 0, 'M'), 'es')).toBe('tatarabuelo');
    expect(kinLabel(b(0, 3, 'F'), 'es')).toBe('bisnieta');
    expect(kinLabel({ k: 'parentInLaw', sex: 'F' }, 'es')).toBe('suegra');
    expect(kinLabel({ k: 'stepParent', sex: 'M' }, 'es')).toBe('padrastro');
  });
  it('German', () => {
    expect(kinLabel(b(2, 2, 'F'), 'de')).toBe('Cousine');
    expect(kinLabel(b(3, 3, 'M'), 'de')).toBe('Cousin 2. Grades');
    expect(kinLabel(b(4, 0, 'M'), 'de')).toBe('Ururgroßvater');
    expect(kinLabel(b(1, 1, 'M', true), 'de')).toBe('Halbbruder');
    expect(kinLabel(b(3, 2, 'U'), 'de')).toBe('Cousin/Cousine, 1 Generation versetzt');
    expect(kinLabel({ k: 'siblingInLaw', sex: 'F' }, 'de')).toBe('Schwägerin');
  });
});
