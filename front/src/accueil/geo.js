// Recherche de lieux pour l'accueil (Géoplateforme de l'IGN, sans clé) : adresses et communes dans les mêmes résultats.
import { lireJson } from "../lib/api.js";

// « ville » vaut vrai pour une commune ; « nomVille » est le nom de la commune. type « municipality » : les communes seules.
export async function chercher(texte, type = "") {
  const r = await lireJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(texte)}&limit=6&autocomplete=1${type ? `&type=${type}` : ""}`);
  return (r.features || []).map((f) => {
    const p = f.properties, ville = p.type === "municipality";
    return { libelle: ville ? `${p.city} (${p.citycode.slice(0, 2)})` : p.label, ville, commune: p.citycode, nomVille: p.city,
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}
export const chercherVilles = (texte) => chercher(texte, "municipality");

const simplifier = (t) => String(t || "").normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();
// Une ville lue dans la phrase n'est retenue que si la commune trouvée porte ce nom (« à 5 minutes de la gare » n'en est pas une).
export async function communeNommee(nom) {
  const [trouvee] = await chercherVilles(nom).catch(() => []);
  return trouvee && simplifier(nom).startsWith(simplifier(trouvee.nomVille)) ? trouvee : null;
}
