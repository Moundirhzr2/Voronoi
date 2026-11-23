// Fond de carte et couches communes à l'application et au rapport.
"use strict";

const BORDEAUX = "#6d1a2d";
// Note par carreau (0-100) : une seule teinte, du transparent au bordeaux ; seules les bonnes zones ressortent.
const RAMPE_NOTES = ["interpolate", ["linear"], ["get", "note"], 0, "rgba(255, 255, 255, 0)", 40, "rgba(246, 232, 235, 0.6)",
  70, "#e7bcc6", 85, "#bf6b7c", 95, "#6d1a2d"];
const RAMPE = ["#f6e8eb", "#e6bcc5", "#c98694", "#94505a", "#6d1a2d"];
const LIBELLES_TYPES = { restaurant: "Restaurant", fast_food: "Restauration rapide", cafe: "Café" };
// Cuisines d'OpenStreetMap en français (les plus fréquentes) ; les autres gardent leur nom, sans tirets bas.
const CUISINES = { french: "française", pizza: "pizza", regional: "régionale", burger: "burgers", kebab: "kebab", italian: "italienne",
  asian: "asiatique", coffee_shop: "café", sandwich: "sandwichs", japanese: "japonaise", turkish: "turque", chinese: "chinoise", sushi: "sushis",
  indian: "indienne", chicken: "poulet", lebanese: "libanaise", thai: "thaïlandaise", steak_house: "grillades", salad: "salades", crepe: "crêpes",
  local: "locale", tea: "salon de thé", pasta: "pâtes", vietnamese: "vietnamienne", ice_cream: "glaces", korean: "coréenne", breakfast: "petit-déjeuner",
  mediterranean: "méditerranéenne", mexican: "mexicaine", german: "allemande", american: "américaine", french_tacos: "tacos français",
  international: "internationale", tarte_flambee: "tarte flambée", poke: "poke", grill: "grillades", pastry: "pâtisserie", tacos: "tacos",
  seafood: "fruits de mer", cake: "gâteaux", syrian: "syrienne", pancake: "pancakes", european: "européenne", ramen: "ramen", moroccan: "marocaine",
  spanish: "espagnole", portuguese: "portugaise", greek: "grecque", african: "africaine", bagel: "bagels", bubble_tea: "bubble tea", donut: "donuts" };
