/**
 * Kinship terms per language. The relationship engine produces a
 * language-neutral `Kin` descriptor (generations up/down to the common
 * ancestor, sex, half/step/in-law); each language maps that onto its own
 * system — French "cousin issu de germain", Spanish "primo segundo",
 * German "Cousin 2. Grades", each with its own great-/grand- morphology.
 */
import { kinEn, type Kin } from '../model/relationship';
import type { Sex } from '../model/types';
import type { Locale } from './index';

const g = (sex: Sex, m: string, f: string, n: string) => (sex === 'M' ? m : sex === 'F' ? f : n);

// ---------------------------------------------------------------- French
function frBlood(a: number, b: number, sex: Sex, half: boolean): string {
  const d = half ? 'demi-' : '';
  const arr = (n: number) => (n <= 0 ? '' : n <= 3 ? 'arrière-'.repeat(n) : `${n}× arrière-`);
  if (a === 0 && b === 0) return 'soi-même';
  if (a === 0) return b === 1 ? g(sex, 'fils', 'fille', 'enfant') : arr(b - 2) + g(sex, 'petit-fils', 'petite-fille', 'petit-enfant');
  if (b === 0) return a === 1 ? g(sex, 'père', 'mère', 'parent') : arr(a - 2) + g(sex, 'grand-père', 'grand-mère', 'grand-parent');
  if (a === 1 && b === 1) return d + g(sex, 'frère', 'sœur', 'frère ou sœur');
  if (a === 1) return d + (b === 2 ? g(sex, 'neveu', 'nièce', 'neveu ou nièce') : arr(b - 3) + g(sex, 'petit-neveu', 'petite-nièce', 'petit-neveu ou petite-nièce'));
  if (b === 1) return d + (a === 2 ? g(sex, 'oncle', 'tante', 'oncle ou tante') : arr(a - 3) + g(sex, 'grand-oncle', 'grand-tante', 'grand-oncle ou grand-tante'));
  const deg = Math.min(a, b) - 1, rem = Math.abs(a - b);
  const c = g(sex, 'cousin', 'cousine', 'cousin(e)');
  const q = deg === 1 ? g(sex, ' germain', ' germaine', ' germain(e)')
    : deg === 2 ? g(sex, ' issu de germain', ' issue de germain', ' issu(e) de germain')
    : deg === 3 ? g(sex, " issu d'issu de germain", " issue d'issue de germain", " issu(e) d'issu de germain")
    : ` au ${deg}e degré`;
  return d + c + q + (rem ? `, ${rem === 1 ? 'une génération' : `${rem} générations`} d'écart` : '');
}
function kinFr(k: Kin): string {
  const sp = (s: Sex) => g(s, 'mari', 'épouse', 'conjoint(e)');
  switch (k.k) {
    case 'self': return 'soi-même';
    case 'blood': return frBlood(k.a, k.b, k.sex, k.half);
    case 'spouse': return sp(k.sex);
    case 'childInLaw': return g(k.sex, 'gendre', 'belle-fille', 'gendre ou belle-fille');
    case 'siblingInLaw': return g(k.sex, 'beau-frère', 'belle-sœur', 'beau-frère ou belle-sœur');
    case 'parentInLaw': return g(k.sex, 'beau-père', 'belle-mère', 'beau-parent');
    case 'stepParent': return g(k.sex, 'beau-père (conjoint du parent)', 'belle-mère (conjointe du parent)', 'beau-parent');
    case 'stepChild': return g(k.sex, 'beau-fils (enfant du conjoint)', 'belle-fille (enfant du conjoint)', 'enfant du conjoint');
    case 'auntByMarriage': return frBlood(k.a, 1, k.sex, false) + ' par alliance';
    case 'spouseOf': return `${sp(k.sex)} ${k.of.k === 'blood' && k.of.sex === 'F' ? "d'une" : "d'un"} ${kinFr(k.of)}`;
    case 'partnersRel': return `${kinFr(k.of)} du conjoint`;
    case 'path': return k.steps.map((s) => ({ parent: g(s.sex, 'père', 'mère', 'parent'), child: g(s.sex, 'fils', 'fille', 'enfant'), partner: sp(s.sex), sibling: g(s.sex, 'frère', 'sœur', 'frère/sœur') })[s.rel]).join(' → ');
    case 'none': return 'aucun lien (pas de connexion dans cet arbre)';
  }
}

