// Les contrats de la carte restent vérifiables sans carte WebGL, serveur ni réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actualiserEssais, baseProjet, cleNotes, comptesReference, criteres, critereConcurrence, distanceM, duree, evaluerPoints, exporterCsv, histoireLocal, libelleLocal, lienAnnonces, modeProjet, nomCsv, nombreCsv, normaliserOpportunite, parametresAnalyse, parametresNotes, parametresProjet, parametresSuggestions, pointFragment, pourcent, quand, requeteProjet, texteCsv, tranquillite, trierAdresses, trierEssais, zoneConcurrence } from "../src/app/logique.js";
import { comparables, evaluationSelection, lieuDe, voisinsDe } from "../src/app/selecteurs.js";
import { ressort, vif } from "../src/app/mouvement.js";
import { spring } from "motion";

const projet = (extra = {}) => ({ id: "p", ville: "68224", nom: "Recherche Mulhouse", concept: "passage", cuisine: "", rayon: 1000, ecart: 800, n: 5, reseau: [], adresses: [], ...extra });
const point = (id, extra = {}) => ({ id, lat: 48, lon: 7, libelle: id, statut: "a_etudier", note: "", ...extra });
const differee = () => { let resolve; const promise = new Promise((ok) => { resolve = ok; }); return { promise, resolve }; };

test("les ressorts gardent leur amortissement et se terminent en moins d'une demi-seconde", () => {
  for (const options of [ressort, vif]) {
    const animation = spring({ ...options, keyframes: [0, 1], duration: options.duration * 1000 });
    assert.equal(animation.next(500).done, true); assert.equal(animation.next(500).value, 1);
    assert.ok(options.bounce >= 0 && options.bounce < 1); assert.equal(options.stiffness, undefined);
  }
});

