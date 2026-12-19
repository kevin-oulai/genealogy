import { useState } from 'react';
import { produce } from 'immer';
import { Check, Sparkles, Upload } from 'lucide-react';
import { createPerson } from '../model/ops';
import { sampleTree } from '../model/sample';
import { emptyTree, type Sex } from '../model/types';
import { useStore } from '../store/store';
import { DraftDate } from './common';

export function Welcome({ onImport, compact }: { onImport: () => void; compact?: boolean }) {
  const newTree = useStore((s) => s.newTree);
  const [given, setGiven] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<Sex>('U');
  const [birth, setBirth] = useState('');

  const start = async () => {
    const st = useStore.getState();
    if (st.treeId && Object.keys(st.tree.persons).length === 0) {
      st.apply('Added first person', (t) => { t.homeId = createPerson(t, { given, surname, sex, birthDate: birth }); }, { silent: true });
    } else {
      const data = produce(emptyTree(), (t) => { t.homeId = createPerson(t, { given, surname, sex, birthDate: birth }); });
      await newTree(surname ? `${surname} family` : 'My family tree', data);
    }
    const id = useStore.getState().tree.homeId;
    if (id) useStore.getState().select(id, { center: true });
  };

  return (
    <main className="welcome">
      <div className="welcome-card">
        <section>
          <img src="./favicon.svg" alt="" width={48} height={48} style={{ borderRadius: 12 }} />
          <h1>Your family story, beautifully mapped.</h1>
          <p className="lead">Build a family tree in minutes. Start with yourself, then add parents, partners and children with one tap.</p>
          <ul className="perks">
            {[
              'Smart layout that handles remarriages, half-siblings and adoptions',
              'Type dates naturally — “about 1850”, “1850s”, “3 mars 1850”',
              'Relationship calculator: “second cousin once removed” at a click',
              'Private by default: everything stays on your device, works offline',
              'Import and export GEDCOM to move between genealogy apps',
            ].map((t) => <li key={t}><Check size={18} />{t}</li>)}
          </ul>
        </section>
        <form className="start-card" onSubmit={(e) => { e.preventDefault(); start(); }}>
          <h2>{compact ? 'New tree' : 'Start with yourself'}</h2>
          <div className="grid2">
            <label className="field"><span>First name</span><input className="input" value={given} onChange={(e) => setGiven(e.target.value)} autoFocus autoComplete="given-name" /></label>
            <label className="field"><span>Surname</span><input className="input" value={surname} onChange={(e) => setSurname(e.target.value)} autoComplete="family-name" /></label>
          </div>
          <div className="field">
            <span className="label">Sex</span>
            <div className="seg" role="group" aria-label="Sex">
              {([['M', 'Male'], ['F', 'Female'], ['X', 'Other'], ['U', 'Prefer not to say']] as [Sex, string][]).map(([v, l]) => (
                <button type="button" key={v} aria-pressed={sex === v} onClick={() => setSex(v)}>{l}</button>
              ))}
            </div>
          </div>
          <DraftDate label="Born (optional)" value={birth} onChange={setBirth} />
          <button className="btn primary lg" type="submit" disabled={!given.trim() && !surname.trim()}>Create my tree</button>
          <div className="or">or</div>
          <div className="alt">
            <button type="button" className="btn" onClick={() => newTree('Example: Laurent family', sampleTree())}><Sparkles size={16} /> Explore an example</button>
            <button type="button" className="btn" onClick={onImport}><Upload size={16} /> Import GEDCOM</button>
          </div>
        </form>
      </div>
    </main>
  );
}
