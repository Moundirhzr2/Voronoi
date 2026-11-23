// Mise en forme en français : nombres, distances, notes, étiquettes d'un projet. Fonctions pures, testées par test/format.test.js.

export const nombre = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
// « 1 commerce », « 12 commerces » : en français, 0 et 1 restent au singulier.
export const accord = (n, mot, pluriel = `${mot}s`) => `${nombre.format(n)} ${n >= 2 ? pluriel : mot}`;
export const metres = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km` : `${nombre.format(m)} m`);
// Rang 0-100 dans la ville, affiché sur 10 avec une décimale ; 100 reste 9,9 (« meilleur que 99 % »).
export const sur10 = (p) => Math.min(9.9, p / 10).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const coordonnee = (v, plus, moins) =>
  `${Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}° ${v >= 0 ? plus : moins}`;
export const echapper = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const identifiant = () => (crypto.randomUUID?.() ?? String(Date.now() + Math.random())).slice(0, 36);

// Verdict lisible à partir du rang de l'emplacement dans la ville.
export function verdict(percentile) {
  if (percentile >= 90) return { mot: "Excellent", niveau: 4 };
  if (percentile >= 70) return { mot: "Bon", niveau: 3 };
  if (percentile >= 40) return { mot: "Moyen", niveau: 2 };
  return { mot: "Faible", niveau: 1 };
}

export const LIBELLES_TYPES = { restaurant: "Restaurant", fast_food: "Restauration rapide", cafe: "Café" };
// Cuisines d'OpenStreetMap en français (les plus fréquentes) ; les autres gardent leur nom, sans tirets bas.
export const CUISINES = { french: "française", pizza: "pizza", regional: "régionale", burger: "burgers", kebab: "kebab", italian: "italienne",
  asian: "asiatique", coffee_shop: "café", sandwich: "sandwichs", japanese: "japonaise", turkish: "turque", chinese: "chinoise", sushi: "sushis",
  indian: "indienne", chicken: "poulet", lebanese: "libanaise", thai: "thaïlandaise", steak_house: "grillades", salad: "salades", crepe: "crêpes",
  local: "locale", tea: "salon de thé", pasta: "pâtes", vietnamese: "vietnamienne", ice_cream: "glaces", korean: "coréenne", breakfast: "petit-déjeuner",
  mediterranean: "méditerranéenne", mexican: "mexicaine", german: "allemande", american: "américaine", french_tacos: "tacos français",
  international: "internationale", tarte_flambee: "tarte flambée", poke: "poke", grill: "grillades", pastry: "pâtisserie", tacos: "tacos",
  seafood: "fruits de mer", cake: "gâteaux", syrian: "syrienne", pancake: "pancakes", european: "européenne", ramen: "ramen", moroccan: "marocaine",
  spanish: "espagnole", portuguese: "portugaise", greek: "grecque", african: "africaine", bagel: "bagels", bubble_tea: "bubble tea", donut: "donuts" };
export const nomCuisine = (x) => CUISINES[x] || String(x).replace(/_/g, " ");

/* Projet décrit en une phrase : ce que Terroir en a compris, en étiquettes courtes (accueil et carte). */
export const LIBELLES_CLIENTELE = { etudiants: "Étudiants", actifs: "Salariés", familles: "Familles", seniors: "Seniors", touristes: "Touristes" };
export const LIBELLES_GAMME = { haut: "Haut de gamme", bas: "Petits prix" };
export const LIBELLES_LIEU = { passage: "Lieu de passage", quartier: "Clientèle de quartier" };
export function pucesProjet(p, libelle) {
  const cuisines = (Array.isArray(p.cuisine) ? p.cuisine : String(p.cuisine || "").split(",")).map((c) => c.trim()).filter(Boolean);
  return [libelle, cuisines.length && `Cuisine ${nomCuisine(cuisines[0])}`, ...(p.clientele || []).map((c) => LIBELLES_CLIENTELE[c] || c),
    LIBELLES_GAMME[p.gamme], LIBELLES_LIEU[p.lieu]].filter(Boolean);
}
