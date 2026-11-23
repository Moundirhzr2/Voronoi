// Échanges avec le serveur Terroir, et avec la Géoplateforme de l'IGN pour les adresses (sans clé).

export async function lireJson(url, options) {
  const reponse = await fetch(url, options);
  if (reponse.status === 204) return null;
  const corps = await reponse.json().catch((erreur) => { if (reponse.ok) throw erreur; return {}; });
  if (!reponse.ok) throw Object.assign(new Error(corps.erreur || `Le serveur a répondu ${reponse.status}.`), { statut: reponse.status });
  return corps;
}
export const envoyerJson = (url, methode, donnees) =>
  lireJson(url, { method: methode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees) });

/* Recherches : enregistrées sur le serveur ; ce navigateur garde seulement la liste de leurs identifiants. */
const CLE_PROJETS = "terroir.projets";
export function mesProjets() {
  try {
    const ids = JSON.parse(localStorage.getItem(CLE_PROJETS));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string").slice(0, 50) : [];
  } catch { return []; }
}
export function retenirProjet(id, garder = true) {
  const ids = mesProjets().filter((x) => x !== id);
  if (garder) ids.unshift(id);
  try { localStorage.setItem(CLE_PROJETS, JSON.stringify(ids.slice(0, 50))); } catch { /* navigation privée : le lien reste valable */ }
}
export async function creerProjet(ville, nom, extra = {}) {
  const projet = await envoyerJson("/api/projets", "POST", { nom, ville, ...extra });
  retenirProjet(projet.id);
  return projet;
}
// Ce que Terroir comprend d'une phrase : activité, cuisine, clientèle, gamme, lieu, ville.
export const analyserProjet = (texte) => envoyerJson("/api/projet/analyser", "POST", { texte });

/* Adresses : Géoplateforme de l'IGN. « ville » est ici le nom de la commune. */
export async function chercherAdresses(texte, codeCommune) {
  const filtre = codeCommune ? `&citycode=${codeCommune}` : "";
  const r = await lireJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(texte)}&limit=6&autocomplete=1${filtre}`);
  return (r.features || []).map((f) => ({ libelle: f.properties.label, commune: f.properties.citycode,
    ville: f.properties.city, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
}
export async function adresseProche(lat, lon) {
  try {
    const r = await lireJson(`https://data.geopf.fr/geocodage/reverse?lat=${lat}&lon=${lon}&limit=1`);
    const p = r.features?.[0]?.properties;
    if (p?.label && p.distance < 250) return p.label;
  } catch { /* les coordonnées suffisent */ }
  return `Point ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}
