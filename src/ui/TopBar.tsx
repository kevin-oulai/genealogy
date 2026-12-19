import { ChevronDown, Search, Undo2, Redo2, Network, AlertTriangle, MoreHorizontal, Upload, Download, Image, FileJson, Sun, Moon, Monitor, Keyboard, Plus, Trash2, Pencil, Check, FileText } from 'lucide-react';
import { useStore } from '../store/store';
import { Menu } from './Menu';

export interface TopBarProps {
  onSearch: () => void;
  onRelate: () => void;
  onIssues: () => void;
  issueCount: number;
  errorCount: number;
  onImport: () => void;
  onExportGedcom: () => void;
  onExportJson: () => void;
  onExportImage: (fmt: 'png' | 'svg') => void;
  onShortcuts: () => void;
  onNewTree: () => void;
  onRenameTree: () => void;
}

export function TopBar(p: TopBarProps) {
  const { trees, treeId, treeName, past, future, undo, redo, theme, setTheme, openTree, deleteTree, saveState } = useStore();
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="./favicon.svg" alt="" />
        <span className="brand-name">Roots</span>
      </div>
      <Menu label="Your trees" align="left" trigger={({ toggle, props }) => (
        <button className="tree-switch" onClick={toggle} {...props} title="Switch tree">
          <span className="name">{treeName || 'Untitled tree'}</span>
          <span className={`save-dot ${saveState}`} title={saveState === 'saved' ? 'All changes saved on this device' : saveState === 'saving' ? 'Saving…' : 'Could not save'} aria-label={saveState} />
          <ChevronDown size={16} />
        </button>
      )}>
        {(close) => (
          <>
            <div className="mh">Your trees</div>
            {trees.map((t) => (
              <button key={t.id} role="menuitem" className={t.id === treeId ? 'on' : ''} onClick={() => { close(); if (t.id !== treeId) openTree(t.id); }}>
                {t.id === treeId ? <Check size={15} /> : <span style={{ width: 15 }} />} {t.name}<span className="count">{t.count}</span>
              </button>
            ))}
            <hr />
            <button role="menuitem" onClick={() => { close(); p.onNewTree(); }}><Plus size={15} /> New tree</button>
            <button role="menuitem" onClick={() => { close(); p.onRenameTree(); }}><Pencil size={15} /> Rename this tree</button>
            <button role="menuitem" onClick={() => { close(); if (treeId && confirm(`Delete “${treeName}” permanently from this device? Export a GEDCOM backup first if unsure.`)) deleteTree(treeId); }}><Trash2 size={15} /> Delete this tree</button>
          </>
        )}
      </Menu>
      <span className="tb-spacer" />
      <button className="search-trigger" onClick={p.onSearch} aria-label="Search people and actions">
        <Search size={17} /> <span className="st-text">Search people or actions…</span> <kbd>{mod}K</kbd>
      </button>
      <div className="tb-group">
        <button className="icon-btn hide-sm" onClick={undo} disabled={!past.length} aria-label="Undo" title={`Undo ${past.at(-1)?.label ?? ''} (${mod}Z)`}><Undo2 size={18} /></button>
        <button className="icon-btn hide-sm" onClick={redo} disabled={!future.length} aria-label="Redo" title={`Redo (${mod}⇧Z)`}><Redo2 size={18} /></button>
        <span className="tb-sep hide-sm" />
        <button className="icon-btn hide-xs" onClick={p.onRelate} aria-label="Relationship calculator" title="How are they related?"><Network size={18} /></button>
        <button className="icon-btn" onClick={p.onIssues} aria-label={`Data checks: ${p.issueCount} issues`} title="Data checks">
          <AlertTriangle size={18} />
          {p.issueCount > 0 && <span className={`badge ${p.errorCount ? 'error' : ''}`}>{p.issueCount > 99 ? '99+' : p.issueCount}</span>}
        </button>
        <Menu label="More" trigger={({ toggle, props }) => <button className="icon-btn" onClick={toggle} {...props} aria-label="More options"><MoreHorizontal size={19} /></button>}>
          {(close) => {
            const act = (fn: () => void) => () => { close(); fn(); };
            return (
              <>
                {past.length > 0 && <button role="menuitem" onClick={act(undo)}><Undo2 size={15} /> Undo {past.at(-1)!.label.toLowerCase()}</button>}
                {future.length > 0 && <button role="menuitem" onClick={act(redo)}><Redo2 size={15} /> Redo</button>}
                <button role="menuitem" className="show-xs" onClick={act(p.onRelate)}><Network size={15} /> Relationship calculator</button>
                <hr />
                <div className="mh">Import & export</div>
                <button role="menuitem" onClick={act(p.onImport)}><Upload size={15} /> Import GEDCOM or backup…</button>
                <button role="menuitem" onClick={act(p.onExportGedcom)}><FileText size={15} /> Export GEDCOM (.ged)</button>
                <button role="menuitem" onClick={act(p.onExportJson)}><FileJson size={15} /> Export backup (.json)</button>
                <button role="menuitem" onClick={act(() => p.onExportImage('png'))}><Image size={15} /> Export image (PNG)</button>
                <button role="menuitem" onClick={act(() => p.onExportImage('svg'))}><Download size={15} /> Export vector (SVG)</button>
                <hr />
                <div className="mh">Appearance</div>
                <button role="menuitem" className={theme === 'system' ? 'on' : ''} onClick={act(() => setTheme('system'))}><Monitor size={15} /> System theme</button>
                <button role="menuitem" className={theme === 'light' ? 'on' : ''} onClick={act(() => setTheme('light'))}><Sun size={15} /> Light</button>
                <button role="menuitem" className={theme === 'dark' ? 'on' : ''} onClick={act(() => setTheme('dark'))}><Moon size={15} /> Dark</button>
                <hr />
                <button role="menuitem" onClick={act(p.onShortcuts)}><Keyboard size={15} /> Keyboard shortcuts</button>
              </>
            );
          }}
        </Menu>
      </div>
    </header>
  );
}
