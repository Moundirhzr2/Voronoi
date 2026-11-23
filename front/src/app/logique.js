import { accord, metres, nombre, sur10 } from "../lib/format.js";

export const ONGLETS = ["adresses", "locaux", "suggestions", "reseau"];
export const STATUTS = { a_etudier: "À étudier", visite: "Visité", retenu: "Retenu", ecarte: "Écarté" };
export const MOTS = { 4: "Très bon emplacement", 3: "Bon emplacement", 2: "Emplacement moyen", 1: "Emplacement faible" };
export const modeProjet = (p) => Boolean(p?.activite);
export const normaliserOpportunite = (p) => ({ ...p, percentile: p.note, rayon_vide: p.plus_proche ?? null });
// Une réponse ne modifie que les essais encore présents et appartenant au calcul lancé.
export function actualiserEssais(essais, liste, numeros, resultats, version, erreur) {
  return essais.map((e) => {
    const i = liste.findIndex((x) => x.id === e.id);
    if (i < 0 || e.numero !== numeros[i]) return e;
    if (erreur) return e.percentile == null ? { ...e, erreur } : e;
    return { ...e, ...resultats[i], lat: e.lat, lon: e.lon, libelle: e.libelle, info: e.info, version, erreur: null };
  });
}
export const zoneConcurrence = (p, opportunites) => (modeProjet(p) && opportunites?.profil?.rayon) || (p?.rayon_concurrence ?? 500);
export function parametresProjet(p) {
  return { activite: p.activite, cuisine: (p.cuisine || "").split(",").map((c) => c.trim()).filter(Boolean),
    clientele: p.clientele || [], gamme: p.gamme || "", lieu: p.lieu || "" };
}
export function parametresAnalyse(p, types) {
  return { ...(types.size ? { type: [...types] } : {}), ...(p.cuisine ? { cuisine: [p.cuisine] } : {}),
    rayon: p.rayon, concept: p.concept, reseau: p.reseau.map(({ lat, lon }) => ({ lat, lon })) };
}
export function requeteProjet(p) {
  const r = parametresProjet(p), params = new URLSearchParams({ activite: r.activite });
  for (const c of r.cuisine) params.append("cuisine", c);
  for (const c of r.clientele) params.append("clientele", c);
  if (r.gamme) params.set("gamme", r.gamme);
  if (r.lieu) params.set("lieu", r.lieu);
  return params;
}
export function parametresNotes(p, types) {
  const params = new URLSearchParams();
  for (const t of types) params.append("type", t);
  if (p.cuisine) params.append("cuisine", p.cuisine);
  params.set("rayon", p.rayon ?? "aucun"); params.set("concept", p.concept);
  for (const r of p.reseau) params.append("reseau", `${r.lat},${r.lon}`);
  return params;
}
export function parametresSuggestions(p, types) {
  const params = parametresNotes(p, types);
  params.set("n", p.n); params.set("ecart", p.ecart);
  return params;
}
export const cleNotes = (p, params) => `${modeProjet(p) ? "projet" : "notes"}:${p.ville}?${params}`;
// Les paramètres sont figés avant le premier lot : un réglage pendant l'attente ne mélange pas deux analyses.
export async function evaluerPoints(envoyer, p, types, points) {
  const projet = modeProjet(p), parametres = projet ? parametresProjet(p) : parametresAnalyse(p, types), resultats = [];
  for (let i = 0; i < points.length; i += 50) {
    const r = await envoyer(`/api/villes/${p.ville}/${projet ? "opportunites/evaluer" : "evaluer"}`, "POST",
      { points: points.slice(i, i + 50).map(({ lat, lon }) => ({ lat, lon })), ...parametres });
    resultats.push(...(projet ? r.points.map(normaliserOpportunite) : r.points));
  }
  return resultats;
}
export function pointFragment(fragment) {
  const m = fragment.match(/^#point=([-\d.]+),([-\d.]+),?(.*)$/);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  let libelle = null;
  try { libelle = decodeURIComponent(m[3]) || null; } catch { /* Les coordonnées restent utilisables. */ }
  return { lat, lon, libelle };
}
export const duree = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`; };
export function distanceM(lat1, lon1, lat2, lon2) {
  return Math.hypot((lon2 - lon1) * 111320 * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180), (lat2 - lat1) * 110574);
}
export function comptesReference(carreaux, concurrents, rayon) {
  return carreaux.features.filter((f) => f.properties.habitants > 0).map((f) => {
    const coins = f.geometry.coordinates[0].slice(0, 4);
    const lat = coins.reduce((s, c) => s + c[1], 0) / 4, lon = coins.reduce((s, c) => s + c[0], 0) / 4;
    return concurrents.filter((c) => distanceM(lat, lon, c.lat, c.lon) <= rayon).length;
  });
}
export function tranquillite(n, comptes) {
  if (!comptes.length) return 50;
  return 100 * comptes.reduce((s, c) => s + (c > n ? 1 : c === n ? 0.5 : 0), 0) / comptes.length;
}
export const ton = (p) => p >= 70 ? "plus" : p >= 40 ? "neutre" : "moins";
export function critereConcurrence(ev, concurrents, rayon, comptes) {
  const k = concurrents.filter((c) => distanceM(ev.lat, ev.lon, c.lat, c.lon) <= rayon).length, t = tranquillite(k, comptes);
  return { cle: "concurrence", icone: "Storefront", genre: ton(t), barre: t,
    titre: { plus: "Peu de concurrence", neutre: "Concurrence normale", moins: "Forte concurrence" }[ton(t)],
    valeur: k ? accord(k, "concurrent") : "aucun",
    texte: `${k ? accord(k, "restaurant comparable", "restaurants comparables") : "Aucun restaurant comparable"} à moins de ${metres(rayon)}`
      + (ev.rayon_vide != null ? `, le plus proche à ${metres(ev.rayon_vide)}.` : ".") };
}
export function criteres(ev, concept, concurrence) {
  if (ev.raisons) return ev.raisons.map((r) => ({ ...r, icone: r.genre === "plus" ? "CheckCircle" : r.genre === "moins" ? "WarningCircle" : "MinusCircle" }));
  const a = ev.activite || {};
  const passage = { cle: "passage", icone: "PersonSimpleWalk", genre: ton(ev.percentile_passage), barre: ev.percentile_passage,
    titre: { plus: "Rue animée", neutre: "Passage moyen", moins: "Peu de passage" }[ton(ev.percentile_passage)], valeur: `${sur10(ev.percentile_passage)}/10`,
    texte: `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} de bus ou de tram à moins de 300 m` };
  const quartier = { cle: "quartier", icone: "HouseLine", genre: ton(ev.percentile_quartier), barre: ev.percentile_quartier,
    titre: { plus: "Habitants mal servis", neutre: "Habitants du quartier", moins: "Quartier déjà servi" }[ton(ev.percentile_quartier)], valeur: `${sur10(ev.percentile_quartier)}/10`,
    texte: ev.percentile_quartier < 40 && !ev.population_nette ? "Les habitants autour ont déjà un restaurant plus près" : `${nombre.format(ev.population_nette)} habitants auraient ici leur restaurant le plus proche` };
  const lignes = concept === "quartier" ? [quartier, concurrence, passage] : [passage, concurrence, quartier];
  if (ev.cannibalisation > 0) lignes.push({ icone: "Warning", genre: "moins", titre: "Concurrence avec vous-même", valeur: `−${nombre.format(ev.cannibalisation)} hab.`, texte: `Prendrait ${nombre.format(ev.cannibalisation)} habitants à vos propres restaurants` });
  return lignes;
}
const ANCIENS = { convenience: "supérette", supermarket: "supermarché", clothes: "boutique de vêtements", bakery: "boulangerie", butcher: "boucherie", hairdresser: "salon de coiffure", shoes: "magasin de chaussures", florist: "fleuriste", books: "librairie", mobile_phone: "boutique de téléphonie", beauty: "institut de beauté", kiosk: "kiosque", optician: "opticien", pub: "pub", bar: "bar", video_games: "jeux vidéo", travel_agency: "agence de voyages", bank: "banque", tobacco: "bureau de tabac", jewelry: "bijouterie", electronics: "électronique", furniture: "magasin de meubles", cafe: "café", fast_food: "restauration rapide", restaurant: "restaurant", yes: "commerce", commerce: "commerce" };
const moisAnnee = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });
export const quand = (d) => d && Number.isFinite(new Date(d).getTime()) ? ` en ${moisAnnee.format(new Date(d))}` : "";
export function histoireLocal(l) {
  const ancien = ANCIENS[l.ancien] || (l.ancien || "commerce").replace(/_/g, " ");
  return l.source === "sirene" ? `${ancien[0].toUpperCase()}${ancien.slice(1)} : fermeture déclarée${quand(l.depuis)}, sans repreneur (registre des entreprises).`
    : `Signalé vide sur OpenStreetMap. Avant : ${ancien}${l.nom ? ` « ${l.nom} »` : ""}${quand(l.depuis)}.`;
}
export const libelleLocal = (l) => l.adresse || (l.nom ? `Ex-${l.nom}` : "Local vide");
export const trierAdresses = (adresses, evaluations) => [...adresses].sort((a, b) => (a.statut === "ecarte") - (b.statut === "ecarte") || (evaluations.get(b.id)?.percentile ?? -1) - (evaluations.get(a.id)?.percentile ?? -1));
export const trierEssais = (essais) => [...essais].sort((a, b) => (b.percentile ?? -1) - (a.percentile ?? -1));
export const pourcent = (p) => `${nombre.format(Math.min(99, Math.round(p)))} %`;
export const nombreCsv = (x, decimales = 1) => x == null || !Number.isFinite(x) ? "" : x.toLocaleString("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales, useGrouping: false });
export function texteCsv(t) {
  let s = String(t ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function exporterCsv(p, evaluations, concurrents, rayon) {
  const projet = modeProjet(p), note = (x) => x == null ? null : Math.min(9.9, x / 10), entier = (x) => x == null || !Number.isFinite(x) ? "" : String(Math.round(x));
  const entete = projet ? ["Adresse", "Note sur 10", "Clients potentiels (modèle de Huff)", `Concurrents directs à moins de ${rayon} m`, "Concurrent le plus proche (m)", `Habitants à moins de ${rayon} m`, "Statut", "Vos notes", "Latitude", "Longitude"]
    : ["Adresse", "Note sur 10", "Note de passage", "Note de quartier", `Concurrents à moins de ${rayon} m`, "Concurrent le plus proche (m)", "Commerces à 300 m", "Arrêts à 300 m", "Statut", "Vos notes", "Latitude", "Longitude"];
  const lignes = [entete.map(texteCsv)];
  for (const a of trierAdresses(p.adresses, evaluations)) {
    const ev = evaluations.get(a.id);
    lignes.push([texteCsv(a.libelle), nombreCsv(note(ev?.percentile)), ...(projet
      ? [entier(ev?.demande), entier(ev?.concurrents_zone), entier(ev?.plus_proche), entier(ev?.habitants_zone)]
      : [nombreCsv(note(ev?.percentile_passage)), nombreCsv(note(ev?.percentile_quartier)), String(concurrents.filter((c) => distanceM(a.lat, a.lon, c.lat, c.lon) <= rayon).length), entier(ev?.rayon_vide), String(ev?.activite?.commerce ?? ""), String(ev?.activite?.transport ?? "")]),
    texteCsv(STATUTS[a.statut]), texteCsv(a.note), nombreCsv(a.lat, 6), nombreCsv(a.lon, 6)]);
  }
  return "\ufeff" + lignes.map((l) => l.join(";")).join("\r\n") + "\r\n";
}
export const nomCsv = (nom, date) => `${(nom || "Terroir").replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Terroir"} - ${date.toISOString().slice(0, 10)}.csv`;
export const LIBELLES_POIDS = { demande: "les clients à portée (modèle de Huff)", passage: "l'animation de la rue", actifs: "les salariés des bureaux voisins", etudiants: "les étudiants", complements: "les commerces qui amènent des clients", pole: "les commerces du même type qui forment un pôle" };
export function baseProjet(profil) {
  if (!profil) return "La note compare cet endroit à tous les emplacements de la ville pour votre projet.";
  const principaux = Object.entries(profil.poids || {}).filter(([c, p]) => p > 0 && LIBELLES_POIDS[c]).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => LIBELLES_POIDS[c]);
  return `Pour ce projet (${profil.libelle.toLowerCase()}), la note compte surtout ${principaux.join(" et ")}.`;
}
export function lienAnnonces(ev, ville) {
  const lieu = ev.libelle && !ev.libelle.startsWith("Point ") ? ev.libelle.replace(/^\d+\s*[a-zA-Z]?\s+/, "") : ville;
  return `https://www.google.com/search?q=${encodeURIComponent(`local commercial à louer ${lieu}`)}`;
}
