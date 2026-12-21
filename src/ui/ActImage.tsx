/**
 * The image of the act, shown above its transcription: a picture link, a
 * whole register published as IIIF (with a page finder), or photos and
 * screenshots from this device. The page shown is what gets saved with the
 * act's source.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crosshair, Expand, ImagePlus, Loader2, X } from 'lucide-react';
import { useT } from '../i18n';
import { formatDate, normalizeDate } from '../model/dates';
import { ProviderError } from '../research/types';
import { iiifManifest, isManifestUrl, refinePage, saveLocalImage, yearOf, type Anchor, type DocSet } from '../research/documents';
import { DocViewer, PageView } from './DocViewer';

export interface ActImageValue { url?: string; images: string[] }

/** Years a register covers, from its label ("Naissances 1883-1892", "1890"). */
export function registerYears(label: string | undefined): [number, number] | undefined {
  const m = label?.match(/\b(1[5-9]\d\d)(?:\s*[-–à/]\s*(1[5-9]\d\d))?\b/);
  if (!m) return undefined;
  const a = +m[1], b = m[2] ? +m[2] : a;
  return b >= a ? [a, b] : undefined;
}

export function ActImage({ target, onChange }: { target?: string; onChange: (v: ActImageValue) => void }) {
  const t = useT();
  const [link, setLink] = useState('');
  const [doc, setDoc] = useState<DocSet | null>(null);
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [full, setFull] = useState(false);
  const [sought, setSought] = useState(target ?? '');
  const [seen, setSeen] = useState('');
  const [anchors, setAnchors] = useState<Anchor[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const n = doc?.pages.length ?? 0;

  useEffect(() => { if (target && !sought) setSought(target); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!doc) { onChange({ images: [] }); return; }
    const local = doc.pages.every((p) => p.src.startsWith('media:'));
    onChange({ url: doc.url, images: local ? doc.pages.map((p) => p.src) : doc.pages[i] ? [doc.pages[i].src] : [] });
  }, [doc, i]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (u: string) => {
    const url = u.trim();
    if (!/^https?:\/\//i.test(url)) { setErr(t('Paste a web address starting with https://')); return; }
    setErr('');
    if (!isManifestUrl(url)) { setDoc({ title: url.split('/').pop() ?? url, url, pages: [{ src: url }] }); setI(0); return; }
    setBusy(true);
    try {
      const d = await iiifManifest(url);
      if (!d.pages.length) throw new Error(t('This register has no pages.'));
      setDoc(d); setI(0); setAnchors([]);
      // go straight to where the act should be
      const span = registerYears(d.title);
      const ty = yearOf(normalizeDate(sought) ?? sought);
      if (span && ty !== undefined && d.pages.length > 3) setI(refinePage([{ page: 1, t: span[0] }, { page: d.pages.length - 2, t: span[1] + 1 }], ty, d.pages.length) ?? 0);
    } catch (e) {
      setErr(e instanceof ProviderError && e.kind === 'cors' ? t('This archive does not let other websites read its registers. Download the page and add it as a photo instead.') : (e as Error).message);
    }
    setBusy(false);
  };

  const addFiles = async (files: FileList | File[]) => {
    const imgs = [...files].filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    setBusy(true); setErr('');
    try {
      const refs: string[] = [];
      for (const f of imgs) refs.push(await saveLocalImage(f));
      setDoc((d) => {
        const pages = [...(d && d.pages.every((p) => p.src.startsWith('media:')) ? d.pages : []), ...refs.map((src) => ({ src }))];
        return { title: t('Your photos'), pages };
      });
    } catch { setErr(t('This picture could not be read.')); }
    setBusy(false);
  };

  // span of the register, for the page finder: its label, or the year sought
  const ty = yearOf(normalizeDate(sought) ?? '');
  const span = useMemo<[number, number] | undefined>(() => registerYears(doc?.title) ?? (ty !== undefined ? [Math.floor(ty), Math.floor(ty)] : undefined), [doc, ty]);
  const find = (extra: Anchor[] = anchors) => {
    if (ty === undefined || !doc || !span) return;
    const ends = [{ page: 1, t: span[0] }, { page: n - 2, t: span[1] + 1 }];
    const p = refinePage([...ends.filter((e) => !extra.some((a) => a.page === e.page)), ...extra], ty, n);
    if (p !== undefined) setI(p);
  };
  const readHere = () => {
    const ty = yearOf(normalizeDate(seen) ?? '');
    if (ty === undefined) return;
    const next = [...anchors.filter((a) => a.page !== i), { page: i, t: ty }];
    setAnchors(next); setSeen('');
    find(next);
  };

  if (!doc) {
    return (
      <div className="act-image empty" onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); load(link); }}>
          <input className="input" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)}
            placeholder={t('Link to the image, or to the register’s IIIF manifest')} aria-label={t('Link to the image, or to the register’s IIIF manifest')} />
          <button className="btn sm" type="submit" disabled={!link.trim() || busy}>{busy ? <Loader2 size={14} className="spin" /> : null}{t('Show')}</button>
          <button className="btn sm" type="button" onClick={() => file.current?.click()}><ImagePlus size={14} /> {t('Add a photo')}</button>
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
        </form>
        <small className="muted">{t('See the act while you type it. Screenshots can be pasted here (Ctrl+V); they stay on this device.')}</small>
        {err && <small className="rs-error">{err}</small>}
      </div>
    );
  }

  return (
    <div className="act-image" onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}>
      <PageView page={doc.pages[i]} alt={t('Image of the act')} toolbar={
        <>
          {n > 1 && (
            <span className="pv-pages">
              <button className="icon-btn sm" disabled={i === 0} onClick={() => setI(i - 1)} aria-label={t('Previous page')}><ChevronLeft size={16} /></button>
              <span>{i + 1} / {n}</span>
              <button className="icon-btn sm" disabled={i >= n - 1} onClick={() => setI(i + 1)} aria-label={t('Next page')}><ChevronRight size={16} /></button>
            </span>
          )}
          <span className="spacer" />
          <button className="icon-btn sm" onClick={() => setFull(true)} aria-label={t('Full screen')} title={t('Full screen')}><Expand size={16} /></button>
          <button className="icon-btn sm" onClick={() => { setDoc(null); setAnchors([]); setLink(''); }} aria-label={t('Remove the image')} title={t('Remove the image')}><X size={16} /></button>
        </>
      } />
      {n > 3 && (
        <div className="page-finder">
          <label>{t('Looking for')} <input className="input" value={sought} onChange={(e) => setSought(e.target.value)} placeholder={t('date of the act')} /></label>
          <button className="btn sm" onClick={() => find()} disabled={!span || ty === undefined}><Crosshair size={14} /> {t('Go to its page')}</button>
          <form onSubmit={(e) => { e.preventDefault(); readHere(); }}>
            <label>{t('Date on this page')} <input className="input" value={seen} onChange={(e) => setSeen(e.target.value)} placeholder={t('e.g. 3 March 1891')} /></label>
            <button className="btn sm" type="submit" disabled={!seen.trim()}>{t('Refine')}</button>
          </form>
          {anchors.length > 0 && <small className="muted">{t('Pages read')}: {[...anchors].sort((a, b) => a.page - b.page).map((a) => `p. ${a.page + 1}`).join(', ')}</small>}
          {span && <small className="muted">{t('Register {from}–{to}', { from: span[0], to: span[1] })}{sought && normalizeDate(sought) ? ` · ${formatDate(normalizeDate(sought))}` : ''}</small>}
        </div>
      )}
      {busy && <small className="muted"><Loader2 size={13} className="spin" /> {t('Saving the picture…')}</small>}
      {err && <small className="rs-error">{err}</small>}
      {full && <DocViewer doc={doc} start={i} onClose={() => setFull(false)} />}
    </div>
  );
}
