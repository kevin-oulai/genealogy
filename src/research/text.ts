/** Accent- and case-insensitive form used by every comparison. */
export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
