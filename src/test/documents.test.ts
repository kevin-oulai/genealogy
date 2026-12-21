import { afterEach, describe, expect, it, vi } from 'vitest';
import { estimatePage, iiifLabel, iiifManifest, iiifPages, isImageUrl, isManifestUrl, leonoreDossier, leonoreId, leonorePages, refinePage, yearOf } from '../research/documents';
import { registerYears } from '../ui/ActImage';
import { exportGedcom, importGedcom } from '../io/gedcom';
import { emptyTree } from '../model/types';
import { setProxy } from '../research/net';
import notice from './fixtures/leonore-notice.json';

afterEach(() => { vi.unstubAllGlobals(); setProxy(''); });

// Minimal manifests in the shapes the IIIF Presentation API 2.1 and 3.0 specify.
const v2 = {
  '@context': 'http://iiif.io/api/presentation/2/context.json', '@id': 'https://archives.example/iiif/reg-12/manifest', '@type': 'sc:Manifest',
  label: 'Lille, naissances 1890',
  sequences: [{ canvases: [1, 2, 3].map((n) => ({
    '@id': `https://archives.example/iiif/reg-12/canvas/${n}`, label: `f. ${n}`,
    images: [{ resource: { '@id': `https://archives.example/img/${n}.jpg`, service: { '@id': `https://archives.example/iiif/img${n}` } } }],
  })) }],
};
const v3 = {
  '@context': 'http://iiif.io/api/presentation/3/context.json', id: 'https://archives.example/m3', type: 'Manifest',
  label: { fr: ['Registre des décès 1883-1892'] },
  items: [1, 2].map((n) => ({
    id: `https://archives.example/c/${n}`, type: 'Canvas', label: { none: [`${n}`] },
    items: [{ type: 'AnnotationPage', items: [{ type: 'Annotation', body: { id: `https://archives.example/full/${n}.jpg`, type: 'Image', service: [{ id: `https://archives.example/iiif3/p${n}/`, type: 'ImageService3' }] } }] }],
  })),
};
const plain = { '@id': 'https://x/m', label: [{ '@value': 'Sans service' }], sequences: [{ canvases: [{ label: 'p', images: [{ resource: { '@id': 'https://x/only.jpg' } }] }] }] };

describe('IIIF', () => {
  it('reads version 2 manifests through the image service', () => {
    const d = iiifPages(v2);
    expect(d.title).toBe('Lille, naissances 1890');
    expect(d.url).toBe('https://archives.example/iiif/reg-12/manifest');
    expect(d.pages).toHaveLength(3);
    expect(d.pages[0]).toEqual({ src: 'https://archives.example/iiif/img1/full/!2400,2400/0/default.jpg', thumb: 'https://archives.example/iiif/img1/full/!240,240/0/default.jpg', label: 'f. 1' });
  });

  it('reads version 3 manifests and language maps', () => {
    const d = iiifPages(v3);
    expect(d.title).toBe('Registre des décès 1883-1892');
    expect(d.pages.map((p) => p.src)).toEqual(['https://archives.example/iiif3/p1/full/!2400,2400/0/default.jpg', 'https://archives.example/iiif3/p2/full/!2400,2400/0/default.jpg']);
    expect(d.pages[1].label).toBe('2');
  });

  it('falls back to the picture itself without an image service', () => {
    const d = iiifPages(plain);
    expect(d.title).toBe('Sans service');
    expect(d.pages[0].src).toBe('https://x/only.jpg');
    expect(iiifLabel({ en: ['A'] })).toBe('A');
  });

  it('fetches a manifest', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(v3), { status: 200 }));
    const d = await iiifManifest('https://archives.example/m3-fetched');
    expect(d.pages).toHaveLength(2);
  });

  it('tells manifests from pictures', () => {
    expect(isManifestUrl('https://gallica.bnf.fr/iiif/ark:/12148/btv1b1/manifest.json')).toBe(true);
    expect(isManifestUrl('https://archives.example/iiif/reg-12/manifest')).toBe(true);
    expect(isManifestUrl('https://archives.example/img/1.jpg')).toBe(false);
    expect(isImageUrl('https://archives.example/img/1.JPG?x=1')).toBe(true);
    expect(isImageUrl('https://a/iiif/p1/full/max/0/default.jpg')).toBe(true);
  });
});

