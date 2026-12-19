import { useState } from 'react';
import { produce } from 'immer';
import { Check, Sparkles, Upload } from 'lucide-react';
import { createPerson } from '../model/ops';
import { sampleTree } from '../model/sample';
import { emptyTree, type Sex } from '../model/types';
import { useStore } from '../store/store';
import { DraftDate } from './common';
import { LOCALES, useLocale, useT } from '../i18n';

export function Welcome({ onImport, compact }: { onImport: () => void; compact?: boolean }) {
  const newTree = useStore((s) => s.newTree);
  const [given, setGiven] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<Sex>('U');
  const [birth, setBirth] = useState('');
  const t = useT();
  const setLocale = useLocale((s) => s.setLocale);

  const start = async () => {
    const st = useStore.getState();
    if (st.treeId && Object.keys(st.tree.persons).length === 0) {
      st.apply(t('Added first person'), (d) => { d.homeId = createPerson(d, { given, surname, sex, birthDate: birth }); }, { silent: true });
    } else {
      const data = produce(emptyTree(), (d) => { d.homeId = createPerson(d, { given, surname, sex, birthDate: birth }); });
      await newTree(surname ? t('{surname} family', { surname }) : t('My family tree'), data);
    }
    const id = useStore.getState().tree.homeId;
    if (id) useStore.getState().select(id, { center: true });
  };

  return (
    <main className="welcome">
      <div className="welcome-card">
        <section>
          <img src="./favicon.svg" alt="" width={48} height={48} style={{ borderRadius: 12 }} />
          <h1>{t('Your family story, beautifully mapped.')}</h1>
          <p className="lead">{t('Build a family tree in minutes. Start with yourself, then add parents, partners and children with one tap.')}</p>
          <ul className="perks">
            {[
              'Smart layout that handles remarriages, half-siblings and adoptions',
              'Research assistant: finds candidate ancestors in open archives and estimates missing dates',
              'Type dates naturally — “about 1850”, “1850s”, “3 mars 1850”',
              'Relationship calculator: “second cousin once removed” at a click',
              'Private by default: everything stays on your device, works offline',
              'Import and export GEDCOM to move between genealogy apps',
            ].map((k) => <li key={k}><Check size={18} />{t(k)}</li>)}
          </ul>
        </section>
        <form className="start-card" onSubmit={(e) => { e.preventDefault(); start(); }}>
          <h2>{compact ? t('New tree') : t('Start with yourself')}</h2>
          <div className="grid2">
            <label className="field"><span>{t('First name')}</span><input className="input" value={given} onChange={(e) => setGiven(e.target.value)} autoFocus autoComplete="given-name" /></label>
            <label className="field"><span>{t('Surname')}</span><input className="input" value={surname} onChange={(e) => setSurname(e.target.value)} autoComplete="family-name" /></label>
          </div>
          <div className="field">
            <span className="label">{t('Sex')}</span>
            <div className="seg" role="group" aria-label={t('Sex')}>
              {([['M', 'Male'], ['F', 'Female'], ['X', 'Other'], ['U', 'Prefer not to say']] as [Sex, string][]).map(([v, l]) => (
                <button type="button" key={v} aria-pressed={sex === v} onClick={() => setSex(v)}>{t(l)}</button>
              ))}
            </div>
          </div>
          <DraftDate label={t('Born (optional)')} value={birth} onChange={setBirth} />
          <button className="btn primary lg" type="submit" disabled={!given.trim() && !surname.trim()}>{t('Create my tree')}</button>
          <div className="or">{t('or')}</div>
          <div className="alt">
            <button type="button" className="btn" onClick={() => newTree(t('Example: Laurent family'), sampleTree())}><Sparkles size={16} /> {t('Explore an example')}</button>
            <button type="button" className="btn" onClick={onImport}><Upload size={16} /> {t('Import GEDCOM')}</button>
          </div>
          <div className="lang-pick" role="group" aria-label={t('Language')}>
            {LOCALES.map((l) => <button type="button" key={l.id} lang={l.id} aria-pressed={t.locale === l.id} onClick={() => setLocale(l.id)}>{l.name}</button>)}
          </div>
        </form>
      </div>
    </main>
  );
}
