import { LIBELLES_TYPES, nomCuisine } from "../lib/format.js";
import { correspond } from "../lib/donnees.js";
import { distanceM, histoireLocal, libelleLocal, modeProjet, zoneConcurrence } from "./logique.js";

export const typeResto = (c) => [LIBELLES_TYPES[c.amenity] || c.amenity, ...(c.cuisines || []).slice(0, 2).map(nomCuisine)].join(", ");
export function lieuDe(c, genre, profil) {
  return { genre, donnee: c, lat: c.lat, lon: c.lon,
    nom: genre === "local" ? libelleLocal(c) : c.nom || (genre === "epicerie" ? "Épicerie" : genre === "rival" ? profil?.libelle || "Concurrent" : "Établissement sans nom"),
    type: genre === "local" ? "Local probablement libre" : genre === "epicerie" ? "Épicerie, supérette" : genre === "rival" ? profil?.libelle || "Concurrent" : typeResto(c),
    ...(genre === "local" ? { info: histoireLocal(c) } : {}) };
}
export function comparables(s) {
  return modeProjet(s.projet) ? s.opportunites?.concurrents || [] : (s.ville?.concurrents || []).filter((c) => correspond(c, s.types, s.projet?.cuisine));
}
export function voisinsDe(lieu, s, concurrents = comparables(s)) {
  if (!lieu) return [];
  const epicerie = lieu.genre === "epicerie" && !modeProjet(s.projet), genre = epicerie ? "epicerie" : modeProjet(s.projet) ? "rival" : "resto";
  return (epicerie ? s.ville?.epiceries || [] : concurrents).filter((c) => c !== lieu.donnee)
    .map((c) => ({ c, genre, d: distanceM(lieu.lat, lieu.lon, c.lat, c.lon) })).filter((x) => x.d <= zoneConcurrence(s.projet, s.opportunites)).sort((a, b) => a.d - b.d);
}
export function evaluationSelection(s) {
  const selection = s.selection;
  if (!selection) return null;
  if (selection.genre === "point") return s.essais.find((e) => e.id === selection.cle) || null;
  if (selection.genre === "suggestion") return s.suggestions?.sites[selection.cle] || null;
  const a = s.projet?.adresses.find((a) => a.id === selection.cle), ev = s.evaluations.get(selection.cle);
  return a && ev ? { ...ev, lat: a.lat, lon: a.lon } : null;
}
