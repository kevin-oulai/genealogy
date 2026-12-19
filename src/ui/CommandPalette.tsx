import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, CornerDownLeft } from 'lucide-react';
import { fullName, lifespan } from '../model/people';
import { searchPersons } from '../model/search';
import { useStore } from '../store/store';
import { MiniAvatar } from './common';
import { fold } from '../model/search';
import { useT } from '../i18n';

export interface Command { id: string; label: string; hint?: string; icon?: ReactNode; run: () => void; keywords?: string }

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const tree = useStore((s) => s.tree);
  const select = useStore((s) => s.select);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const t = useT();

  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) { d.showModal(); setQ(''); setActive(0); }
    if (!open && d.open) d.close();
  }, [open]);

  const items = useMemo(() => {
    const people = q.trim() ? searchPersons(tree, q, 12) : Object.values(tree.persons).slice(0, 0);
    const fq = fold(q.trim());
    const cmds = commands.filter((c) => !fq || fold(c.label + ' ' + (c.keywords ?? '')).includes(fq)).slice(0, q ? 6 : 12);
    return [
      ...people.map((p) => ({ type: 'person' as const, id: p.id, p })),
      ...cmds.map((c) => ({ type: 'cmd' as const, id: c.id, c })),
    ];
  }, [q, tree, commands]);

  const run = (i: number) => {
    const it = items[i];
    if (!it) return;
    onClose();
    if (it.type === 'person') select(it.id, { center: true });
    else setTimeout(() => it.c.run(), 0);
  };

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const firstCmd = items.findIndex((i) => i.type === 'cmd');
  return (
    <dialog ref={ref} className="dlg palette" aria-label={t('Search people and commands')} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === ref.current && onClose()}>
      {open && (
        <>
          <div className="palette-input">
            <Search size={20} aria-hidden="true" />
            <input
              autoFocus value={q} placeholder={t('Search people (try “marie 1850”) or type a command…')} role="combobox" aria-expanded="true" aria-controls="palette-list"
              aria-activedescendant={items[active] ? `pi-${active}` : undefined}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
                else if (e.key === 'Enter') { e.preventDefault(); run(active); }
              }}
            />
            <kbd>Esc</kbd>
          </div>
          <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
            {items.length === 0 && <div className="palette-empty">{q ? t('No one matches “{q}”.', { q }) : t('Start typing a name.')}</div>}
            {items.map((it, i) => (
              <FragmentWithHeader key={it.type + it.id} header={i === 0 && it.type === 'person' ? t('People') : i === firstCmd ? t('Actions') : null}>
                <li id={`pi-${i}`} role="option" aria-selected={i === active} onMouseMove={() => setActive(i)} onClick={() => run(i)}>
                  {it.type === 'person' ? (
                    <>
                      <span className={`rel-item sex-${it.p.sex}`} style={{ background: 'none', padding: 0, minHeight: 0 }}><MiniAvatar p={it.p} /></span>
                      <span className="t"><b>{fullName(it.p)}</b><small>{[lifespan(it.p), it.p.birth?.place].filter(Boolean).join(' · ')}</small></span>
                    </>
                  ) : (
                    <>
                      <span style={{ width: 30, display: 'grid', placeItems: 'center', color: 'var(--text-2)' }}>{it.c.icon}</span>
                      <span className="t"><b>{it.c.label}</b></span>
                      {it.c.hint && <kbd>{it.c.hint}</kbd>}
                    </>
                  )}
                  {i === active && <CornerDownLeft size={15} color="var(--text-3)" aria-hidden="true" />}
                </li>
              </FragmentWithHeader>
            ))}
          </ul>
        </>
      )}
    </dialog>
  );
}

function FragmentWithHeader({ header, children }: { header: string | null; children: ReactNode }) {
  return <>{header && <li className="palette-group" role="presentation">{header}</li>}{children}</>;
}
