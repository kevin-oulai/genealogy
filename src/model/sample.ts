import { produce } from 'immer';
import { addChild, addParents, addPartner, createPerson, addSibling } from './ops';
import { emptyTree, type TreeData } from './types';

/** A fictional four-generation family demonstrating remarriage, half-siblings and adoption. */
export function sampleTree(): TreeData {
  return produce(emptyTree(), (t) => {
    const me = createPerson(t, { given: 'Camille', surname: 'Laurent', sex: 'F', birthDate: '1992-04-12', birthPlace: 'Lyon, France' });
    t.homeId = me;
    const [dad, mom] = addParents(t, me,
      { create: { given: 'Julien', surname: 'Laurent', sex: 'M', birthDate: '1961', birthPlace: 'Lyon, France' } },
      { create: { given: 'Amara', surname: 'Diallo', sex: 'F', birthDate: 'abt 1964', birthPlace: 'Dakar, Senegal' } });
    addSibling(t, me, { create: { given: 'Hugo', surname: 'Laurent', sex: 'M', birthDate: '1995' } });
    addSibling(t, me, { create: { given: 'Inès', surname: 'Laurent', sex: 'F', birthDate: '1989' } });
    const [gf, gm] = addParents(t, dad,
      { create: { given: 'Henri', surname: 'Laurent', sex: 'M', birthDate: '1930', deathDate: '2008', birthPlace: 'Annecy, France' } },
      { create: { given: 'Odette', surname: 'Marchand', sex: 'F', birthDate: '1934', deathDate: '2019' } });
    const sylvie = addSibling(t, dad, { create: { given: 'Sylvie', surname: 'Laurent', sex: 'F', birthDate: '1958' } });
    addParents(t, gf,
      { create: { given: 'Louis', surname: 'Laurent', sex: 'M', birthDate: 'bef 1905', deathDate: '1971' } },
      { create: { given: 'Marguerite', surname: 'Roux', sex: 'F', birthDate: '1907', deathDate: '1990' } });
    addParents(t, gm,
      { create: { given: 'Paul', surname: 'Marchand', sex: 'M', birthDate: '1902', deathDate: '1944' } },
      { create: { given: 'Jeanne', surname: 'Petit', sex: 'F', birthDate: '1909', deathDate: '1999' } });
    addParents(t, mom,
      { create: { given: 'Moussa', surname: 'Diallo', sex: 'M', birthDate: '1938', deathDate: '2015', birthPlace: 'Thiès, Senegal' } },
      { create: { given: 'Fatou', surname: 'Ndiaye', sex: 'F', birthDate: '1941' } });
    addSibling(t, mom, { create: { given: 'Ibrahima', surname: 'Diallo', sex: 'M', birthDate: '1967' } });
    // Dad remarried: half-sibling
    const { familyId: fam2 } = addPartner(t, dad, { create: { given: 'Claire', surname: 'Bernard', sex: 'F', birthDate: '1970' } });
    addChild(t, dad, fam2, { create: { given: 'Léo', surname: 'Laurent', sex: 'M', birthDate: '2005' } });
    // Camille's own family, with an adopted child
    const { familyId: f3 } = addPartner(t, me, { create: { given: 'Thomas', surname: 'Moreau', sex: 'M', birthDate: '1990' } }, 'married');
    t.families[f3].marriage = { date: '14 JUN 2018', place: 'Annecy, France' };
    addChild(t, me, f3, { create: { given: 'Lina', surname: 'Moreau', sex: 'F', birthDate: '2019' } });
    addChild(t, me, f3, { create: { given: 'Noah', surname: 'Moreau', sex: 'M', birthDate: '2021' } }, 'adopted');
    // Cousins
    const { familyId: f4 } = addPartner(t, sylvie, { create: { given: 'Marc', surname: 'Fontaine', sex: 'M', birthDate: '1955' } });
    addChild(t, sylvie, f4, { create: { given: 'Chloé', surname: 'Fontaine', sex: 'F', birthDate: '1984' } });
    addChild(t, sylvie, f4, { create: { given: 'Antoine', surname: 'Fontaine', sex: 'M', birthDate: '1987' } });
  });
}
