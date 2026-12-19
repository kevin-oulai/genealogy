import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Users, Search, Undo2, Redo2, Maximize, Plus, Upload, FileText, Image, Network, Keyboard, Moon, Sun, Home, Telescope, Languages } from 'lucide-react';
import { useStore } from './store/store';
import { layoutTree } from './layout/layout';
import { hourglass } from './layout/view';
import { findIssues } from './model/validate';
import { fullName, parentsOf, partnersOf, childrenOf } from './model/people';
import { deletePerson } from './model/ops';
import { decodeGedcom, exportGedcom, importGedcom } from './io/gedcom';
import { download, layoutToSvg, svgToPng } from './io/exportImage';
import type { TreeData } from './model/types';
import { TreeCanvas } from './ui/TreeCanvas';
import { TopBar } from './ui/TopBar';
import { PersonPanel } from './ui/PersonPanel';
import { AddPersonDialog, type AddKind } from './ui/AddPersonDialog';
import { CommandPalette, type Command } from './ui/CommandPalette';
import { IssuesDialog, RelationshipDialog, ShortcutsDialog } from './ui/Dialogs';
import { Welcome } from './ui/Welcome';
import { Dialog } from './ui/common';
import { ResearchDialog } from './ui/Research';
import { estimateDates } from './research/estimate';
import { LOCALES, t as tr, useLocale, useT } from './i18n';

