import { useMemo, useRef, useState } from 'react';
import { Camera, Crosshair, GitMerge, Home, Trash2, X, Unlink, Plus, Network, Telescope, ExternalLink, BookOpen } from 'lucide-react';
import { deletePerson, mergePersons, unlinkChild, unlinkPartner, updateFamily, updatePerson } from '../model/ops';
import { age, familyLabel, fullName, indexOf, initials, isLiving, lifespan, siblingsOf, sortedChildren } from '../model/people';
import { relationship } from '../model/relationship';
import type { ChildRelation, Family, Person, Sex, UnionType } from '../model/types';
import { useStore } from '../store/store';
import type { AddKind } from './AddPersonDialog';
import { DateField, Dialog, MiniAvatar, PersonPicker } from './common';
import { useT } from '../i18n';
import { SourcePages } from './Documents';
import { kinLabel } from '../i18n/kinship';
import type { Estimate } from '../research/estimate';

export function PersonPanel({ id, onAdd, onRelate, onResearch, issues, estimate }: {
  id: string; onAdd: (k: AddKind, id: string) => void; onRelate: (a: string, b?: string) => void; onResearch: (id: string) => void;
  issues: string[]; estimate?: { birth?: Estimate; death?: Estimate };
}) {
  const t = useT();
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const select = useStore((s) => s.select);
  const setPanel = useStore((s) => s.setPanel);
  const setView = useStore((s) => s.setView);
  const viewMode = useStore((s) => s.viewMode);
  const [expanded, setExpanded] = useState(false);
  const [merging, setMerging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const p = tree.persons[id];
  const idx = indexOf(tree);

  const rel = useMemo(() => {
    if (!p || !tree.homeId || tree.homeId === id) return null;
    const r = relationship(tree, tree.homeId, id);
    return r.kind === 'none' ? null : r;
  }, [tree, id, p]);

  if (!p) return null;
  const edited = t('Edited {name}', { name: fullName(p) });
  const set = (patch: Partial<Person>, field: string) => apply(edited, (d) => updatePerson(d, id, patch), { coalesce: `${id}:${field}`, silent: true });
  const setEvent = (which: 'birth' | 'death', key: 'date' | 'place', v: string | undefined) => {
    const ev = { ...(p[which] ?? {}), [key]: v || undefined };
    const empty = !ev.date && !ev.place;
    apply(edited, (d) => updatePerson(d, id, { [which]: empty ? undefined : ev }), { coalesce: `${id}:${which}.${key}`, silent: true });
  };
  const homeName = tree.homeId ? fullName(tree.persons[tree.homeId]) : '';
  const parentFams = idx.parentFams.get(id) ?? [];
  const ownFams = idx.ownFams.get(id) ?? [];
  const siblings = siblingsOf(tree, id);
  const a = age(p);
  const living = isLiving(p);

  const onPhoto = async (file: File) => {
    const url = await resizeImage(file, 320);
    apply(t('Updated photo of {name}', { name: fullName(p) }), (d) => updatePerson(d, id, { photo: url }));
  };

  const go = (pid: string) => select(pid, { center: true });

  return (
    <aside className={`panel ${expanded ? 'expanded' : ''}`} aria-label={t('Details for {name}', { name: fullName(p) })}>
      <button className="grab" onClick={() => setExpanded(!expanded)} aria-label={expanded ? t('Collapse panel') : t('Expand panel')} />
      <div className={`panel-head sex-${p.sex}`}>
        <button className="avatar-lg" onClick={() => fileRef.current?.click()} aria-label={p.photo ? t('Change photo') : t('Add photo')} title={p.photo ? t('Change photo') : t('Add photo')}>
          {p.photo ? <img src={p.photo} alt="" /> : initials(p)}
          <span className="cam"><Camera size={20} /></span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPhoto(f); e.target.value = ''; }} />
        <div className="panel-title">
          {rel && <div className="rel">{capital(t('{rel} of {name}', { rel: kinLabel(rel.kin, t.locale), name: homeName }))}</div>}
          {tree.homeId === id && <div className="rel">{t('Home person')}</div>}
          <h2>{fullName(p)}</h2>
          <div className="meta">{lifespan(p) || (living ? t('Living') : '')}{a !== null ? ` · ${living ? t('{count} years old', { count: a }) : t('aged {count}', { count: a })}` : ''}</div>
        </div>
        <button className="icon-btn" onClick={() => setPanel(false)} aria-label={t('Close details')}><X size={18} /></button>
      </div>
      <div className="panel-body">
        <div className="panel-actions">
          <button className="btn sm" onClick={() => onAdd('parents', id)}><Plus size={14} /> {t('Parent')}</button>
          <button className="btn sm" onClick={() => onAdd('partner', id)}><Plus size={14} /> {t('Partner')}</button>
          <button className="btn sm" onClick={() => onAdd('child', id)}><Plus size={14} /> {t('Child')}</button>
          <button className="btn sm" onClick={() => onAdd('sibling', id)}><Plus size={14} /> {t('Sibling')}</button>
          <button className="btn sm accent" onClick={() => onResearch(id)}><Telescope size={14} /> {t('Find records')}</button>
        </div>

        {issues.length > 0 && (
          <div className="section">
            {issues.map((m) => <div key={m} className="issue"><span aria-hidden="true">⚠</span><small>{m}</small></div>)}
          </div>
        )}

        <div className="section">
          <h3>{t('Identity')}</h3>
          <div className="grid2">
            <label className="field"><span>{t('First & middle names')}</span>
              <input className="input" value={p.given} onChange={(e) => set({ given: e.target.value }, 'given')} autoCapitalize="words" /></label>
            <label className="field"><span>{t('Surname at birth')}</span>
              <input className="input" value={p.surname} onChange={(e) => set({ surname: e.target.value }, 'surname')} autoCapitalize="words" /></label>
          </div>
          <div className="seg" role="group" aria-label={t('Sex')}>
            {([['M', 'Male'], ['F', 'Female'], ['X', 'Other'], ['U', 'Unknown']] as [Sex, string][]).map(([v, l]) => (
              <button key={v} aria-pressed={p.sex === v} onClick={() => apply(edited, (d) => updatePerson(d, id, { sex: v }), { silent: true })}>{t(l)}</button>
            ))}
          </div>
        </div>

        <div className="section">
          <h3>{t('Life')}</h3>
          <div className="grid2">
            <DateField label={t('Born')} value={p.birth?.date} onCommit={(v) => setEvent('birth', 'date', v)} />
            <label className="field"><span>{t('Birthplace')}</span>
              <input className="input" value={p.birth?.place ?? ''} placeholder={t('City, Country')} onChange={(e) => setEvent('birth', 'place', e.target.value)} /><span className="hint"> </span></label>
          </div>
          {!p.birth?.date && estimate?.birth?.est !== undefined && <EstimateNote e={estimate.birth} what={t('Birth')} />}
          <label className="row" style={{ alignItems: 'center', gap: 8, flex: 'none' }}>
            <input type="checkbox" style={{ flex: 'none', width: 18, height: 18, accentColor: 'var(--accent)' }} checked={!living}
              onChange={(e) => apply(edited, (d) => updatePerson(d, id, e.target.checked ? { deceased: true } : { deceased: undefined, death: undefined }), { silent: true })} />
            <span>{t('Deceased')}</span>
          </label>
          {!living && (
            <div className="grid2">
              <DateField label={t('Died')} value={p.death?.date} onCommit={(v) => setEvent('death', 'date', v)} />
              <label className="field"><span>{t('Place of death')}</span>
                <input className="input" value={p.death?.place ?? ''} onChange={(e) => setEvent('death', 'place', e.target.value)} /><span className="hint"> </span></label>
            </div>
          )}
          <label className="field"><span>{t('Occupation')}</span>
            <input className="input" value={p.occupation ?? ''} onChange={(e) => set({ occupation: e.target.value || undefined }, 'occupation')} /></label>
          <label className="field"><span>{t('Notes & stories')}</span>
            <textarea className="input" value={p.notes ?? ''} onChange={(e) => set({ notes: e.target.value || undefined }, 'notes')} placeholder={t('Memories, sources, anecdotes…')} /></label>
        </div>

        {p.sources && p.sources.length > 0 && (
          <div className="section">
            <h3><BookOpen size={13} style={{ verticalAlign: '-2px' }} /> {t('Sources')}</h3>
            <ul className="sources">
              {p.sources.map((s, i) => (
                <li key={i}>
                  {s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener">{s.title} <ExternalLink size={12} /></a> : <span>{s.title}</span>}
                  {s.provider && <small>{s.provider}</small>}
                  <SourcePages source={s} />
                  <button className="icon-btn sm" aria-label={t('Remove source')} title={t('Remove source')} onClick={() => apply(edited, (d) => { d.persons[id].sources?.splice(i, 1); if (!d.persons[id].sources?.length) delete d.persons[id].sources; })}><X size={13} /></button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="section">
          <h3>{t('Parents')}</h3>
          {parentFams.length === 0 && <span className="muted">{t('No parents yet.')} <button className="linkish" onClick={() => onResearch(id)}>{t('Search records for them')}</button></span>}
          {parentFams.map((f) => (
            <div key={f.id} className="rel-list">
              {f.partners.map((pid) => <RelItem key={pid} p={tree.persons[pid]} onGo={go} />)}
              {f.partners.length === 0 && <span className="muted">{t('Unknown parents (siblings group)')}</span>}
              <div className="row" style={{ alignItems: 'center' }}>
                <select className="select input" style={{ height: 32, fontSize: 13 }} aria-label={t('Relationship to these parents')} value={f.childRel?.[id] ?? 'birth'}
                  onChange={(e) => apply(t('Changed child relationship'), (d) => {
                    const fam = d.families[f.id];
                    const v = e.target.value as ChildRelation;
                    if (v === 'birth') { if (fam.childRel) delete fam.childRel[id]; } else fam.childRel = { ...(fam.childRel ?? {}), [id]: v };
                  })}>
                  <option value="birth">{t('Biological child')}</option><option value="adopted">{t('Adopted')}</option><option value="foster">{t('Foster')}</option><option value="step">{t('Step-child')}</option>
                </select>
                <button className="btn sm ghost" style={{ flex: 'none' }} onClick={() => apply(t('Unlinked {name} from parents', { name: fullName(p) }), (d) => unlinkChild(d, f.id, id))}><Unlink size={14} /> {t('Unlink')}</button>
              </div>
            </div>
          ))}
        </div>

        <div className="section">
          <h3>{t('Partners & children')}</h3>
          {ownFams.length === 0 && <span className="muted">{t('No partners or children yet.')}</span>}
          {ownFams.map((f) => <FamilyCard key={f.id} f={f} personId={id} onGo={go} onAdd={onAdd} />)}
        </div>

        {siblings.length > 0 && (
          <div className="section">
            <h3>{t('Siblings')}</h3>
            <div className="rel-list">{siblings.map((sid) => <RelItem key={sid} p={tree.persons[sid]} onGo={go} extra={siblingKind(tree, id, sid) ? t('half-sibling') : undefined} />)}</div>
          </div>
        )}

        <div className="section">
          <h3>{t('Tools')}</h3>
          <div className="chip-row">
            {tree.homeId !== id && <button className="btn sm" onClick={() => apply(t('Set {name} as home person', { name: fullName(p) }), (d) => { d.homeId = id; })}><Home size={14} /> {t('Make home person')}</button>}
            <button className="btn sm" onClick={() => setView(viewMode === 'focus' ? 'all' : 'focus')}><Crosshair size={14} /> {viewMode === 'focus' ? t('Show everyone') : t('Focus on this branch')}</button>
            <button className="btn sm" onClick={() => onRelate(tree.homeId && tree.homeId !== id ? tree.homeId : id, tree.homeId !== id ? id : undefined)}><Network size={14} /> {t('Relationship…')}</button>
            <button className="btn sm" onClick={() => setMerging(true)}><GitMerge size={14} /> {t('Merge duplicate…')}</button>
            <button className="btn sm danger" onClick={() => { const name = fullName(p); setPanel(false); select(null); apply(t('Deleted {name}', { name }), (d) => deletePerson(d, id)); }}><Trash2 size={14} /> {t('Delete')}</button>
          </div>
        </div>
      </div>
      {merging && <MergeDialog keepId={id} onClose={() => setMerging(false)} />}
    </aside>
  );
}

function siblingKind(t: ReturnType<typeof useStore.getState>['tree'], a: string, b: string) {
  const r = relationship(t, a, b);
  return r.kin.k === 'blood' && r.kin.half;
}

function EstimateNote({ e, what }: { e: Estimate; what: string }) {
  const t = useT();
  const lo = Math.ceil(e.lo), hi = Math.floor(e.hi);
  return (
    <div className="estimate" title={t('Estimated from the dates of relatives (parents, children, spouses, siblings) using typical generation gaps. Use it to narrow record searches.')}>
      <span className="est-badge">{t('est.')}</span> {t('{what}: about {year}', { what, year: Math.round(e.est!) })}
      {Number.isFinite(lo) && Number.isFinite(hi) && <small> · {t('between {lo} and {hi}', { lo, hi })}</small>}
    </div>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function RelItem({ p, onGo, extra, actions }: { p: Person | undefined; onGo: (id: string) => void; extra?: string; actions?: React.ReactNode }) {
  if (!p) return null;
  return (
    <div className={`rel-item sex-${p.sex}`}>
      <MiniAvatar p={p} />
      <button className="who" onClick={() => onGo(p.id)}>
        <b>{fullName(p)}</b>
        <small>{[lifespan(p), extra].filter(Boolean).join(' · ') || ' '}</small>
      </button>
      {actions}
    </div>
  );
}

function FamilyCard({ f, personId, onGo, onAdd }: { f: Family; personId: string; onGo: (id: string) => void; onAdd: (k: AddKind, id: string) => void }) {
  const t = useT();
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const partner = f.partners.find((p) => p !== personId);
  const kids = sortedChildren(tree, f);
  return (
    <div className="fam-card">
      {partner ? (
        <RelItem p={tree.persons[partner]} onGo={onGo} actions={
          <button className="icon-btn" title={t('Unlink partner')} aria-label={t('Unlink {name} as partner', { name: fullName(tree.persons[partner]) })} onClick={() => apply(t('Unlinked partner'), (d) => unlinkPartner(d, f.id, partner))}><Unlink size={15} /></button>
        } />
      ) : <header><span className="muted">{familyLabel(tree, f, personId)}</span></header>}
      {partner && (
        <div className="grid2">
          <label className="field"><span>{t('Relationship')}</span>
            <select className="select input" value={f.type ?? 'partner'} onChange={(e) => apply(t('Edited relationship'), (d) => updateFamily(d, f.id, { type: e.target.value as UnionType }))}>
              <option value="married">{t('Married')}</option><option value="partner">{t('Partners')}</option><option value="divorced">{t('Divorced')}</option><option value="separated">{t('Separated')}</option>
            </select>
          </label>
          <DateField label={f.type === 'partner' ? t('Since') : t('Married')} value={f.marriage?.date} placeholder={t('e.g. 1950')}
            onCommit={(v) => apply(t('Edited marriage'), (d) => updateFamily(d, f.id, { marriage: v || f.marriage?.place ? { ...(f.marriage ?? {}), date: v } : undefined }), { silent: true })} />
        </div>
      )}
      <div className="rel-list">
        {kids.map((c) => (
          <RelItem key={c} p={tree.persons[c]} onGo={onGo} extra={f.childRel?.[c] && f.childRel[c] !== 'birth' ? t({ adopted: 'adopted', foster: 'foster', step: 'step-child' }[f.childRel[c] as 'adopted'] ?? f.childRel[c]!) : undefined} actions={
            <button className="icon-btn" title={t('Unlink child')} aria-label={t('Unlink {name} as child', { name: fullName(tree.persons[c]) })} onClick={() => apply(t('Unlinked child'), (d) => unlinkChild(d, f.id, c))}><Unlink size={15} /></button>
          } />
        ))}
      </div>
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onAdd('child', personId)}><Plus size={14} /> {t('Add child')}</button>
    </div>
  );
}

function MergeDialog({ keepId, onClose }: { keepId: string; onClose: () => void }) {
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const [dup, setDup] = useState<string | null>(null);
  const t = useT();
  const keep = tree.persons[keepId];
  return (
    <Dialog open onClose={onClose} title={t('Merge into {name}', { name: fullName(keep) })} footer={
      <>
        <button className="btn" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn primary" disabled={!dup} onClick={() => { apply(t('Merged {a} into {b}', { a: fullName(tree.persons[dup!]), b: fullName(keep) }), (d) => mergePersons(d, keepId, dup!)); onClose(); }}>{t('Merge')}</button>
      </>
    }>
      <div className="dlg-body">
        <p className="muted" style={{ margin: 0 }}>{t('Pick the duplicate record. Its relationships move to {name}; empty fields are filled from it. You can undo this.', { name: fullName(keep) })}</p>
        <PersonPicker tree={tree} value={dup} onChange={setDup} label={t('Duplicate person')} exclude={[keepId]} autoFocus />
      </div>
    </Dialog>
  );
}

/** Downscale an image client-side to a small JPEG data URL (keeps storage tiny). */
export function resizeImage(file: File, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      // square-crop around the centre for avatars
      const side = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = Math.min(max, side);
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = url;
  });
}