const nomCuisine = (x) => CUISINES[x] || String(x).replace(/_/g, " ");
// Teintes séparées en clarté autant qu'en couleur, pour rester lisibles aux daltoniens.
const COULEURS_LIEUX = { restaurant: "#2b1519", fast_food: "#b2453a", cafe: "#c9a46a", epicerie: "#5f8f4e", local: "#1d6b78" };
const STYLE_FOND = "https://tiles.openfreemap.org/styles/positron";
const nombre = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const echapper = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// « 1 commerce », « 12 commerces » : en français, 0 et 1 restent au singulier.
const accord = (n, mot, pluriel = `${mot}s`) => `${nombre.format(n)} ${n >= 2 ? pluriel : mot}`;
const metres = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km` : `${nombre.format(m)} m`);
const vide = { type: "FeatureCollection", features: [] };

async function lireJson(url, options) {
  const reponse = await fetch(url, options);
  if (reponse.status === 204) return null;
  const corps = await reponse.json().catch((erreur) => { if (reponse.ok) throw erreur; return {}; });
  if (!reponse.ok) throw Object.assign(new Error(corps.erreur || `Le serveur a répondu ${reponse.status}.`), { statut: reponse.status });
  return corps;
}
const envoyerJson = (url, methode, donnees) =>
  lireJson(url, { method: methode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(donnees) });

/* Projets : enregistrés sur le serveur ; ce navigateur garde seulement la liste de leurs identifiants. */
const CLE_PROJETS = "terroir.projets";
function mesProjets() {
  try {
    const ids = JSON.parse(localStorage.getItem(CLE_PROJETS));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string").slice(0, 50) : [];
  } catch { return []; }
}
function retenirProjet(id, garder = true) {
  const ids = mesProjets().filter((x) => x !== id);
  if (garder) ids.unshift(id);
  try { localStorage.setItem(CLE_PROJETS, JSON.stringify(ids.slice(0, 50))); } catch { /* navigation privée : le lien reste valable */ }
}
/* Projet décrit en une phrase : ce que Terroir en a compris, en étiquettes courtes (accueil et carte). */
const LIBELLES_CLIENTELE = { etudiants: "Étudiants", actifs: "Salariés", familles: "Familles", seniors: "Seniors", touristes: "Touristes" };
const LIBELLES_GAMME = { haut: "Haut de gamme", bas: "Petits prix" };
const LIBELLES_LIEU = { passage: "Lieu de passage", quartier: "Clientèle de quartier" };
const analyserProjet = (texte) => envoyerJson("/api/projet/analyser", "POST", { texte });
function pucesProjet(p, libelle) {
  const cuisines = (Array.isArray(p.cuisine) ? p.cuisine : String(p.cuisine || "").split(",")).map((c) => c.trim()).filter(Boolean);
  return [libelle, cuisines.length && `Cuisine ${nomCuisine(cuisines[0])}`, ...(p.clientele || []).map((c) => LIBELLES_CLIENTELE[c] || c),
    LIBELLES_GAMME[p.gamme], LIBELLES_LIEU[p.lieu]].filter(Boolean);
}
// Les étiquettes de ce qui a été compris, ou les activités proches quand rien n'a été reconnu.
function htmlCompris(r) {
  if (r.activite) return `<span class="compris-titre">Compris</span>${pucesProjet(r, r.libelle).map((t) => `<span class="compris-puce">${echapper(t)}</span>`).join("")}`
    + (r.avertissement ? `<span class="compris-note">${echapper(r.avertissement)}</span>` : "");
  if (r.alternatives?.length) return `<span class="compris-titre">Vouliez-vous dire</span>${r.alternatives.map((a) =>
    `<button type="button" class="puce" data-activite="${echapper(a.cle)}" data-libelle="${echapper(a.libelle)}">${echapper(a.libelle)}</button>`).join("")}`;
  return `<span class="compris-note">Activité non reconnue. Nommez le commerce : boulangerie, coiffeur, restaurant japonais…</span>`;
}
async function creerProjet(ville, nom, extra = {}) {
  const projet = await envoyerJson("/api/projets", "POST", { nom, ville, ...extra });
  retenirProjet(projet.id);
  return projet;
}

/* Adresses : Géoplateforme de l'IGN, sans clé. */
async function chercherAdresses(texte, codeCommune) {
  const filtre = codeCommune ? `&citycode=${codeCommune}` : "";
  const r = await lireJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(texte)}&limit=6&autocomplete=1${filtre}`);
  return (r.features || []).map((f) => ({ libelle: f.properties.label, commune: f.properties.citycode,
    ville: f.properties.city, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
}
async function adresseProche(lat, lon) {
  try {
    const r = await lireJson(`https://data.geopf.fr/geocodage/reverse?lat=${lat}&lon=${lon}&limit=1`);
    const p = r.features?.[0]?.properties;
    if (p?.label && p.distance < 250) return p.label;
  } catch { /* les coordonnées suffisent */ }
  return `Point ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

// Verdict lisible à partir du rang de l'emplacement dans la ville.
function verdict(percentile) {
  if (percentile >= 90) return { mot: "Excellent", niveau: 4 };
  if (percentile >= 70) return { mot: "Bon", niveau: 3 };
  if (percentile >= 40) return { mot: "Moyen", niveau: 2 };
  return { mot: "Faible", niveau: 1 };
}
// MapLibre place un repère avec « transform » ; la propriété « scale » de la pastille multiplierait aussi
// cette position. La pastille vit donc dans une enveloppe : c'est l'enveloppe qui est déplacée.
function reperer(carte, el, lngLat) {
  const enveloppe = document.createElement("div");
  enveloppe.append(el);
  return Object.assign(new maplibregl.Marker({ element: enveloppe }).setLngLat(lngLat).addTo(carte), { pastille: el });
}
const identifiant = () => (crypto.randomUUID?.() ?? String(Date.now() + Math.random())).slice(0, 36);

// Fond recoloré en gris très clair : il doit porter la donnée, pas lui faire concurrence.
function recolorerFond(carte) {
  const couleurs = [
    [/^background$/, "background-color", "#f3f3f1"],
    [/^water$/, "fill-color", "#d7e1e8"],
    [/^(park|landcover_wood)$/, "fill-color", "#e4ebdf"],
    [/^landuse_residential$/, "fill-color", "#efefed"],
    [/^building$/, "fill-color", "#e6e6e3"],
    [/casing$/, "line-color", "#e2e2df"],
    [/^(highway|road)_(?!.*casing)/, "line-color", "#ffffff"],
    [/^(railway)/, "line-color", "#d4d4d0"],
    [/^boundary/, "line-color", "#c4c4c0"],
  ];
  for (const couche of carte.getStyle().layers) {
    for (const [motif, propriete, valeur] of couleurs) {
      if (motif.test(couche.id) && couche.type === propriete.split("-")[0]) carte.setPaintProperty(couche.id, propriete, valeur);
    }
    if (couche.type === "symbol" && couche.layout && couche.layout["text-field"]) {
      carte.setPaintProperty(couche.id, "text-color", "#6e6e6e");
      carte.setPaintProperty(couche.id, "text-halo-color", "#ffffff");
    }
  }
}

function source(carte, id, donnees) {
  const existante = carte.getSource(id);
  if (existante) existante.setData(donnees);
  else carte.addSource(id, { type: "geojson", data: donnees });
}

// Couches de données dessinées sous les étiquettes du fond, pour garder les noms de rues lisibles.
function ajouterCouchesDonnees(carte) {
  recolorerFond(carte);
  const premiereEtiquette = carte.getStyle().layers.find((c) => c.type === "symbol")?.id;
  for (const id of ["carreaux", "notes", "commune", "cellule", "capture", "zone", "concurrents", "comptes", "reseau", "epiceries", "locaux", "voisins", "lieu"]) source(carte, id, vide);
  carte.addLayer({ id: "carreaux", type: "fill", source: "carreaux", paint: {
    "fill-color": ["interpolate", ["linear"], ["get", "habitants"], 0, RAMPE[0], 150, RAMPE[1], 350, RAMPE[2], 650, RAMPE[3], 1000, RAMPE[4]],
    "fill-opacity": 0.55 } }, premiereEtiquette);
  // Carte des notes : les carreaux faibles restent transparents, les bons prennent la couleur de l'accent.
  carte.addLayer({ id: "notes", type: "fill", source: "notes", layout: { visibility: "none" }, paint: {
    "fill-color": RAMPE_NOTES, "fill-opacity": 0.7 } }, premiereEtiquette);
  carte.addLayer({ id: "cellule", type: "fill", source: "cellule", paint: { "fill-color": BORDEAUX, "fill-opacity": 0.18 } }, premiereEtiquette);
  carte.addLayer({ id: "cellule-bord", type: "line", source: "cellule", paint: { "line-color": BORDEAUX, "line-width": 1.6, "line-dasharray": [2, 1.5] } });
  carte.addLayer({ id: "capture", type: "line", source: "capture", paint: { "line-color": BORDEAUX, "line-width": 1, "line-opacity": 0.55 } });
  carte.addLayer({ id: "commune", type: "line", source: "commune", paint: { "line-color": "#2b1519", "line-width": 1.4, "line-opacity": 0.7 } });
  // Une couleur par genre de lieu ; un concurrent hors filtre reste visible mais pâli.
  carte.addLayer({ id: "epiceries", type: "circle", source: "epiceries", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 15, 5],
    "circle-color": COULEURS_LIEUX.epicerie, "circle-stroke-color": "#ffffff",
    "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 15, 1.5] } });
  carte.addLayer({ id: "concurrents", type: "circle", source: "concurrents", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 15, 5.5],
    "circle-color": ["match", ["get", "amenity"], "fast_food", COULEURS_LIEUX.fast_food, "cafe", COULEURS_LIEUX.cafe, COULEURS_LIEUX.restaurant],
    "circle-opacity": ["case", ["get", "actif"], 1, 0.3],
    "circle-stroke-color": "#ffffff", "circle-stroke-opacity": ["case", ["get", "actif"], 1, 0.3],
    "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 15, 1.5] } });
  // Zone des concurrents : un cercle pointillé, et un anneau bordeaux autour de chaque concurrent compté.
  carte.addLayer({ id: "zone-bord", type: "line", source: "zone", paint: { "line-color": "#1a1a1a", "line-width": 1.3, "line-opacity": 0.75, "line-dasharray": [1, 2.5] } });
  carte.addLayer({ id: "comptes", type: "circle", source: "comptes", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 5, 15, 9.5], "circle-color": "rgba(0, 0, 0, 0)",
    "circle-stroke-color": BORDEAUX, "circle-stroke-width": 2 } });
  // Locaux libres : un carré vert (forme différente des ronds), dessiné une fois sur un canvas.
  if (!carte.hasImage("local-libre")) {
    const t = 36, c = document.createElement("canvas");
    c.width = c.height = t;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.strokeStyle = COULEURS_LIEUX.local; g.lineWidth = 6;
    g.beginPath(); g.roundRect(4, 4, t - 8, t - 8, 6); g.fill(); g.stroke();
    g.fillStyle = COULEURS_LIEUX.local; g.beginPath(); g.roundRect(13, 13, 10, 10, 2); g.fill();
    carte.addImage("local-libre", g.getImageData(0, 0, t, t), { pixelRatio: 2 });
  }
  carte.addLayer({ id: "locaux", type: "symbol", source: "locaux", layout: {
    "icon-image": "local-libre", "icon-allow-overlap": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.75, 15, 1.1] } });
  // Mon réseau : anneau bordeaux épais à cœur clair, distinct des points pleins des concurrents.
  carte.addLayer({ id: "reseau", type: "circle", source: "reseau", paint: {
    "circle-radius": 7, "circle-color": "#ffffff", "circle-stroke-color": BORDEAUX, "circle-stroke-width": 3 } });
  // Lieu cliqué et ses concurrents proches, au-dessus de tout le reste (qui est alors estompé).
  carte.addLayer({ id: "voisins", type: "circle", source: "voisins", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3.5, 15, 6.5],
    "circle-color": ["match", ["get", "amenity"], "fast_food", COULEURS_LIEUX.fast_food, "cafe", COULEURS_LIEUX.cafe, "epicerie", COULEURS_LIEUX.epicerie, COULEURS_LIEUX.restaurant],
    "circle-stroke-color": BORDEAUX, "circle-stroke-width": 2.5 } });
  carte.addLayer({ id: "lieu", type: "circle", source: "lieu", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 8, 15, 13], "circle-color": "rgba(0, 0, 0, 0)",
    "circle-stroke-color": "#1a1a1a", "circle-stroke-width": 3 } });
}

// Même règle que donnees.Ville.filtrer : valeurs complètes, sans casse ; OU dans un filtre, ET entre filtres.
function correspond(c, types, cuisine) {
  const type = types.size === 0 || types.has(String(c.amenity).toLowerCase());
  const plat = !cuisine || (c.cuisines || []).some((x) => x.toLowerCase() === cuisine.toLowerCase());
  return type && plat;
}

function concurrentsGeojson(concurrents, types, cuisine) {
  return { type: "FeatureCollection", features: concurrents.map((c, i) => ({
    type: "Feature", geometry: { type: "Point", coordinates: [c.lon, c.lat] },
    properties: { i, nom: c.nom, amenity: c.amenity, cuisines: JSON.stringify(c.cuisines || []), actif: correspond(c, types, cuisine) } })) };
}
