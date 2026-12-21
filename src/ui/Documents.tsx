/**
 * Glue between documents and the tree: open a file of pages from a hit,
 * keep it with the person's sources, and show the pages of a saved source.
 */
import { useState } from 'react';
import { Check, FileImage, Loader2, Paperclip } from 'lucide-react';
import { fullName } from '../model/people';
import type { Source } from '../model/types';
import { useStore } from '../store/store';
import { useT } from '../i18n';
import { ProviderError } from '../research/types';
import { getProxy } from '../research/net';
import { leonoreDossier, type DocSet } from '../research/documents';
import { DocViewer, Resolved } from './DocViewer';

/** Add the document's pages to the person's sources (merged into the citation of the same document if there is one). */
export function attachDoc(personId: string, doc: DocSet, ref: string, t: ReturnType<typeof useT>): boolean {
  const name = fullName(useStore.getState().tree.persons[personId]);
  const ok = useStore.getState().apply(t('Saved the images of {title} for {name}', { title: doc.title, name }), (d) => {
    const p = d.persons[personId];
    if (!p) return;
    const images = doc.pages.map((x) => x.src);
    const same = p.sources?.find((s) => (s.ref && s.ref === ref) || (doc.url && s.url === doc.url));
    if (same) { same.images = images; if (!same.url && doc.url) same.url = doc.url; return; }
    const s: Source = { title: doc.title, provider: doc.provider, ref, images };
    if (doc.url) s.url = doc.url;
    (p.sources ??= []).push(s);
  }, { silent: true });
  if (ok) useStore.getState().toast(t('{count} pages saved with the sources of {name}', { count: doc.pages.length, name }), { undoable: true });
  return ok;
}

/** "View the dossier" on a Léonore hit: loads the page list, opens the viewer, offers to keep it. */
export function LeonoreButton({ leoId, personId }: { leoId: string; personId: string }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [err, setErr] = useState('');
  const [doc, setDoc] = useState<DocSet | null>(null);
  const [saved, setSaved] = useState(false);
  const open = async () => {
    setState('busy');
    try {
      const d = await leonoreDossier(leoId);
      if (!d.pages.length) { setErr(t('This file has not been digitised.')); setState('error'); return; }
      setDoc(d); setState('idle');
    } catch (e) {
      setErr(!getProxy() ? t('Viewing these files needs the connection relay (Connection settings).') : e instanceof ProviderError ? e.message : String(e));
      setState('error');
    }
  };
  return (
    <>
      <button className="btn sm" onClick={open} disabled={state === 'busy'}>
        {state === 'busy' ? <Loader2 size={14} className="spin" /> : <FileImage size={14} />} {t('View the Legion of Honour file')}
      </button>
      {state === 'error' && <small className="rs-error">{err}</small>}
      {doc && (
        <DocViewer doc={doc} onClose={() => setDoc(null)} actions={() => (
          <button className="btn sm primary" disabled={saved} onClick={() => { if (attachDoc(personId, doc, `leonore:${leoId}`, t)) setSaved(true); }}>
            {saved ? <Check size={14} /> : <Paperclip size={14} />} {saved ? t('Saved') : t('Save with the sources')}
          </button>
        )} />
      )}
    </>
  );
}

/** Thumbnail of a saved source's pages; opens them in the viewer. */
export function SourcePages({ source }: { source: Source }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const images = source.images ?? [];
  if (!images.length) return null;
  const doc: DocSet = { title: source.title, provider: source.provider, url: source.url, pages: images.map((src, i) => ({ src, label: String(i + 1) })) };
  return (
    <>
      <button className="src-pages" onClick={() => setOpen(true)} title={t('View the document')} aria-label={t('View the document ({count} pages)', { count: images.length })}>
        <Resolved src={images[0]} alt="" />
        <span>{images.length > 1 ? t('{count} pages', { count: images.length }) : t('Image')}</span>
      </button>
      {open && <DocViewer doc={doc} onClose={() => setOpen(false)} />}
    </>
  );
}