// ---------------------------------------------------------------- Spanish
const esOrd = ['', 'hermano', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto', 'séptimo', 'octavo', 'noveno', 'décimo'];
function esBlood(a: number, b: number, sex: Sex, half: boolean): string {
  const down = (n: number) => [g(sex, 'nieto', 'nieta', 'nieto/a'), g(sex, 'bisnieto', 'bisnieta', 'bisnieto/a'), g(sex, 'tataranieto', 'tataranieta', 'tataranieto/a'), g(sex, 'chozno', 'chozna', 'chozno/a')][n] ?? `${g(sex, 'descendiente', 'descendiente', 'descendiente')} (${n + 2}.ª generación)`;
  const up = (n: number) => [g(sex, 'abuelo', 'abuela', 'abuelo/a'), g(sex, 'bisabuelo', 'bisabuela', 'bisabuelo/a'), g(sex, 'tatarabuelo', 'tatarabuela', 'tatarabuelo/a'), g(sex, 'trastatarabuelo', 'trastatarabuela', 'trastatarabuelo/a')][n] ?? `${g(sex, 'ancestro', 'ancestra', 'ancestro/a')} (${n + 2}.ª generación)`;
  const hs = half ? ' (por un solo progenitor)' : '';
  if (a === 0 && b === 0) return 'uno mismo';
  if (a === 0) return b === 1 ? g(sex, 'hijo', 'hija', 'hijo/a') : down(b - 2);
  if (b === 0) return a === 1 ? g(sex, 'padre', 'madre', 'progenitor') : up(a - 2);
  if (a === 1 && b === 1) return half ? g(sex, 'medio hermano', 'media hermana', 'medio hermano/a') : g(sex, 'hermano', 'hermana', 'hermano/a');
  if (a === 1) {
    const s = g(sex, 'sobrino', 'sobrina', 'sobrino/a');
    return (b === 2 ? s : `${s} ${down(b - 3)}`) + hs;
  }
  if (b === 1) {
    const s = g(sex, 'tío', 'tía', 'tío/a');
    return (a === 2 ? s : `${s} ${up(a - 3)}`) + hs;
  }
  const deg = Math.min(a, b) - 1, rem = Math.abs(a - b);
  const o = esOrd[deg];
  const name = o ? `${g(sex, 'primo', 'prima', 'primo/a')} ${sex === 'F' ? o.replace(/o$/, 'a') : o}` : `${g(sex, 'primo', 'prima', 'primo/a')} de ${deg}.º grado`;
  return name + hs + (rem ? `, ${rem === 1 ? 'una generación' : `${rem} generaciones`} de diferencia` : '');
}
function kinEs(k: Kin): string {
  const sp = (s: Sex) => g(s, 'esposo', 'esposa', 'cónyuge');
  switch (k.k) {
    case 'self': return 'uno mismo';
    case 'blood': return esBlood(k.a, k.b, k.sex, k.half);
    case 'spouse': return sp(k.sex);
    case 'childInLaw': return g(k.sex, 'yerno', 'nuera', 'yerno/nuera');
    case 'siblingInLaw': return g(k.sex, 'cuñado', 'cuñada', 'cuñado/a');
    case 'parentInLaw': return g(k.sex, 'suegro', 'suegra', 'suegro/a');
    case 'stepParent': return g(k.sex, 'padrastro', 'madrastra', 'padrastro/madrastra');
    case 'stepChild': return g(k.sex, 'hijastro', 'hijastra', 'hijastro/a');
    case 'auntByMarriage': return esBlood(k.a, 1, k.sex, false) + g(k.sex, ' político', ' política', ' político/a');
    case 'spouseOf': return `${sp(k.sex)} de ${k.of.k === 'blood' && k.of.sex === 'F' ? 'una' : 'un'} ${kinEs(k.of)}`;
    case 'partnersRel': return `${kinEs(k.of)} del cónyuge`;
    case 'path': return k.steps.map((s) => ({ parent: g(s.sex, 'padre', 'madre', 'progenitor'), child: g(s.sex, 'hijo', 'hija', 'hijo/a'), partner: sp(s.sex), sibling: g(s.sex, 'hermano', 'hermana', 'hermano/a') })[s.rel]).join(' → ');
    case 'none': return 'sin parentesco (no hay conexión en este árbol)';
  }
}

// ---------------------------------------------------------------- German
const ur = (n: number, word: string) => (n <= 0 ? word : (n <= 3 ? 'Ur' + 'ur'.repeat(n - 1) : `${n}×Ur`) + word.charAt(0).toLowerCase() + word.slice(1));
function deBlood(a: number, b: number, sex: Sex, half: boolean): string {
  const h = (w: string) => (half ? 'Halb' + w.charAt(0).toLowerCase() + w.slice(1) : w);
  if (a === 0 && b === 0) return 'man selbst';
  if (a === 0) return b === 1 ? g(sex, 'Sohn', 'Tochter', 'Kind') : ur(b - 2, g(sex, 'Enkel', 'Enkelin', 'Enkelkind'));
  if (b === 0) return a === 1 ? g(sex, 'Vater', 'Mutter', 'Elternteil') : ur(a - 2, g(sex, 'Großvater', 'Großmutter', 'Großelternteil'));
  if (a === 1 && b === 1) return h(g(sex, 'Bruder', 'Schwester', 'Geschwister'));
  if (a === 1) return h(b === 2 ? g(sex, 'Neffe', 'Nichte', 'Neffe/Nichte') : ur(b - 3, g(sex, 'Großneffe', 'Großnichte', 'Großneffe/-nichte')));
  if (b === 1) return h(a === 2 ? g(sex, 'Onkel', 'Tante', 'Onkel/Tante') : ur(a - 3, g(sex, 'Großonkel', 'Großtante', 'Großonkel/-tante')));
  const deg = Math.min(a, b) - 1, rem = Math.abs(a - b);
  const c = h(g(sex, 'Cousin', 'Cousine', 'Cousin/Cousine'));
  return (deg === 1 ? c : `${c} ${deg}. Grades`) + (rem ? `, ${rem} ${rem === 1 ? 'Generation' : 'Generationen'} versetzt` : '');
}
function kinDe(k: Kin): string {
  const sp = (s: Sex) => g(s, 'Ehemann', 'Ehefrau', 'Partner/in');
  switch (k.k) {
    case 'self': return 'man selbst';
    case 'blood': return deBlood(k.a, k.b, k.sex, k.half);
    case 'spouse': return sp(k.sex);
    case 'childInLaw': return g(k.sex, 'Schwiegersohn', 'Schwiegertochter', 'Schwiegerkind');
    case 'siblingInLaw': return g(k.sex, 'Schwager', 'Schwägerin', 'Schwager/Schwägerin');
    case 'parentInLaw': return g(k.sex, 'Schwiegervater', 'Schwiegermutter', 'Schwiegerelternteil');
    case 'stepParent': return g(k.sex, 'Stiefvater', 'Stiefmutter', 'Stiefelternteil');
    case 'stepChild': return g(k.sex, 'Stiefsohn', 'Stieftochter', 'Stiefkind');
    case 'auntByMarriage': return deBlood(k.a, 1, k.sex, false) + ' (angeheiratet)';
    case 'spouseOf': return `${sp(k.sex)} von ${kinDe(k.of)}`;
    case 'partnersRel': return `${kinDe(k.of)} des Partners`;
    case 'path': return k.steps.map((s) => ({ parent: g(s.sex, 'Vater', 'Mutter', 'Elternteil'), child: g(s.sex, 'Sohn', 'Tochter', 'Kind'), partner: sp(s.sex), sibling: g(s.sex, 'Bruder', 'Schwester', 'Geschwister') })[s.rel]).join(' → ');
    case 'none': return 'nicht verwandt (keine Verbindung in diesem Baum)';
  }
}

export function kinLabel(k: Kin, locale: Locale): string {
  switch (locale) {
    case 'fr': return kinFr(k);
    case 'es': return kinEs(k);
    case 'de': return kinDe(k);
    default: return kinEn(k);
  }
}
