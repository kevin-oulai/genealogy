import { ChevronDown, Search, Undo2, Redo2, Network, AlertTriangle, MoreHorizontal, Upload, Download, Image, FileJson, Sun, Moon, Monitor, Keyboard, Plus, Trash2, Pencil, Check, FileText, Languages, Telescope } from 'lucide-react';
import { LOCALES, useLocale, useT } from '../i18n';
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
  onResearch: () => void;
}

export function TopBar(p: TopBarProps) {
  const { trees, treeId, treeName, past, future, undo, redo, theme, setTheme, openTree, deleteTree, saveState } = useStore();
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const t = useT();
  const setLocale = useLocale((s) => s.setLocale);
  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="./favicon.svg" alt="" />
        <span className="brand-name">Roots</span>
      </div>
      <Menu label={t('Your trees')} align="left" trigger={({ toggle, props }) => (
        <button className="tree-switch" onClick={toggle} {...props} title={t('Switch tree')}>
          <span className="name">{treeName || t('Untitled tree')}</span>
          <span className={`save-dot ${saveState}`} title={saveState === 'saved' ? t('All changes saved on this device') : saveState === 'saving' ? t('Saving…') : t('Could not save')} aria-label={saveState} />
          <ChevronDown size={16} />
        </button>
      )}>
        {(close) => (
          <>
            <div className="mh">{t('Your trees')}</div>
            {trees.map((tr) => (
              <button key={tr.id} role="menuitem" className={tr.id === treeId ? 'on' : ''} onClick={() => { close(); if (tr.id !== treeId) openTree(tr.id); }}>
                {tr.id === treeId ? <Check size={15} /> : <span style={{ width: 15 }} />} {tr.name}<span className="count">{tr.count}</span>
              </button>
            ))}
            <hr />
            <button role="menuitem" onClick={() => { close(); p.onNewTree(); }}><Plus size={15} /> {t('New tree')}</button>
            <button role="menuitem" onClick={() => { close(); p.onRenameTree(); }}><Pencil size={15} /> {t('Rename this tree')}</button>
            <button role="menuitem" onClick={() => { close(); if (treeId && confirm(t('Delete “{name}” permanently from this device? Export a GEDCOM backup first if unsure.', { name: treeName }))) deleteTree(treeId); }}><Trash2 size={15} /> {t('Delete this tree')}</button>
          </>
        )}
      </Menu>
      <span className="tb-spacer" />
      <button className="search-trigger" onClick={p.onSearch} aria-label={t('Search people and actions')}>
        <Search size={17} /> <span className="st-text">{t('Search people or actions…')}</span> <kbd>{mod}K</kbd>
      </button>
      <div className="tb-group">
        <button className="icon-btn hide-sm" onClick={undo} disabled={!past.length} aria-label={t('Undo')} title={`${t('Undo')} ${past.at(-1)?.label ?? ''} (${mod}Z)`}><Undo2 size={18} /></button>
        <button className="icon-btn hide-sm" onClick={redo} disabled={!future.length} aria-label={t('Redo')} title={`${t('Redo')} (${mod}⇧Z)`}><Redo2 size={18} /></button>
        <span className="tb-sep hide-sm" />
        <button className="icon-btn" onClick={p.onResearch} aria-label={t('Research assistant')} title={t('Research assistant')}><Telescope size={18} /></button>
        <button className="icon-btn hide-xs" onClick={p.onRelate} aria-label={t('Relationship calculator')} title={t('How are they related?')}><Network size={18} /></button>
        <button className="icon-btn" onClick={p.onIssues} aria-label={t('Data checks: {count} issues', { count: p.issueCount })} title={t('Data checks')}>
          <AlertTriangle size={18} />
          {p.issueCount > 0 && <span className={`badge ${p.errorCount ? 'error' : ''}`}>{p.issueCount > 99 ? '99+' : p.issueCount}</span>}
        </button>
        <Menu label={t('More')} trigger={({ toggle, props }) => <button className="icon-btn" onClick={toggle} {...props} aria-label={t('More options')}><MoreHorizontal size={19} /></button>}>
          {(close) => {
            const act = (fn: () => void) => () => { close(); fn(); };
            return (
              <>
                {past.length > 0 && <button role="menuitem" onClick={act(undo)}><Undo2 size={15} /> {t('Undo')}: {past.at(-1)!.label}</button>}
                {future.length > 0 && <button role="menuitem" onClick={act(redo)}><Redo2 size={15} /> {t('Redo')}</button>}
                <button role="menuitem" className="show-xs" onClick={act(p.onRelate)}><Network size={15} /> {t('Relationship calculator')}</button>
                <hr />
                <div className="mh">{t('Import & export')}</div>
                <button role="menuitem" onClick={act(p.onImport)}><Upload size={15} /> {t('Import GEDCOM or backup…')}</button>
                <button role="menuitem" onClick={act(p.onExportGedcom)}><FileText size={15} /> {t('Export GEDCOM (.ged)')}</button>
                <button role="menuitem" onClick={act(p.onExportJson)}><FileJson size={15} /> {t('Export backup (.json)')}</button>
                <button role="menuitem" onClick={act(() => p.onExportImage('png'))}><Image size={15} /> {t('Export image (PNG)')}</button>
                <button role="menuitem" onClick={act(() => p.onExportImage('svg'))}><Download size={15} /> {t('Export vector (SVG)')}</button>
                <hr />
                <div className="mh">{t('Appearance')}</div>
                <button role="menuitem" className={theme === 'system' ? 'on' : ''} onClick={act(() => setTheme('system'))}><Monitor size={15} /> {t('System theme')}</button>
                <button role="menuitem" className={theme === 'light' ? 'on' : ''} onClick={act(() => setTheme('light'))}><Sun size={15} /> {t('Light')}</button>
                <button role="menuitem" className={theme === 'dark' ? 'on' : ''} onClick={act(() => setTheme('dark'))}><Moon size={15} /> {t('Dark')}</button>
                <hr />
                <div className="mh"><Languages size={13} style={{ verticalAlign: '-2px' }} /> {t('Language')}</div>
                {LOCALES.map((l) => (
                  <button key={l.id} role="menuitem" lang={l.id} className={t.locale === l.id ? 'on' : ''} onClick={act(() => setLocale(l.id))}>
                    {t.locale === l.id ? <Check size={15} /> : <span style={{ width: 15 }} />} {l.name}
                  </button>
                ))}
                <hr />
                <button role="menuitem" onClick={act(p.onShortcuts)}><Keyboard size={15} /> {t('Keyboard shortcuts')}</button>
              </>
            );
          }}
        </Menu>
      </div>
    </header>
  );
}
