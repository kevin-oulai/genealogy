/** Render the current layout as a standalone SVG (and PNG via canvas). */
import type { LayoutResult } from '../layout/layout';
import { fullName, initials, lifespan } from '../model/people';
import type { TreeData } from '../model/types';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const SEX: Record<string, [string, string]> = { M: ['#3c6fa8', '#e4edf7'], F: ['#b0527e', '#f7e6ee'], X: ['#7b6aa8', '#ece8f5'], U: ['#8a8f96', '#eceded'] };

function truncate(s: string, max: number) { return s.length > max ? s.slice(0, max - 1) + '…' : s; }

export function layoutToSvg(tree: TreeData, L: LayoutResult, title?: string): { svg: string; w: number; h: number } {
  const o = L.opts;
  const pad = 40, head = title ? 56 : 0;
  const { minX, minY, maxX, maxY } = L.bounds;
  const w = Math.ceil(maxX - minX + pad * 2), h = Math.ceil(maxY - minY + pad * 2 + head);
  const tx = -minX + pad, ty = -minY + pad + head;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`);
  parts.push(`<rect width="100%" height="100%" fill="#f6f4ef"/>`);
  if (title) parts.push(`<text x="${pad}" y="${pad + 8}" font-size="26" font-weight="700" fill="#1d2125">${esc(title)}</text>`);
  parts.push(`<g transform="translate(${tx},${ty})">`);
  parts.push(`<defs><clipPath id="av"><circle cx="33" cy="${o.cardH / 2}" r="23"/></clipPath></defs>`);
  for (const e of L.edges) parts.push(`<path d="${e.d}" fill="none" stroke="#a39d90" stroke-width="${e.kind === 'partner' ? 2.5 : 2}" stroke-linecap="round"${e.dashed ? ' stroke-dasharray="6 5"' : ''}/>`);
  for (const n of L.nodes.values()) {
    const p = tree.persons[n.id];
    if (!p) continue;
    const [c, soft] = SEX[p.sex] ?? SEX.U;
    const x = n.x - o.cardW / 2, y = n.y;
    parts.push(`<g transform="translate(${x},${y})">`);
    parts.push(`<rect width="${o.cardW}" height="${o.cardH}" rx="12" fill="#fff" stroke="#dcd8ce"/>`);
    parts.push(`<rect x="0" y="12" width="4" height="${o.cardH - 24}" rx="2" fill="${c}"/>`);
    parts.push(`<circle cx="33" cy="${o.cardH / 2}" r="23" fill="${soft}"/>`);
    if (p.photo) parts.push(`<image href="${p.photo}" x="10" y="${o.cardH / 2 - 23}" width="46" height="46" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`);
    else parts.push(`<text x="33" y="${o.cardH / 2 + 5.5}" text-anchor="middle" font-size="16" font-weight="700" fill="${c}">${esc(initials(p))}</text>`);
    const name = fullName(p);
    const span = lifespan(p);
    const place = p.birth?.place?.split(',')[0] ?? '';
    const lines = [truncate(name, 19)];
    if (name.length > 19) lines.splice(0, 1, ...splitName(name));
    let ty2 = o.cardH / 2 - (lines.length + (span ? 1 : 0) + (place ? 1 : 0) - 1) * 8 + 4;
    for (const l of lines) { parts.push(`<text x="66" y="${ty2}" font-size="14" font-weight="650" fill="#1d2125">${esc(l)}</text>`); ty2 += 17; }
    if (span) { parts.push(`<text x="66" y="${ty2}" font-size="12" fill="#5b6168">${esc(span)}</text>`); ty2 += 15; }
    if (place) parts.push(`<text x="66" y="${ty2}" font-size="12" fill="#5b6168">${esc(truncate(place, 20))}</text>`);
    parts.push(`</g>`);
  }
  parts.push(`</g></svg>`);
  return { svg: parts.join(''), w, h };
}

function splitName(n: string): string[] {
  const words = n.split(' ');
  let a = '';
  while (words.length && (a + ' ' + words[0]).trim().length <= 19) a = (a + ' ' + words.shift()).trim();
  return [a || truncate(n, 19), truncate(words.join(' '), 19)].filter(Boolean);
}

export async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const maxSide = 16000;
  const s = Math.min(scale, maxSide / w, maxSide / h);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  const ctx = c.getContext('2d')!;
  ctx.scale(s, s);
  ctx.drawImage(img, 0, 0);
  URL.revokeObjectURL(url);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
}

export function download(name: string, data: Blob | string, type = 'application/octet-stream') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
