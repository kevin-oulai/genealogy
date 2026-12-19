import { useMemo, useRef, useState } from 'react';
import { Camera, Crosshair, GitMerge, Home, Trash2, X, Unlink, Plus, Network } from 'lucide-react';
import { deletePerson, mergePersons, unlinkChild, unlinkPartner, updateFamily, updatePerson } from '../model/ops';
import { age, familyLabel, fullName, indexOf, initials, isLiving, lifespan, siblingsOf, sortedChildren } from '../model/people';
import { relationship } from '../model/relationship';
import type { ChildRelation, Family, Person, Sex, UnionType } from '../model/types';
import { useStore } from '../store/store';
import type { AddKind } from './AddPersonDialog';
import { DateField, Dialog, MiniAvatar, PersonPicker } from './common';

export function PersonPanel({ id, onAdd, onRelate, issues }: { id: string; onAdd: (k: AddKind, id: string) => void; onRelate: (a: string, b?: string) => void; issues: string[] }) {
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
  const set = (patch: Partial<Person>, field: string) => apply(`Edited ${fullName(p)}`, (t) => updatePerson(t, id, patch), { coalesce: `${id}:${field}`, silent: true });
  const setEvent = (which: 'birth' | 'death', key: 'date' | 'place', v: string | undefined) => {
    const ev = { ...(p[which] ?? {}), [key]: v || undefined };
    const empty = !ev.date && !ev.place;
    apply(`Edited ${fullName(p)}`, (t) => updatePerson(t, id, { [which]: empty ? undefined : ev }), { coalesce: `${id}:${which}.${key}`, silent: true });
  };
  const homeName = tree.homeId ? fullName(tree.persons[tree.homeId]) : '';
  const parentFams = idx.parentFams.get(id) ?? [];
  const ownFams = idx.ownFams.get(id) ?? [];
  const siblings = siblingsOf(tree, id);
  const a = age(p);
  const living = isLiving(p);

  const onPhoto = async (file: File) => {
    const url = await resizeImage(file, 320);
    apply(`Updated photo of ${fullName(p)}`, (t) => updatePerson(t, id, { photo: url }));
  };

  const go = (pid: string) => select(pid, { center: true });

  return (
    <aside className={`panel ${expanded ? 'expanded' : ''}`} aria-label={`Details for ${fullName(p)}`}>
      <button className="grab" onClick={() => setExpanded(!expanded)} aria-label={expanded ? 'Collapse panel' : 'Expand panel'} />
      <div className={`panel-head sex-${p.sex}`}>
        <button className="avatar-lg" onClick={() => fileRef.current?.click()} aria-label={p.photo ? 'Change photo' : 'Add photo'} title={p.photo ? 'Change photo' : 'Add photo'}>
          {p.photo ? <img src={p.photo} alt="" /> : initials(p)}
          <span className="cam"><Camera size={20} /></span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPhoto(f); e.target.value = ''; }} />
        <div className="panel-title">
          {rel && <div className="rel">{capital(rel.label)} of {homeName}</div>}
          {tree.homeId === id && <div className="rel">Home person</div>}
          <h2>{fullName(p)}</h2>
          <div className="meta">{lifespan(p) || (living ? 'Living' : '')}{a !== null ? ` · ${living ? '' : 'aged '}${a}${living ? ' years old' : ''}` : ''}</div>
        </div>
        <button className="icon-btn" onClick={() => setPanel(false)} aria-label="Close details"><X size={18} /></button>
      </div>
      <div className="panel-body">
        <div className="panel-actions">
          <button className="btn sm" onClick={() => onAdd('parents', id)}><Plus size={14} /> Parent</button>
          <button className="btn sm" onClick={() => onAdd('partner', id)}><Plus size={14} /> Partner</button>
          <button className="btn sm" onClick={() => onAdd('child', id)}><Plus size={14} /> Child</button>
          <button className="btn sm" onClick={() => onAdd('sibling', id)}><Plus size={14} /> Sibling</button>
        </div>

        {issues.length > 0 && (
          <div className="section">
            {issues.map((m) => <div key={m} className="issue"><span aria-hidden="true">⚠</span><small>{m}</small></div>)}
          </div>
        )}

        <div className="section">
          <h3>Identity</h3>
          <div className="grid2">
            <label className="field"><span>First & middle names</span>
              <input className="input" value={p.given} onChange={(e) => set({ given: e.target.value }, 'given')} autoCapitalize="words" /></label>
            <label className="field"><span>Surname at birth</span>
              <input className="input" value={p.surname} onChange={(e) => set({ surname: e.target.value }, 'surname')} autoCapitalize="words" /></label>
          </div>
          <div className="seg" role="group" aria-label="Sex">
            {([['M', 'Male'], ['F', 'Female'], ['X', 'Other'], ['U', 'Unknown']] as [Sex, string][]).map(([v, l]) => (
              <button key={v} aria-pressed={p.sex === v} onClick={() => apply(`Edited ${fullName(p)}`, (t) => updatePerson(t, id, { sex: v }), { silent: true })}>{l}</button>
            ))}
          </div>
        </div>

        <div className="section">
          <h3>Life</h3>
          <div className="grid2">
            <DateField label="Born" value={p.birth?.date} onCommit={(v) => setEvent('birth', 'date', v)} />
            <label className="field"><span>Birthplace</span>
              <input className="input" value={p.birth?.place ?? ''} placeholder="City, Country" onChange={(e) => setEvent('birth', 'place', e.target.value)} /><span className="hint"> </span></label>
          </div>
          <label className="row" style={{ alignItems: 'center', gap: 8, flex: 'none' }}>
            <input type="checkbox" style={{ flex: 'none', width: 18, height: 18, accentColor: 'var(--accent)' }} checked={!living}
              onChange={(e) => apply(`Edited ${fullName(p)}`, (t) => updatePerson(t, id, e.target.checked ? { deceased: true } : { deceased: undefined, death: undefined }), { silent: true })} />
            <span>Deceased</span>
          </label>
          {!living && (
            <div className="grid2">
              <DateField label="Died" value={p.death?.date} onCommit={(v) => setEvent('death', 'date', v)} />
              <label className="field"><span>Place of death</span>
                <input className="input" value={p.death?.place ?? ''} onChange={(e) => setEvent('death', 'place', e.target.value)} /><span className="hint"> </span></label>
            </div>
          )}
          <label className="field"><span>Occupation</span>
            <input className="input" value={p.occupation ?? ''} onChange={(e) => set({ occupation: e.target.value || undefined }, 'occupation')} /></label>
          <label className="field"><span>Notes & stories</span>
            <textarea className="input" value={p.notes ?? ''} onChange={(e) => set({ notes: e.target.value || undefined }, 'notes')} placeholder="Memories, sources, anecdotes…" /></label>
        </div>

        <div className="section">
          <h3>Parents</h3>
          {parentFams.length === 0 && <span className="muted">No parents yet.</span>}
          {parentFams.map((f) => (
            <div key={f.id} className="rel-list">
              {f.partners.map((pid) => <RelItem key={pid} p={tree.persons[pid]} onGo={go} />)}
              {f.partners.length === 0 && <span className="muted">Unknown parents (siblings group)</span>}
              <div className="row" style={{ alignItems: 'center' }}>
                <select className="select input" style={{ height: 32, fontSize: 13 }} aria-label="Relationship to these parents" value={f.childRel?.[id] ?? 'birth'}
                  onChange={(e) => apply('Changed child relationship', (t) => {
                    const fam = t.families[f.id];
                    const v = e.target.value as ChildRelation;
                    if (v === 'birth') { if (fam.childRel) delete fam.childRel[id]; } else fam.childRel = { ...(fam.childRel ?? {}), [id]: v };
                  })}>
                  <option value="birth">Biological child</option><option value="adopted">Adopted</option><option value="foster">Foster</option><option value="step">Step-child</option>
                </select>
                <button className="btn sm ghost" style={{ flex: 'none' }} onClick={() => apply(`Unlinked ${fullName(p)} from parents`, (t) => unlinkChild(t, f.id, id))}><Unlink size={14} /> Unlink</button>
              </div>
            </div>
          ))}
        </div>

        <div className="section">
          <h3>Partners & children</h3>
          {ownFams.length === 0 && <span className="muted">No partners or children yet.</span>}
          {ownFams.map((f) => <FamilyCard key={f.id} f={f} personId={id} onGo={go} onAdd={onAdd} />)}
        </div>

        {siblings.length > 0 && (
          <div className="section">
            <h3>Siblings</h3>
            <div className="rel-list">{siblings.map((sid) => <RelItem key={sid} p={tree.persons[sid]} onGo={go} extra={siblingKind(tree, id, sid)} />)}</div>
          </div>
        )}

        <div className="section">
          <h3>Tools</h3>
          <div className="chip-row">
            {tree.homeId !== id && <button className="btn sm" onClick={() => apply(`Set ${fullName(p)} as home person`, (t) => { t.homeId = id; })}><Home size={14} /> Make home person</button>}
            <button className="btn sm" onClick={() => setView(viewMode === 'focus' ? 'all' : 'focus')}><Crosshair size={14} /> {viewMode === 'focus' ? 'Show everyone' : 'Focus on this branch'}</button>
            <button className="btn sm" onClick={() => onRelate(tree.homeId && tree.homeId !== id ? tree.homeId : id, tree.homeId !== id ? id : undefined)}><Network size={14} /> Relationship…</button>
            <button className="btn sm" onClick={() => setMerging(true)}><GitMerge size={14} /> Merge duplicate…</button>
            <button className="btn sm danger" onClick={() => { const name = fullName(p); setPanel(false); select(null); apply(`Deleted ${name}`, (t) => deletePerson(t, id)); }}><Trash2 size={14} /> Delete</button>
          </div>
        </div>
      </div>
      {merging && <MergeDialog keepId={id} onClose={() => setMerging(false)} />}
    </aside>
  );
}

