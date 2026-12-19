import { useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { addChild, addParent, addPartner, addSibling, isDescendant, type PersonRef } from '../model/ops';
import { familyLabel, fullName, indexOf, lifespan } from '../model/people';
import { possibleDuplicates, searchPersons } from '../model/search';
import type { Family, Sex, TreeData } from '../model/types';
import { useStore } from '../store/store';
import { Dialog, DraftDate, MiniAvatar } from './common';
import { t as tr, useT } from '../i18n';

export type AddKind = 'parents' | 'partner' | 'child' | 'sibling';

interface Slot {
  key: string;
  legend?: string;
  existing: string | null;
  given: string;
  surname: string;
  sex: Sex;
  birth: string;
  birthPlace: string;
  death: string;
}

const blank = (key: string, sex: Sex = 'U', surname = '', legend?: string): Slot => ({ key, legend, existing: null, given: '', surname, sex, birth: '', birthPlace: '', death: '' });
const filled = (s: Slot) => !!(s.existing || s.given.trim() || s.surname.trim() || s.birth.trim() || s.death.trim());
const opposite = (s: Sex): Sex => (s === 'M' ? 'F' : s === 'F' ? 'M' : 'U');

function initialSlots(tree: TreeData, kind: AddKind, anchorId: string, famId?: string | null): Slot[] {
  const a = tree.persons[anchorId];
  const idx = indexOf(tree);
  if (kind === 'parents') {
    const pf = (idx.parentFams.get(anchorId) ?? []).find((f) => f.partners.length < 2);
    const existing = pf?.partners.map((p) => tree.persons[p]) ?? [];
    if (existing.length === 1) {
      const sex = opposite(existing[0].sex);
      return [blank('p', sex, sex === 'M' ? a.surname : '', tr(sex === 'M' ? 'Father' : sex === 'F' ? 'Mother' : 'Parent'))];
    }
    return [blank('f', 'M', a.surname, tr('Father')), blank('m', 'F', '', tr('Mother'))];
  }
  if (kind === 'partner') return [blank('x', opposite(a.sex))];
  if (kind === 'child') {
    const fam = famId ? tree.families[famId] : undefined;
    const father = fam?.partners.map((p) => tree.persons[p]).find((p) => p?.sex === 'M');
    return [blank('x', 'U', father?.surname ?? (a.sex === 'M' || !fam ? a.surname : ''))];
  }
  return [blank('x', 'U', a.surname)];
}

export function AddPersonDialog({ kind, anchorId, onClose }: { kind: AddKind; anchorId: string; onClose: () => void }) {
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const anchor = tree.persons[anchorId];
  const idx = indexOf(tree);
  const ownFams = (idx.ownFams.get(anchorId) ?? []) as Family[];
  const defaultFam = ownFams.length ? ownFams[ownFams.length - 1].id : null;
  const [famId, setFamId] = useState<string | null>(defaultFam);
  const [unionType, setUnionType] = useState<'married' | 'partner'>('married');
  const [slots, setSlots] = useState<Slot[]>(() => initialSlots(tree, kind, anchorId, defaultFam));
  const [added, setAdded] = useState(0);
  const t = useT();

  if (!anchor) return null;
  const name = fullName(anchor);
  const title = t({ parents: 'Add parents of {name}', partner: 'Add partner of {name}', child: 'Add child of {name}', sibling: 'Add sibling of {name}' }[kind], { name });
  const canSave = slots.some(filled);

  const update = (i: number, patch: Partial<Slot>) => setSlots((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const save = (again: boolean) => {
    if (!canSave) return;
    const refs: (PersonRef | null)[] = slots.map((s) =>
      !filled(s) ? null : s.existing ? { existing: s.existing } : {
        create: { given: s.given, surname: s.surname, sex: s.sex, birthDate: s.birth, birthPlace: s.birthPlace, deathDate: s.death },
      });
    const names = slots.filter(filled).map((s) => (s.existing ? fullName(tree.persons[s.existing]) : [s.given, s.surname].filter(Boolean).join(' ') || t('Unnamed'))).join(' & ');
    const label = kind === 'parents' ? t('Added {names} as parent', { names, count: refs.filter(Boolean).length }) : t({ partner: 'Added partner {names}', child: 'Added child {names}', sibling: 'Added sibling {names}' }[kind], { names });
    const ok = apply(label, (d) => {
      for (const ref of refs) {
        if (!ref) continue;
        if (kind === 'parents') addParent(d, anchorId, ref);
        else if (kind === 'partner') addPartner(d, anchorId, ref, unionType);
        else if (kind === 'child') addChild(d, anchorId, famId, ref);
        else addSibling(d, anchorId, ref);
      }
    });
    if (!ok) return;
    if (again) {
      setAdded((n) => n + 1);
      setSlots(initialSlots(useStore.getState().tree, kind, anchorId, famId));
      setTimeout(() => document.querySelector<HTMLInputElement>('dialog[open] input')?.focus(), 0);
    } else onClose();
  };

  const multiFamily = kind === 'child' && ownFams.length > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          {added > 0 && <span className="muted" style={{ alignSelf: 'center' }}>{t('{count} added', { count: added })}</span>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>{t('Cancel')}</button>
          {(kind === 'child' || kind === 'sibling') && <button className="btn" disabled={!canSave} onClick={() => save(true)}>{t('Save & add another')}</button>}
          <button className="btn primary" disabled={!canSave} onClick={() => save(false)}>{t('Save')}</button>
        </>
      }
    >
      <form className="dlg-body person-form" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        {multiFamily && (
          <label className="field">
            <span>{t('Other parent')}</span>
            <select className="select input" value={famId ?? ''} onChange={(e) => {
              const v = e.target.value || null;
              setFamId(v);
              setSlots((ss) => ss.map((s) => (s.given || s.existing ? s : { ...s, surname: initialSlots(tree, 'child', anchorId, v)[0].surname })));
            }}>
              {ownFams.map((f) => <option key={f.id} value={f.id}>{familyLabel(tree, f, anchorId)}</option>)}
              <option value="">{t('Someone else / unknown')}</option>
            </select>
          </label>
        )}
        {kind === 'partner' && (
          <div className="field">
            <span className="label">{t('Relationship')}</span>
            <div className="seg" role="group" aria-label={t('Relationship type')}>
              <button type="button" aria-pressed={unionType === 'married'} onClick={() => setUnionType('married')}>{t('Married')}</button>
              <button type="button" aria-pressed={unionType === 'partner'} onClick={() => setUnionType('partner')}>{t('Partners')}</button>
            </div>
          </div>
        )}
        {slots.map((s, i) => (
          <SlotFields
            key={s.key + added}
            slot={s}
            tree={tree}
            kind={kind}
            anchorId={anchorId}
            exclude={[anchorId, ...slots.filter((o) => o !== s && o.existing).map((o) => o.existing!)]}
            autoFocus={i === 0}
            wrap={slots.length > 1}
            onChange={(patch) => update(i, patch)}
          />
        ))}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function SlotFields({ slot, tree, kind, anchorId, exclude, autoFocus, wrap, onChange }: {
  slot: Slot; tree: TreeData; kind: AddKind; anchorId: string; exclude: string[]; autoFocus: boolean; wrap: boolean; onChange: (p: Partial<Slot>) => void;
}) {
  const query = `${slot.given} ${slot.surname}`.trim();
  const t = useT();
  const suggestions = useMemo(() => {
    if (slot.existing || slot.given.trim().length < 2) return [];
    // Don't offer people that would create impossible relationships.
    return searchPersons(tree, query, 6).filter((p) => {
      if (exclude.includes(p.id)) return false;
      if (kind === 'parents' && isDescendant(tree, anchorId, p.id)) return false;
      if (kind === 'child' && isDescendant(tree, p.id, anchorId)) return false;
      return true;
    });
  }, [tree, query, slot.existing, exclude, kind, anchorId]);
  const dups = useMemo(() => (slot.existing ? [] : possibleDuplicates(tree, slot.given, slot.surname, slot.birth)), [tree, slot]);
  const dupIds = new Set(dups.map((d) => d.id));

  const body = slot.existing ? (
    <div className="linking">
      <Link2 size={16} aria-hidden="true" />
      <MiniAvatar p={tree.persons[slot.existing]} />
      <b>{fullName(tree.persons[slot.existing])} <small className="muted">{lifespan(tree.persons[slot.existing])}</small></b>
      <button type="button" className="btn sm ghost" onClick={() => onChange({ existing: null })}>{t('Unlink')}</button>
    </div>
  ) : (
    <>
      <div className="grid2">
        <label className="field"><span>{t('First & middle names')}</span>
          <input className="input" value={slot.given} autoFocus={autoFocus} autoComplete="off" autoCapitalize="words" onChange={(e) => onChange({ given: e.target.value })} />
        </label>
        <label className="field"><span>{t('Surname at birth')}</span>
          <input className="input" value={slot.surname} autoComplete="off" autoCapitalize="words" onChange={(e) => onChange({ surname: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span className="label">{t('Sex')}</span>
        <div className="seg" role="group" aria-label={t('Sex')}>
          {([['M', 'Male'], ['F', 'Female'], ['X', 'Other'], ['U', 'Unknown']] as [Sex, string][]).map(([v, l]) => (
            <button type="button" key={v} aria-pressed={slot.sex === v} onClick={() => onChange({ sex: v })}>{t(l)}</button>
          ))}
        </div>
      </div>
      <div className="grid2">
        <DraftDate label={t('Born')} value={slot.birth} onChange={(v) => onChange({ birth: v })} />
        <label className="field"><span>{t('Birthplace')}</span>
          <input className="input" value={slot.birthPlace} autoComplete="off" placeholder={t('City, Country')} onChange={(e) => onChange({ birthPlace: e.target.value })} />
          <span className="hint"> </span>
        </label>
      </div>
      <div className="grid2">
        <DraftDate label={t('Died (leave empty if living)')} value={slot.death} onChange={(v) => onChange({ death: v })} />
      </div>
      {suggestions.length > 0 && (
        <div className={`suggest ${suggestions.some((p) => dupIds.has(p.id)) ? '' : 'neutral'}`} role="region" aria-label={t('Matching people already in this tree')}>
          <p>{suggestions.some((p) => dupIds.has(p.id)) ? t('This person may already be in your tree — link instead of duplicating?') : t('Already in your tree?')}</p>
          {suggestions.map((p) => (
            <button type="button" key={p.id} onClick={() => onChange({ existing: p.id })}>
              <Link2 size={14} aria-hidden="true" /> {t('Link {name}', { name: fullName(p) })} <span>{lifespan(p) || t('no dates')}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
  return wrap ? <fieldset><legend>{slot.legend}</legend>{body}</fieldset> : <>{body}</>;
}