test("les paramètres restaurants omettent les filtres vides et les métadonnées du réseau", () => {
  assert.deepEqual(parametresAnalyse(projet(), new Set()), { rayon: 1000, concept: "passage", reseau: [] });
  assert.deepEqual(parametresAnalyse(projet({ cuisine: "pizza", reseau: [point("r")] }), new Set(["restaurant"])), { type: ["restaurant"], cuisine: ["pizza"], rayon: 1000, concept: "passage", reseau: [{ lat: 48, lon: 7 }] });
});
test("les lots de 50 points conservent les paramètres du début pendant un changement", async () => {
  const p = projet(), types = new Set(["restaurant"]), attente = differee(), demandes = [];
  const calcul = evaluerPoints(async (url, methode, donnees) => {
    demandes.push({ url, methode, donnees });
    return demandes.length === 1 ? attente.promise : { points: [{ percentile: 20 }] };
  }, p, types, Array.from({ length: 51 }, (_, i) => point(String(i))));
  p.concept = "quartier"; p.rayon = 2000; types.clear(); attente.resolve({ points: Array(50).fill({ percentile: 80 }) });
  const resultats = await calcul;
  assert.equal(resultats.length, 51); assert.equal(resultats[50].percentile, 20);
  assert.equal(demandes.length, 2); assert.equal(demandes[0].url, "/api/villes/68224/evaluer"); assert.equal(demandes[0].methode, "POST");
  assert.equal(demandes[0].donnees.points.length, 50); assert.equal(demandes[1].donnees.points.length, 1);
  assert.equal(demandes[1].donnees.concept, "passage"); assert.equal(demandes[1].donnees.rayon, 1000); assert.deepEqual(demandes[1].donnees.type, ["restaurant"]);
});
test("le mode projet passe par opportunites/evaluer et normalise les notes", async () => {
  const p = projet({ activite: "boulangerie", cuisine: " french, pizza, ", clientele: ["familles"], gamme: "bas", lieu: "quartier" }), demandes = [];
  const ev = await evaluerPoints(async (...args) => { demandes.push(args); return { points: [{ note: 97, plus_proche: 321 }] }; }, p, new Set(), [point("a")]);
  assert.equal(demandes[0][0], "/api/villes/68224/opportunites/evaluer");
  assert.deepEqual(demandes[0][2], { points: [{ lat: 48, lon: 7 }], activite: "boulangerie", cuisine: ["french", "pizza"], clientele: ["familles"], gamme: "bas", lieu: "quartier" });
  assert.equal(ev[0].percentile, 97); assert.equal(ev[0].rayon_vide, 321);
  assert.equal(normaliserOpportunite({ note: 1 }).rayon_vide, null);
});
test("un échec de lot remonte au parcours qui l'affiche", async () => {
  await assert.rejects(evaluerPoints(async () => { throw new Error("Indisponible"); }, projet(), new Set(), [point("a")]), /Indisponible/);
});
test("le profil d'activité utilise des paramètres répétés, sans réglages restaurants", () => {
  const p = projet({ activite: "restaurant", cuisine: "french,pizza", clientele: ["familles", "actifs"], gamme: "haut", lieu: "passage" });
  const q = requeteProjet(p);
  assert.deepEqual(q.getAll("cuisine"), ["french", "pizza"]); assert.deepEqual(q.getAll("clientele"), ["familles", "actifs"]);
  assert.equal(q.get("gamme"), "haut"); assert.equal(q.get("lieu"), "passage"); assert.equal(q.has("concept"), false);
  assert.deepEqual(parametresProjet(projet({ activite: "coiffeur" })), { activite: "coiffeur", cuisine: [], clientele: [], gamme: "", lieu: "" });
});
test("notes et suggestions gardent les mêmes paramètres, l'écart ne change que les suggestions", () => {
  const p = projet({ cuisine: "pizza", reseau: [point("r")] }), types = new Set(["restaurant", "cafe"]), notes = parametresNotes(p, types), suggestions = parametresSuggestions(p, types);
  assert.deepEqual(notes.getAll("type"), ["restaurant", "cafe"]); assert.deepEqual(notes.getAll("reseau"), ["48,7"]);
  assert.equal(notes.has("n"), false); assert.equal(notes.has("ecart"), false);
  assert.equal(suggestions.get("n"), "5"); assert.equal(suggestions.get("ecart"), "800");
  for (const [k, v] of notes) assert.ok(suggestions.getAll(k).includes(v));
  assert.equal(parametresNotes(projet({ rayon: null }), types).get("rayon"), "aucun");
});
test("les clés de cache séparent ville, activité, concept, cuisine et réseau", () => {
  const p = projet(), cle = (p) => cleNotes(p, modeProjet(p) ? requeteProjet(p) : parametresNotes(p, new Set()));
  const cles = [p, projet({ ville: "33063" }), projet({ activite: "bakery" }), projet({ concept: "quartier" }), projet({ cuisine: "pizza" }), projet({ reseau: [point("r")] })].map(cle);
  assert.equal(new Set(cles).size, cles.length); assert.match(cles[0], /^notes:68224\?/); assert.match(cles[2], /^projet:68224\?/);
  assert.equal(cle(projet({ ecart: 1200, n: 10 })), cle(p));
});
test("le fragment point décode l'adresse et refuse les coordonnées hors limites", () => {
  assert.deepEqual(pointFragment("#point=48,7,Rue%20de%20l%27%C3%89cole"), { lat: 48, lon: 7, libelle: "Rue de l'École" });
  assert.deepEqual(pointFragment("#point=-90,-180"), { lat: -90, lon: -180, libelle: null });
  assert.equal(pointFragment("#point=91,7"), null); assert.equal(pointFragment("#point=48,181"), null);
  assert.equal(pointFragment("#point=4.8.1,7"), null); assert.equal(pointFragment("#adresse=a"), null);
  assert.deepEqual(pointFragment("#point=48,7,%non"), { lat: 48, lon: 7, libelle: null });
});
test("le temps de chargement passe en minutes", () => { assert.equal(duree(1499), "1 s"); assert.equal(duree(62000), "1 min 02 s"); });
test("les distances et les voisins excluent le lieu lui-même et se trient", () => {
  assert.equal(distanceM(48, 7, 48, 7), 0); assert.ok(Math.abs(distanceM(48, 7, 48.001, 7) - 110.574) < 0.001);
  const a = point("a"), b = point("b", { lat: 48.001 }), c = point("c", { lat: 48.003 }), d = point("d", { lat: 49 });
  const s = { projet: projet(), ville: { concurrents: [c, a, d, b] }, types: new Set() };
  assert.deepEqual(voisinsDe(lieuDe(a, "resto"), s).map((x) => x.c.id), ["b", "c"]);
});
test("la zone des concurrents vient du profil pour une activité décrite", () => {
  assert.equal(zoneConcurrence(null), 500); assert.equal(zoneConcurrence(projet({ rayon_concurrence: 1200 })), 1200);
  assert.equal(zoneConcurrence(projet({ activite: "coiffeur", rayon_concurrence: 1200 }), { profil: { rayon: 400 } }), 400);
});
test("les concurrents et les épiceries restent séparés, le mode projet prend ses rivaux", () => {
  const a = point("a", { amenity: "restaurant", cuisines: ["pizza"] }), b = point("b", { amenity: "cafe" }), epicerie = point("e");
  const s = { projet: projet({ cuisine: "pizza" }), types: new Set(["restaurant"]), ville: { concurrents: [a, b], epiceries: [epicerie] } };
  assert.deepEqual(comparables(s), [a]); assert.deepEqual(voisinsDe(lieuDe(point("autre"), "epicerie"), s).map((x) => x.genre), ["epicerie"]);
  s.projet.activite = "coiffeur"; s.opportunites = { concurrents: [b] };
  assert.deepEqual(comparables(s), [b]); assert.equal(voisinsDe(lieuDe(a, "rival"), s)[0].genre, "rival");
});
test("le comptage de référence ignore les carreaux vides", () => {
  const carreau = (habitants) => ({ properties: { habitants }, geometry: { coordinates: [[[6.999, 47.999], [7.001, 47.999], [7.001, 48.001], [6.999, 48.001], [6.999, 47.999]]] } });
  assert.deepEqual(comptesReference({ features: [carreau(10), carreau(0)] }, [point("a"), point("loin", { lat: 49 })], 500), [1]);
  assert.deepEqual(comptesReference({ features: [] }, [], 500), []);
  assert.equal(tranquillite(2, []), 50); assert.equal(tranquillite(2, [1, 2, 3, 3]), 62.5);
});
test("les critères disent les atouts, la concurrence et la cannibalisation", () => {
  const ev = { lat: 48, lon: 7, percentile_passage: 90, percentile_quartier: 10, population_nette: 0, cannibalisation: 3, rayon_vide: 50 };
  const concurrence = critereConcurrence(ev, [point("a")], 500, [0, 1, 2]);
  assert.equal(concurrence.valeur, "1 concurrent"); assert.match(concurrence.texte, /500 m, le plus proche à 50 m/);
  assert.equal(criteres(ev, "passage", concurrence)[0].cle, "passage");
  assert.equal(criteres(ev, "quartier", concurrence)[0].cle, "quartier");
  assert.match(criteres(ev, "quartier", concurrence)[0].texte, /déjà un restaurant/);
  assert.match(criteres(ev, "quartier", concurrence).at(-1).titre, /vous-même/);
  assert.equal(criteres({ raisons: [{ genre: "moins", titre: "Test" }] })[0].icone, "WarningCircle");
});
test("les dates libres OSM invalides ne bloquent pas les locaux", () => {
  assert.equal(quand("inconnue"), ""); assert.match(histoireLocal({ ancien: "restaurant", depuis: "inconnue" }), /OpenStreetMap/);
  assert.match(histoireLocal({ source: "sirene", ancien: "bakery", depuis: "2025-05-01" }), /Boulangerie : fermeture déclarée en mai 2025/);
  assert.equal(libelleLocal({ nom: "Chez Luc" }), "Ex-Chez Luc"); assert.equal(libelleLocal({}), "Local vide");
});
test("les adresses écartées passent après les autres même avec une meilleure note", () => {
  const adresses = [point("sans"), point("ecartee", { statut: "ecarte" }), point("bonne")], ev = new Map([["ecartee", { percentile: 99 }], ["bonne", { percentile: 80 }]]);
  assert.deepEqual(trierAdresses(adresses, ev).map((a) => a.id), ["bonne", "sans", "ecartee"]);
  assert.equal(adresses[0].id, "sans");
  assert.deepEqual(trierEssais([{ percentile: null }, { percentile: 0 }, { percentile: 90 }]).map((e) => e.percentile), [90, 0, null]);
});
test("une ancienne réponse d'essai ne remplace pas un calcul récent ou une suppression", () => {
  const ancien = { ...point("a"), numero: 1, percentile: null }, recent = { ...ancien, numero: 2, percentile: 90 };
  assert.deepEqual(actualiserEssais([recent], [ancien], [1], [{ percentile: 10 }], 2), [recent]);
  assert.deepEqual(actualiserEssais([], [ancien], [1], [{ percentile: 10 }], 2), []);
  assert.equal(actualiserEssais([recent], [ancien], [1], [], 2, "ancienne erreur")[0].erreur, undefined);
});
test("le recalcul en échec termine les essais sans note, sans perdre les notes déjà connues", () => {
  const a = { ...point("a"), numero: 2, percentile: null }, b = { ...point("b"), numero: 2, percentile: 80 };
  const r = actualiserEssais([a, b], [a, b], [2, 2], [], 2, "échec récent");
  assert.equal(r[0].erreur, "échec récent"); assert.equal(r[1].erreur, undefined); assert.equal(r[1].percentile, 80);
});
test("un essai recalculé conserve son libellé arrivé entre-temps et ses coordonnées", () => {
  const a = { ...point("a", { libelle: "Adresse trouvée", info: "Local vide" }), numero: 2 };
  const r = actualiserEssais([a], [point("a")], [2], [{ percentile: 90, lat: 0, lon: 0 }], 4)[0];
  assert.equal(r.libelle, "Adresse trouvée"); assert.equal(r.lat, 48); assert.equal(r.info, "Local vide"); assert.equal(r.version, 4); assert.equal(r.erreur, null);
});
test("la sélection d'adresse place l'évaluation aux coordonnées de l'adresse", () => {
  const s = { projet: projet({ adresses: [point("a")] }), evaluations: new Map([["a", { percentile: 80 }]]), selection: { genre: "adresse", cle: "a" } };
  assert.deepEqual(evaluationSelection(s), { percentile: 80, lat: 48, lon: 7 });
  assert.equal(evaluationSelection({ ...s, selection: null }), null);
});
test("CSV : toutes les amorces de formules sont neutralisées, les textes cités", () => {
  for (const t of ["=1+1", "+cmd", "-2", "@SUM(A1)", "\tcmd", "\rcmd"]) assert.ok(texteCsv(t).includes("'"));
  assert.equal(texteCsv('Rue; "A"\nB'), '"Rue; ""A""\nB"'); assert.equal(texteCsv(null), "");
  assert.equal(nombreCsv(12.3), "12,3"); assert.equal(nombreCsv(7, 6), "7,000000"); assert.equal(nombreCsv(Infinity), "");
});
test("CSV restaurants : BOM, points-virgules, virgule décimale et lignes CRLF", () => {
  const a = point("=Adresse", { note: "=HYPERLINK(1)", statut: "visite" }), p = projet({ adresses: [a] }), ev = new Map([[a.id, { percentile: 100, percentile_passage: 80, percentile_quartier: 40, rayon_vide: 123.4, activite: { commerce: 4, transport: 2 } }]]);
  const csv = exporterCsv(p, ev, [point("r")], 500);
  assert.ok(csv.startsWith("\ufeffAdresse;Note sur 10;")); assert.ok(csv.endsWith("\r\n"));
  assert.match(csv, /'\=Adresse;9,9;8,0;4,0;1;123;4;2;Visité;'=HYPERLINK\(1\);48,000000;7,000000\r\n$/);
});
test("CSV projet : clients Huff et rayon du profil sans chiffres restaurants", () => {
  const a = point("a"), csv = exporterCsv(projet({ activite: "coiffeur", adresses: [a] }), new Map([[a.id, { percentile: 85, demande: 23.6, concurrents_zone: 2, plus_proche: 110.1, habitants_zone: 800 }]]), [], 400);
  assert.match(csv, /Concurrents directs à moins de 400 m/); assert.match(csv, /a;8,5;24;2;110;800;À étudier;;48,000000;7,000000/); assert.equal(csv.includes("Note de passage"), false);
});
test("CSV sans évaluation garde les colonnes vides et le nom de fichier sûr", () => {
  const csv = exporterCsv(projet({ adresses: [point("a")] }), new Map(), [], 500);
  assert.match(csv, /a;;;;0;;;;À étudier;;48,000000;7,000000/);
  assert.equal(nomCsv('Mon/projet: "A"', new Date("2026-11-15")), "Mon-projet- -A- - 2026-11-15.csv");
});
test("les notes ne promettent jamais mieux que tous les emplacements", () => { assert.equal(pourcent(100), "99 %"); });
test("la phrase de note utilise les deux poids principaux reconnus", () => {
  assert.match(baseProjet(null), /tous les emplacements/);
  assert.equal(baseProjet({ libelle: "Coiffeur", poids: { demande: 3, passage: 1, actifs: 2, inconnu: 9 } }), "Pour ce projet (coiffeur), la note compte surtout les clients à portée (modèle de Huff) et les salariés des bureaux voisins.");
});
test("les annonces utilisent la rue, ou la ville pour un point sans adresse", () => {
  assert.equal(new URL(lienAnnonces({ libelle: "12 bis Rue des Écoles" }, "Mulhouse")).searchParams.get("q"), "local commercial à louer bis Rue des Écoles");
  assert.equal(new URL(lienAnnonces({ libelle: "Point 48, 7" }, "Mulhouse")).searchParams.get("q"), "local commercial à louer Mulhouse");
});