function siblingKind(t: ReturnType<typeof useStore.getState>['tree'], a: string, b: string) {
  const r = relationship(t, a, b);
  return r.label.startsWith('half-') ? 'half-sibling' : undefined;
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
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const partner = f.partners.find((p) => p !== personId);
  const kids = sortedChildren(tree, f);
  return (
    <div className="fam-card">
      {partner ? (
        <RelItem p={tree.persons[partner]} onGo={onGo} actions={
          <button className="icon-btn" title="Unlink partner" aria-label={`Unlink ${fullName(tree.persons[partner])} as partner`} onClick={() => apply('Unlinked partner', (t) => unlinkPartner(t, f.id, partner))}><Unlink size={15} /></button>
        } />
      ) : <header><span className="muted">{familyLabel(tree, f, personId)}</span></header>}
      {partner && (
        <div className="grid2">
          <label className="field"><span>Relationship</span>
            <select className="select input" value={f.type ?? 'partner'} onChange={(e) => apply('Edited relationship', (t) => updateFamily(t, f.id, { type: e.target.value as UnionType }))}>
              <option value="married">Married</option><option value="partner">Partners</option><option value="divorced">Divorced</option><option value="separated">Separated</option>
            </select>
          </label>
          <DateField label={f.type === 'partner' ? 'Since' : 'Married'} value={f.marriage?.date} placeholder="e.g. 1950"
            onCommit={(v) => apply('Edited marriage', (t) => updateFamily(t, f.id, { marriage: v || f.marriage?.place ? { ...(f.marriage ?? {}), date: v } : undefined }), { silent: true })} />
        </div>
      )}
      <div className="rel-list">
        {kids.map((c) => (
          <RelItem key={c} p={tree.persons[c]} onGo={onGo} extra={f.childRel?.[c] && f.childRel[c] !== 'birth' ? f.childRel[c] : undefined} actions={
            <button className="icon-btn" title="Unlink child" aria-label={`Unlink ${fullName(tree.persons[c])} as child`} onClick={() => apply('Unlinked child', (t) => unlinkChild(t, f.id, c))}><Unlink size={15} /></button>
          } />
        ))}
      </div>
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onAdd('child', personId)}><Plus size={14} /> Add child</button>
    </div>
  );
}

function MergeDialog({ keepId, onClose }: { keepId: string; onClose: () => void }) {
  const tree = useStore((s) => s.tree);
  const apply = useStore((s) => s.apply);
  const [dup, setDup] = useState<string | null>(null);
  const keep = tree.persons[keepId];
  return (
    <Dialog open onClose={onClose} title={`Merge into ${fullName(keep)}`} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!dup} onClick={() => { apply(`Merged ${fullName(tree.persons[dup!])} into ${fullName(keep)}`, (t) => mergePersons(t, keepId, dup!)); onClose(); }}>Merge</button>
      </>
    }>
      <div className="dlg-body">
        <p className="muted" style={{ margin: 0 }}>Pick the duplicate record. Its relationships move to {fullName(keep)}; empty fields are filled from it. You can undo this.</p>
        <PersonPicker tree={tree} value={dup} onChange={setDup} label="Duplicate person" exclude={[keepId]} autoFocus />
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