export default function App() {
  const s = useStore();
  const { ready, tree, treeId, selectedId, viewMode, depth, panelOpen, theme } = s;
  const [add, setAdd] = useState<{ kind: AddKind; id: string } | null>(null);
  const [relate, setRelate] = useState<{ a: string | null; b: string | null } | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [palette, setPalette] = useState(false);
  const [naming, setNaming] = useState<null | 'new' | 'rename'>(null);
  const [research, setResearch] = useState<{ id: string | null } | null>(null);
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { s.init(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // theme
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => document.documentElement.setAttribute('data-theme', theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme);
    applyTheme();
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [theme]);

  // ---------- derived ----------
  const focusId = viewMode === 'focus' ? (selectedId && tree.persons[selectedId] ? selectedId : tree.homeId) : undefined;
  const visible = useMemo(() => (focusId ? hourglass(tree, focusId, depth) : undefined), [tree, focusId, depth]);
  const layout = useMemo(() => layoutTree(tree, visible, tree.homeId && (!visible || visible.has(tree.homeId)) ? tree.homeId : focusId), [tree, visible, focusId]);
  const issues = useMemo(() => findIssues(tree), [tree]);
  const estimates = useMemo(() => estimateDates(tree), [tree]);
  const estBirth = useMemo(() => {
    const m = new Map<string, number>();
    for (const [id, e] of estimates.birth) if (!e.recorded && e.est !== undefined) m.set(id, e.est);
    return m;
  }, [estimates]);
  const issuesBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of issues) m.set(i.personId, (m.get(i.personId) ?? 0) + 1);
    return m;
  }, [issues]);

  const onAdd = useCallback((kind: AddKind, id: string) => setAdd({ kind, id }), []);
  const onOpen = useCallback((id: string) => s.select(id, { panel: true }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- import / export ----------
  const importFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const base = file.name.replace(/\.(ged|json|gedcom)$/i, '');
      if (/\.json$/i.test(file.name)) {
        const data = JSON.parse(new TextDecoder().decode(buf)) as TreeData & { tree?: TreeData; name?: string };
        const d = data.tree ?? data;
        if (!d.persons || !d.families) throw new Error(t('Not a Roots backup file.'));
        await s.newTree(data.name ?? base, d);
        s.toast(t('Imported {count} people', { count: Object.keys(d.persons).length }));
      } else {
        const { tree: d, stats } = importGedcom(decodeGedcom(buf));
        if (!stats.persons) throw new Error(t('No individuals found in this GEDCOM file.'));
        await s.newTree(base || t('Imported tree'), d);
        s.toast(t('Imported {persons} people and {families} families', { persons: stats.persons, families: stats.families }) + (stats.skipped.length ? ` (${t('skipped')}: ${stats.skipped.slice(0, 4).join(', ')}${stats.skipped.length > 4 ? '…' : ''})` : ''));
      }
    } catch (e) {
      s.toast(t('Import failed: {message}', { message: (e as Error).message }), { tone: 'error' });
    }
  };
  const fileName = (ext: string) => `${(s.treeName || 'family-tree').replace(/[^\w\- ]+/g, '').trim() || 'family-tree'}.${ext}`;
  const exportImage = async (fmt: 'png' | 'svg') => {
    const { svg, w, h } = layoutToSvg(tree, layout, s.treeName);
    if (fmt === 'svg') download(fileName('svg'), svg, 'image/svg+xml');
    else download(fileName('png'), await svgToPng(svg, w, h));
  };
  const exportGed = () => download(fileName('ged'), exportGedcom(tree, s.treeName), 'text/plain;charset=utf-8');
  const exportJson = () => download(fileName('json'), JSON.stringify({ app: 'roots', name: s.treeName, exportedAt: new Date().toISOString(), tree }, null, 1), 'application/json');

  // ---------- global shortcuts ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return; }
      if (document.querySelector('dialog[open]')) return;
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? useStore.getState().redo() : useStore.getState().undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); useStore.getState().redo(); return; }
      if (typing) return;
      const st = useStore.getState();
      if (e.key === '/') { e.preventDefault(); setPalette(true); }
      else if (e.key === 'Escape') { if (st.highlight) st.setHighlight(null); else if (st.panelOpen) st.setPanel(false); else st.select(null); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedId) {
        e.preventDefault();
        const id = st.selectedId;
        const name = fullName(st.tree.persons[id]);
        const next = parentsOf(st.tree, id)[0] ?? partnersOf(st.tree, id)[0] ?? childrenOf(st.tree, id)[0] ?? null;
        st.apply(tr('Deleted {name}', { name }), (d) => deletePerson(d, id));
        st.select(next);
      }
      else if (e.key === '?') setShowKeys(true);
      else if (!rootFocused() && st.selectedId && ['p', 'c', 's', 'm'].includes(e.key)) {
        setAdd({ kind: ({ p: 'parents', c: 'child', s: 'sibling', m: 'partner' } as const)[e.key as 'p'], id: st.selectedId });
      }
    };
    const rootFocused = () => !!document.activeElement?.closest('.canvas');
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------- command palette ----------
  const commands: Command[] = useMemo(() => {
    const sel = selectedId && tree.persons[selectedId] ? selectedId : null;
    const list: Command[] = [];
    if (sel) {
      const n = fullName(tree.persons[sel]);
      list.push(
        { id: 'research-sel', label: t('Find records for {name}', { name: n }), icon: <Telescope size={16} />, keywords: 'search ancestors genealogy archives wikitree', run: () => setResearch({ id: sel }) },
        { id: 'add-parents', label: t('Add parents of {name}', { name: n }), hint: 'P', icon: <Plus size={16} />, run: () => setAdd({ kind: 'parents', id: sel }) },
        { id: 'add-partner', label: t('Add partner of {name}', { name: n }), hint: 'M', icon: <Plus size={16} />, run: () => setAdd({ kind: 'partner', id: sel }) },
        { id: 'add-child', label: t('Add child of {name}', { name: n }), hint: 'C', icon: <Plus size={16} />, run: () => setAdd({ kind: 'child', id: sel }) },
        { id: 'add-sibling', label: t('Add sibling of {name}', { name: n }), hint: 'S', icon: <Plus size={16} />, run: () => setAdd({ kind: 'sibling', id: sel }) },
      );
    }
    list.push(
      { id: 'research', label: t('Research assistant'), icon: <Telescope size={16} />, keywords: 'plan to-do ancestors find', run: () => setResearch({ id: null }) },
      { id: 'relate', label: t('Relationship calculator'), icon: <Network size={16} />, keywords: 'how related cousin', run: () => setRelate({ a: tree.homeId ?? null, b: sel !== tree.homeId ? sel : null }) },
      { id: 'focus', label: viewMode === 'focus' ? t('Show everyone') : t('Focus view (ancestors & descendants)'), icon: viewMode === 'focus' ? <Users size={16} /> : <Crosshair size={16} />, run: () => s.setView(viewMode === 'focus' ? 'all' : 'focus') },
      { id: 'home', label: t('Go to home person'), hint: 'H', icon: <Home size={16} />, run: () => tree.homeId && s.select(tree.homeId, { center: true }) },
      { id: 'undo', label: t('Undo'), hint: '⌘Z', icon: <Undo2 size={16} />, run: s.undo },
      { id: 'redo', label: t('Redo'), hint: '⌘⇧Z', icon: <Redo2 size={16} />, run: s.redo },
      { id: 'issues', label: t('Check data for problems'), icon: <Search size={16} />, keywords: 'issues errors validate', run: () => setShowIssues(true) },
      { id: 'import', label: t('Import GEDCOM or backup'), icon: <Upload size={16} />, run: () => fileRef.current?.click() },
      { id: 'export-ged', label: t('Export GEDCOM'), icon: <FileText size={16} />, keywords: 'download save', run: exportGed },
      { id: 'export-png', label: t('Export image (PNG)'), icon: <Image size={16} />, keywords: 'download picture print', run: () => exportImage('png') },
      { id: 'dark', label: t('Dark theme'), icon: <Moon size={16} />, run: () => s.setTheme('dark') },
      { id: 'light', label: t('Light theme'), icon: <Sun size={16} />, run: () => s.setTheme('light') },
      ...LOCALES.filter((l) => l.id !== t.locale).map((l) => ({ id: `lang-${l.id}`, label: `${t('Language')}: ${l.name}`, icon: <Languages size={16} />, keywords: 'language langue idioma sprache', run: () => useLocale.getState().setLocale(l.id) })),
      { id: 'new', label: t('New tree'), icon: <Plus size={16} />, run: () => setNaming('new') },
      { id: 'keys', label: t('Keyboard shortcuts'), hint: '?', icon: <Keyboard size={16} />, run: () => setShowKeys(true) },
      { id: 'fit', label: t('Fit tree to screen'), hint: 'F', icon: <Maximize size={16} />, run: () => document.querySelector<HTMLButtonElement>('[data-fit]')?.click() },
    );
    return list;
  }, [selectedId, tree, viewMode, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const fileInput = (
    <input ref={fileRef} type="file" accept=".ged,.gedcom,.json,text/plain,application/json" hidden
      onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
  );

  if (!ready) return <div className="welcome" aria-busy="true" />;
  if (!treeId) return <>{fileInput}<Welcome onImport={() => fileRef.current?.click()} /><Toasts /></>;

  const empty = Object.keys(tree.persons).length === 0;
  const sel = selectedId && tree.persons[selectedId] ? tree.persons[selectedId] : null;

  return (
    <div className="app">
      {fileInput}
      <TopBar
        onSearch={() => setPalette(true)}
        onRelate={() => setRelate({ a: tree.homeId ?? null, b: selectedId && selectedId !== tree.homeId ? selectedId : null })}
        onIssues={() => setShowIssues(true)}
        issueCount={issues.length}
        errorCount={issues.filter((i) => i.severity === 'error').length}
        onImport={() => fileRef.current?.click()}
        onExportGedcom={exportGed}
        onExportJson={exportJson}
        onExportImage={exportImage}
        onShortcuts={() => setShowKeys(true)}
        onNewTree={() => setNaming('new')}
        onRenameTree={() => setNaming('rename')}
        onResearch={() => setResearch({ id: null })}
      />
      <div className="main">
        {empty ? <div style={{ flex: 1, overflow: 'auto' }}><Welcome onImport={() => fileRef.current?.click()} compact /></div> : (
          <>
            <TreeCanvas key={treeId} tree={tree} layout={layout} issuesBy={issuesBy} estBirth={estBirth} onAdd={onAdd} onOpen={onOpen} />
            <div className="view-switch">
              <div className="seg" role="group" aria-label={t('View')}>
                <button aria-pressed={viewMode === 'all'} onClick={() => s.setView('all')}><Users size={15} /> {t('Everyone')}</button>
                <button aria-pressed={viewMode === 'focus'} onClick={() => s.setView('focus')} title={t('Show ancestors and descendants of the selected person')}><Crosshair size={15} /> {t('Focus')}</button>
              </div>
              {s.highlight && (
                <span className="path-chip" role="status">{t('Showing connection')}<button onClick={() => s.setHighlight(null)}>{t('Clear')}</button></span>
              )}
              {viewMode === 'focus' && !s.highlight && (
                <label className="depth">{t('Generations')}
                  <input type="range" min={1} max={8} value={depth} onChange={(e) => s.setView('focus', +e.target.value)} aria-label={t('Generations shown')} />
                  <b>{depth}</b>
                </label>
              )}
            </div>
            {panelOpen && sel && (
              <PersonPanel id={sel.id} onAdd={onAdd} issues={issues.filter((i) => i.personId === sel.id).map((i) => t(i.key, i.vars))}
                estimate={{ birth: estimates.birth.get(sel.id), death: estimates.death.get(sel.id) }}
                onResearch={(id) => setResearch({ id })}
                onRelate={(a, b) => setRelate({ a, b: b ?? null })} />
            )}
          </>
        )}
      </div>
      <div className="sr-only" aria-live="polite">{sel ? t('{name} selected', { name: fullName(sel) }) : ''}</div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
      {add && <AddPersonDialog kind={add.kind} anchorId={add.id} onClose={() => setAdd(null)} />}
      {relate && <RelationshipDialog initialA={relate.a} initialB={relate.b} onClose={() => setRelate(null)} />}
      {showIssues && <IssuesDialog issues={issues} onClose={() => setShowIssues(false)} />}
      {showKeys && <ShortcutsDialog onClose={() => setShowKeys(false)} />}
      {research && <ResearchDialog personId={research.id} estimates={estimates} onClose={() => setResearch(null)} />}
      {naming && <NameTreeDialog mode={naming} onClose={() => setNaming(null)} />}
      <Toasts />
    </div>
  );
}

function NameTreeDialog({ mode, onClose }: { mode: 'new' | 'rename'; onClose: () => void }) {
  const { treeName, renameTree, newTree } = useStore();
  const [name, setName] = useState(mode === 'rename' ? treeName : '');
  const t = useT();
  const submit = async () => {
    if (!name.trim()) return;
    if (mode === 'rename') renameTree(name.trim()); else await newTree(name.trim());
    onClose();
  };
  return (
    <Dialog open onClose={onClose} title={mode === 'new' ? t('New tree') : t('Rename tree')} footer={
      <><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={!name.trim()} onClick={submit}>{mode === 'new' ? t('Create') : t('Save')}</button></>
    }>
      <form className="dlg-body" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="field"><span>{t('Tree name')}</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Dupont family')} /></label>
      </form>
    </Dialog>
  );
}

function Toasts() {
  const { toasts, dismiss, undo } = useStore();
  const tt = useT();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone === 'error' ? 'error' : ''}`}>
          <span>{t.text}</span>
          {t.undoable && <button onClick={() => { dismiss(t.id); undo(); }}>{tt('Undo')}</button>}
          <button onClick={() => dismiss(t.id)} aria-label={tt('Dismiss')}>✕</button>
        </div>
      ))}
    </div>
  );
}
