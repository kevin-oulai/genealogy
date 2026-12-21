/**
 * French départements and their archives (archives départementales), which
 * hold the état civil registers of every commune and publish their scans
 * online. Websites come from Wikidata (P856 of each archives service, items
 * of class Q2860456), checked by hand for Rhône and Corsica.
 *
 * Every archives service has its own viewer and none share an API, so the
 * app links to the service's home page and tells the user exactly what to
 * look for (commune, register type, years, decennial tables).
 */
import { fold } from '../text';
import { peekGeo } from '../geo';

export interface Departement { code: string; name: string; archives: string }

/** FranceArchives' list of every archives service that publishes its civil registers online. */
export const ETAT_CIVIL_LIST = 'https://francearchives.gouv.fr/fr/article/38170';

const RAW: [string, string, string][] = [
  ['01', 'Ain', 'https://www.archives.ain.fr/'],
  ['02', 'Aisne', 'https://archives.aisne.fr'],
  ['03', 'Allier', 'http://archives.allier.fr/'],
  ['04', 'Alpes-de-Haute-Provence', 'http://www.archives04.fr/'],
  ['05', 'Hautes-Alpes', 'https://archives.hautes-alpes.fr/'],
  ['06', 'Alpes-Maritimes', 'https://www.archives06.fr'],
  ['07', 'Ardèche', 'http://archives.ardeche.fr'],
  ['08', 'Ardennes', 'http://archives.cg08.fr'],
  ['09', 'Ariège', 'http://archives.ariege.fr/'],
  ['10', 'Aube', 'https://www.archives-aube.fr/'],
  ['11', 'Aude', 'https://archivesdepartementales.aude.fr/'],
  ['12', 'Aveyron', 'http://archives.aveyron.fr'],
  ['13', 'Bouches-du-Rhône', 'http://www.archives13.fr'],
  ['14', 'Calvados', 'https://archives.calvados.fr'],
  ['15', 'Cantal', 'http://archives.cantal.fr/'],
  ['16', 'Charente', 'https://lasource.archives.lacharente.fr/'],
  ['17', 'Charente-Maritime', 'https://archives.charente-maritime.fr'],
  ['18', 'Cher', 'http://www.archives18.fr'],
  ['19', 'Corrèze', 'https://www.archives.correze.fr'],
  ['2A', 'Corse-du-Sud', 'https://www.isula.corsica/patrimoine/Archives-de-Corse_r61.html'],
  ['2B', 'Haute-Corse', 'https://www.isula.corsica/patrimoine/Archives-de-Corse_r61.html'],
  ['21', "Côte-d'Or", 'https://archives.cotedor.fr'],
  ['22', "Côtes-d'Armor", 'http://archives.cotesdarmor.fr'],
  ['23', 'Creuse', 'http://archives.creuse.fr'],
  ['24', 'Dordogne', 'http://archives-num.dordogne.fr'],
  ['25', 'Doubs', 'http://archives.doubs.fr/'],
  ['26', 'Drôme', 'http://archives.ladrome.fr/'],
  ['27', 'Eure', 'http://archives.eure.fr'],
  ['28', 'Eure-et-Loir', 'https://archives28.fr/'],
  ['29', 'Finistère', 'https://archives.finistere.fr'],
  ['30', 'Gard', 'http://archives.gard.fr'],
  ['31', 'Haute-Garonne', 'http://archives.haute-garonne.fr'],
  ['32', 'Gers', 'http://www.archives32.fr/'],
  ['33', 'Gironde', 'http://archives.gironde.fr'],
  ['34', 'Hérault', 'http://archives-pierresvives.herault.fr/'],
  ['35', 'Ille-et-Vilaine', 'http://archives.ille-et-vilaine.fr/'],
  ['36', 'Indre', 'http://www.archives36.fr/'],
  ['37', 'Indre-et-Loire', 'https://archives.touraine.fr'],
  ['38', 'Isère', 'https://archives.isere.fr/'],
  ['39', 'Jura', 'https://archives39.fr/'],
  ['40', 'Landes', 'https://www.archives.landes.fr/'],
  ['41', 'Loir-et-Cher', 'http://www.culture41.fr/Archives-departementales'],
  ['42', 'Loire', 'https://archives.loire.fr/'],
  ['43', 'Haute-Loire', 'http://www.archives43.fr/'],
  ['44', 'Loire-Atlantique', 'http://archives.loire-atlantique.fr'],
  ['45', 'Loiret', 'http://www.archives-loiret.fr'],
  ['46', 'Lot', 'http://archives.lot.fr'],
  ['47', 'Lot-et-Garonne', 'https://archivesdepartementales.lotetgaronne.fr'],
  ['48', 'Lozère', 'http://archives.lozere.fr/'],
  ['49', 'Maine-et-Loire', 'https://archives.maine-et-loire.fr'],
  ['50', 'Manche', 'http://archives.manche.fr/'],
  ['51', 'Marne', 'https://archives.marne.fr/'],
  ['52', 'Haute-Marne', 'https://haute-marne.fr/archives-departementales/'],
  ['53', 'Mayenne', 'https://archives.lamayenne.fr/'],
  ['54', 'Meurthe-et-Moselle', 'https://archives.meurthe-et-moselle.fr/'],
  ['55', 'Meuse', 'http://archives.meuse.fr/'],
  ['56', 'Morbihan', 'https://patrimoines-archives.morbihan.fr'],
  ['57', 'Moselle', 'http://www.archives57.com'],
  ['58', 'Nièvre', 'http://archives.nievre.fr'],
  ['59', 'Nord', 'https://archivesdepartementales.lenord.fr/'],
  ['60', 'Oise', 'http://archives.oise.fr'],
  ['61', 'Orne', 'https://archives.orne.fr/'],
  ['62', 'Pas-de-Calais', 'http://www.archivespasdecalais.fr/'],
  ['63', 'Puy-de-Dôme', 'http://www.archivesdepartementales.puydedome.fr/'],
  ['64', 'Pyrénées-Atlantiques', 'http://archives.le64.fr/'],
  ['65', 'Hautes-Pyrénées', 'http://www.archivesenligne65.fr/'],
  ['66', 'Pyrénées-Orientales', 'http://www.ledepartement66.fr/55-les-archives-departementales.htm'],
  ['67', 'Bas-Rhin', 'https://archives67.alsace.eu'],
  ['68', 'Haut-Rhin', 'https://archives68.alsace.eu/'],
  ['69', 'Rhône', 'https://archives.rhone.fr/'],
  ['70', 'Haute-Saône', 'http://archives.haute-saone.fr'],
  ['71', 'Saône-et-Loire', 'http://www.archives71.fr'],
  ['72', 'Sarthe', 'http://www.archives.sarthe.com/'],
  ['73', 'Savoie', 'https://patrimoines.savoie.fr/'],
  ['74', 'Haute-Savoie', 'http://archives.hautesavoie.fr/'],
  ['75', 'Paris', 'https://archives.paris.fr/'],
  ['76', 'Seine-Maritime', 'http://www.archivesdepartementales76.net'],
  ['77', 'Seine-et-Marne', 'http://archives.seine-et-marne.fr/'],
  ['78', 'Yvelines', 'https://archives.yvelines.fr'],
  ['79', 'Deux-Sèvres', 'https://archives-deux-sevres-vienne.fr/'],
  ['80', 'Somme', 'http://archives.somme.fr'],
  ['81', 'Tarn', 'https://archives.tarn.fr'],
  ['82', 'Tarn-et-Garonne', 'http://www.archives82.fr/'],
  ['83', 'Var', 'https://archives.var.fr'],
  ['84', 'Vaucluse', 'https://archives.vaucluse.fr'],
  ['85', 'Vendée', 'http://archives.vendee.fr'],
  ['86', 'Vienne', 'https://archives-deux-sevres-vienne.fr/'],
  ['87', 'Haute-Vienne', 'http://archives.haute-vienne.fr'],
  ['88', 'Vosges', 'https://archives.vosges.fr/'],
  ['89', 'Yonne', 'https://archives.yonne.fr'],
  ['90', 'Territoire de Belfort', 'https://archives.territoiredebelfort.fr/'],
  ['91', 'Essonne', 'http://archives.essonne.fr/'],
  ['92', 'Hauts-de-Seine', 'http://archives.hauts-de-seine.fr'],
  ['93', 'Seine-Saint-Denis', 'https://archives.seinesaintdenis.fr/'],
  ['94', 'Val-de-Marne', 'http://archives.valdemarne.fr/'],
  ['95', "Val-d'Oise", 'http://archives.valdoise.fr/'],
  ['971', 'Guadeloupe', 'http://www.archivesguadeloupe.fr/'],
  ['972', 'Martinique', 'http://www.patrimoines-martinique.org/'],
  ['973', 'Guyane', 'http://archives.ctguyane.fr'],
  ['974', 'La Réunion', 'http://www.cg974.fr/culture/archives-departementales'],
  ['976', 'Mayotte', 'https://www.mayotte.fr/le-conseil-departemental/institution/services-administratifs/archives'],
];