describe('Finding the page of an act in a register', () => {
  it('starts as far into the register as the date is into its period', () => {
    // a one-year register of 200 pages: 1 July is about half-way
    expect(estimatePage(200, 1890, 1890, '1 JUL 1890')).toBeCloseTo(99, -1);
    expect(estimatePage(200, 1890, 1890, '2 JAN 1890')).toBeLessThanOrEqual(2);
    expect(estimatePage(2, 1890, 1890, '1 JUL 1890')).toBeUndefined();
  });

  it('narrows down with each date read on a page (interpolation search)', () => {
    const n = 400;
    const target = yearOf('22 NOV 1890')!;
    const ends = [{ page: 1, t: 1890 }, { page: n - 2, t: 1891 }];
    const first = refinePage(ends, target, n)!;
    expect(first).toBeGreaterThan(340);
    // the user reads 3 December 1890 there: the act is a little earlier
    const second = refinePage([...ends, { page: first, t: yearOf('3 DEC 1890')! }], target, n)!;
    expect(second).toBeLessThan(first);
    expect(second).toBeGreaterThan(first - 30);
    // reading a date before it moves forward again, between the two readings
    const third = refinePage([...ends, { page: first, t: yearOf('3 DEC 1890')! }, { page: second, t: yearOf('10 NOV 1890')! }], target, n)!;
    expect(third).toBeGreaterThan(second);
    expect(third).toBeLessThan(first);
  });

  it('copes with a date outside what was read, and with nothing read', () => {
    expect(refinePage([], 1890.5, 100)).toBeUndefined();
    expect(refinePage([{ page: 10, t: 1891 }], 1890.5, 100)).toBe(10);
    expect(refinePage([{ page: 10, t: 1890 }, { page: 50, t: 1890.2 }], 1890.9, 100)).toBe(50);
  });

  it('reads the years of a register from its label', () => {
    expect(registerYears('Naissances 1883-1892')).toEqual([1883, 1892]);
    expect(registerYears('Lille, naissances 1890')).toEqual([1890, 1890]);
    expect(registerYears('Registre')).toBeUndefined();
  });
});

describe('Léonore', () => {
  it('recognises Léonore hits', () => {
    expect(leonoreId('leonore:102853')).toBe('102853');
    expect(leonoreId('frdata:leonore:7')).toBe('7');
    expect(leonoreId('mpf-var:1')).toBeUndefined();
  });

  it('turns a notice into pages and facts', () => {
    const d = leonorePages(notice.data, '102853');
    expect(d.title).toBe('Charles André Joseph Marie de Gaulle');
    expect(d.url).toBe('https://www.leonore.archives-nationales.culture.gouv.fr/ui/notice/102853');
    expect(d.pages[0].src).toBe('https://www.leonore.archives-nationales.culture.gouv.fr/archives-images/LH280/FRDAFAN83_OC18V001_L.jpg');
    const f = Object.fromEntries(d.facts!.map((x) => [x.label, x.value]));
    expect(f.Birth).toBe('22 NOV 1890');
    expect(f.Death).toBe('9 NOV 1970');
    expect(f['Place of death']).toBe('Colombey-les-Deux-Églises');
    expect(f.Birthplace).toBe('Lille, Nord, France');
    expect(f.Reference).toBe('C/0/18');
  });

  it('asks the relay for the notice', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(String(u)); return new Response(JSON.stringify(notice), { status: 200 }); });
    setProxy('https://relay.example/functions/v1/cors-proxy');
    const d = await leonoreDossier('102853');
    expect(calls[0]).toBe('https://relay.example/functions/v1/cors-proxy?url=' + encodeURIComponent('https://www.leonore.archives-nationales.culture.gouv.fr/api/v1/notice?id=102853'));
    expect(d.pages).toHaveLength(3);
  });
});

describe('Images of sources in GEDCOM', () => {
  it('exports web images as multimedia links and reads them back; device photos stay local', () => {
    const t = emptyTree();
    t.persons.p1 = { id: 'p1', given: 'Charles', surname: 'de Gaulle', sex: 'M', sources: [{ title: 'Dossier Léonore', url: 'https://l/ui/notice/1', images: ['https://l/a.jpg', 'https://l/b.png', 'media:abc'] }] };
    const ged = exportGedcom(t);
    expect(ged).toContain('2 OBJE\n3 FILE https://l/a.jpg\n4 FORM jpg');
    expect(ged).toContain('3 FILE https://l/b.png\n4 FORM png');
    expect(ged).not.toContain('media:abc');
    const back = Object.values(importGedcom(ged).tree.persons)[0];
    expect(back.sources?.[0].images).toEqual(['https://l/a.jpg', 'https://l/b.png']);
  });
});
