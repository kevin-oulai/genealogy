/**
 * Given names common in French registers (17th–20th c.), folded, with their
 * usual sex. Used to split "Henri Charles Alexandre de Gaulle" into given
 * names and surname when the transcription does not write the surname in
 * capitals, and to infer the sex of witnesses and declarants.
 */
const MALE = `jean pierre louis joseph francois jacques charles antoine nicolas michel claude henri andre paul rene etienne guillaume
georges jules auguste alexandre alexis adolphe albert alfred alphonse ambroise amedee anatole armand arsene arthur augustin
barthelemy baptiste benoit bernard blaise camille casimir celestin cesar christophe clement constant cyprien damien denis desire
dominique edmond edouard eloi emile emmanuel ernest eugene felix ferdinand fernand firmin florent francis frederic gabriel gaston
gerard germain gilbert gilles gregoire gustave hector hilaire hippolyte honore hubert hugues ignace isidore jacob jean-baptiste
jean-marie jean-pierre jean-louis jerome joachim julien jules justin lambert laurent leon leonard leopold lucien marcel marc
martin mathieu mathurin maurice maxime narcisse noel octave olivier pascal patrice philippe prosper raoul raymond remi robert
roger romain sebastien simon stanislas sylvain theodore theophile thomas timothee urbain valentin victor vincent xavier yves
zacharie aime abel achille adrien aristide augustin basile bruno charlemagne cyrille daniel david emilien eugene fabien felicien
fortune gaspard gervais guy hyacinthe jean-claude jean-francois jean-jacques jean-joseph julien leger lucas ludovic marius
maximilien medard modeste nestor norbert onesime pacome pierre-paul placide quentin rodolphe sauveur severin sulpice sylvestre
theodule toussaint tristan ulysse valery yvon jean-charles guy-marie philibert benjamin elie emeric eusebe evariste fulbert
gatien hilarion jeremie josue just leonce lie lin mederic narcisse odilon pamphile prudent roch sigisbert sosthene apollinaire
anselme alain andre-marie bertrand clovis didier eric francis gerald gilbert gratien herve jacky jose leandre lionel loic
marcellin mathias max nicolas-joseph olivier pascal patrick roland serge thierry yann`;
const FEMALE = `marie jeanne anne marguerite catherine francoise louise madeleine elisabeth elise marthe genevieve jacqueline therese
josephine julie rose victoire adelaide adele agathe agnes albertine alexandrine alice alphonsine amelie angele angelique antoinette
appoline augustine aurelie berthe blanche camille caroline cecile celestine celine charlotte claire clarisse claudine clementine
constance delphine denise desiree dorothee eleonore emilie emma ernestine estelle eugenie euphrasie eulalie felicite fernande
florentine flore gabrielle germaine hélène helene henriette hortense irma isabelle josephe judith juliette justine laure leonie
lucie lucienne mathilde melanie modeste monique nathalie octavie pauline perrine philomene reine rosalie sophie suzanne sylvie
valentine veronique victorine virginie yvonne zoe aimee anastasie anais annette apolline armande bernadette brigitte celina
clotilde colette constantine edmee elodie emilienne esther eva fanny felicie gertrude hermine honorine ida ines jeannette
josette juliane leontine leocadie lea lydie mariane marianne marie-anne marie-louise marie-jeanne marie-therese marie-josephe
marie-madeleine marie-francoise mariette martine maximilienne nicole odile olympe pelagie prudence rosine scholastique seraphine
simone solange stephanie thereze ursule valerie zelie ange-marie barbe benedicte edwige elise francine gilberte huguette
jeanine josette lucile marcelle mireille paulette raymonde renee simone yolande odette denise georgette marcelline andree
leonce-marie alexandrina amandine apolonie eugenia gracieuse honorine jeanne-marie louisa marie-rose rosalie seconde`;

const sex = new Map<string, 'M' | 'F'>();
for (const w of MALE.split(/\s+/)) if (w) sex.set(w, 'M');
for (const w of FEMALE.split(/\s+/)) if (w) sex.set(w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), 'F');

const f = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/’/g, "'");

/** Is this token a known given name (compound names: every part known)? */
export function isGiven(token: string): boolean {
  const t = f(token);
  if (sex.has(t)) return true;
  const parts = t.split('-');
  return parts.length > 1 && parts.every((p) => sex.has(p));
}

/** Usual sex of a given-name string (its first name decides: "Jean Marie" is a man). */
export function sexOfGiven(given: string): 'M' | 'F' | undefined {
  const first = f(given).split(/\s+/)[0] ?? '';
  return sex.get(first) ?? sex.get(first.split('-')[0]);
}