export const DEPARTEMENTS: Departement[] = RAW.map(([code, name, archives]) => ({ code, name, archives }));
const BY_CODE = new Map(DEPARTEMENTS.map((d) => [d.code, d]));
/** Folded names, longest first so "Haute-Loire" wins over "Loire". */
const BY_NAME = DEPARTEMENTS.map((d) => [fold(d.name).replace(/[-']/g, ' '), d] as const).sort((a, b) => b[0].length - a[0].length);
/** Old names still common in transcriptions. */
const OLD: Record<string, string> = {
  'seine inferieure': '76', 'loire inferieure': '44', 'charente inferieure': '17', 'basses alpes': '04', 'basses pyrenees': '64',
  'cotes du nord': '22', 'seine et oise': '78', 'seine': '75', 'reunion': '974', 'corse': '2A',
};

/** Large communes, so the usual "Lille, France" finds its archives without a geocoder. */
const CITIES: Record<string, string> = Object.fromEntries(`paris 75|marseille 13|lyon 69|toulouse 31|nice 06|nantes 44|strasbourg 67|montpellier 34|bordeaux 33|lille 59|rennes 35|reims 51|le havre 76|saint etienne 42|toulon 83|grenoble 38|dijon 21|angers 49|nimes 30|clermont ferrand 63|le mans 72|aix en provence 13|brest 29|tours 37|amiens 80|limoges 87|metz 57|besancon 25|perpignan 66|orleans 45|rouen 76|caen 14|mulhouse 68|nancy 54|roubaix 59|tourcoing 59|avignon 84|poitiers 86|calais 62|versailles 78|pau 64|la rochelle 17|colmar 68|troyes 10|chartres 28|bayonne 64|cherbourg 50|valenciennes 59|dunkerque 59|boulogne sur mer 62|arras 62|lorient 56|vannes 56|quimper 29|saint brieuc 22|saint malo 35|laval 53|cholet 49|niort 79|angouleme 16|perigueux 24|agen 47|montauban 82|albi 81|rodez 12|cahors 46|tarbes 65|carcassonne 11|beziers 34|ajaccio 2A|bastia 2B|valence 26|chambery 73|annecy 74|bourg en bresse 01|macon 71|chalon sur saone 71|auxerre 89|nevers 58|bourges 18|chateauroux 36|blois 41|evreux 27|beauvais 60|compiegne 60|saint quentin 02|laon 02|soissons 02|charleville mezieres 08|sedan 08|verdun 55|bar le duc 55|epinal 88|belfort 90|vesoul 70|chaumont 52|saint dizier 52|troyes 10|chalons en champagne 51|epernay 51|saint denis 93|montreuil 93|argenteuil 95|boulogne billancourt 92|nanterre 92|creteil 94|vitry sur seine 94|saint nazaire 44|la roche sur yon 85|aurillac 15|le puy en velay 43|mende 48|privas 07|gap 05|digne les bains 04|foix 09|auch 32|mont de marsan 40|tulle 19|gueret 23|moulins 03|vichy 03|montlucon 03|alencon 61|saint lo 50|lons le saunier 39|pontarlier 25`.split('|').map((x) => { const i = x.lastIndexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; }));

/** "Haute-Loire" / "Loire-Inférieure" → its département (exact name only). */
export function departementByName(name?: string): Departement | undefined {
  const n = fold(name ?? '').replace(/[-']/g, ' ').replace(/\s+/g, ' ').trim();
  if (OLD[n]) return BY_CODE.get(OLD[n]);
  return BY_NAME.find(([k]) => k === n)?.[1];
}

export const departementByCode = (code: string) => BY_CODE.get(code.toUpperCase().replace(/^0?(\d)$/, '0$1'));

/**
 * Département of a place string: "(59)" or a postcode, a département name
 * ("Lille, Nord, France"), or the geocoder's answer for the commune.
 */
export function departementOf(place?: string): Departement | undefined {
  if (!place) return undefined;
  const num = /\((\d{2,3}|2[ab])\)/i.exec(place)?.[1] ?? /\b(\d{5})\b/.exec(place)?.[1]?.replace(/^(97\d|\d\d).*/, '$1');
  if (num) { const d = departementByCode(num === '20' ? '2A' : num); if (d) return d; }
  const parts = place.split(/[,(]/).map((s) => fold(s).replace(/[-')]/g, ' ').replace(/\s+/g, ' ').trim());
  // a département named as its own part of the place ("…, Nord, France"); the commune itself (first part) only when alone
  for (const part of parts.slice(parts.length > 1 ? 1 : 0)) {
    if (OLD[part]) return BY_CODE.get(OLD[part]);
    for (const [n, d] of BY_NAME) if (part === n) return d;
  }
  const g = peekGeo(place);
  if (g?.dept) return departementByCode(g.dept);
  if (/^paris\b/.test(parts[0] ?? '')) return BY_CODE.get('75');
  const city = CITIES[parts[0]?.replace(/^(?:st|ste) /, (m) => (m === 'st ' ? 'saint ' : 'sainte ')) ?? ''];
  return city ? BY_CODE.get(city) : undefined;
}
