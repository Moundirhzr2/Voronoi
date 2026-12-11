// Fond de carte et couches communes à l'accueil et à la carte de travail (MapLibre 6, modules ES).
import { Marker, setWorkerUrl } from "maplibre-gl";
import urlTravailleur from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { vide } from "./donnees.js";

// MapLibre 6 cherche son travailleur (worker) à côté de son propre fichier ; une fois empaqueté par Vite, il n'y est plus.
// On lui donne l'adresse du fichier copié par Vite, avant la création de toute carte (importer ce module suffit).
setWorkerUrl(urlTravailleur);

// L'accent unique de DESIGN.md (griotte) : zones des emplacements, cercles, anneaux.
export const ACCENT = "#d4234f";
// Note par carreau (0-100) : une seule teinte, du transparent à la griotte ; seules les bonnes zones ressortent.
export const RAMPE_NOTES = ["interpolate", ["linear"], ["get", "note"], 0, "rgba(255, 255, 255, 0)", 40, "rgba(253, 227, 232, 0.6)",
  70, "#f7b5c3", 85, "#e8667f", 95, ACCENT];
// Habitants : un bleu ardoise, pour ne pas confondre la densité de population avec la note.
export const RAMPE = ["#e8eef4", "#c6d6e6", "#93b2cf", "#5d86ad", "#2f5b86"];
// Teintes séparées en clarté autant qu'en couleur, pour rester lisibles aux daltoniens.
export const COULEURS_LIEUX = { restaurant: "#222222", fast_food: "#b2453a", cafe: "#c9a46a", epicerie: "#5f8f4e", local: "#1d6b78" };
// Diagramme de Voronoï : six teintes douces, la même palette que la vitrine de l'accueil. Le moteur colore les zones
// (DSATUR) pour que deux voisines n'aient jamais la même.
export const TEINTES_VORONOI = ["#ecd9a9", "#c2d8a6", "#bcc3ea", "#eab9c4", "#d8c3e6", "#acd5de"];
export const STYLE_FOND = "https://tiles.openfreemap.org/styles/positron";

// MapLibre place un repère avec « transform » ; la propriété « scale » de la pastille multiplierait aussi
// cette position. La pastille vit donc dans une enveloppe : c'est l'enveloppe qui est déplacée.
export function reperer(carte, el, lngLat) {
  const enveloppe = document.createElement("div");
  enveloppe.append(el);
  return Object.assign(new Marker({ element: enveloppe }).setLngLat(lngLat).addTo(carte), { pastille: el });
}

// Fond recoloré en gris très clair : il doit porter la donnée, pas lui faire concurrence.
export function recolorerFond(carte) {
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

export function source(carte, id, donnees) {
  const existante = carte.getSource(id);
  if (existante) existante.setData(donnees);
  else carte.addSource(id, { type: "geojson", data: donnees });
}

// Couches de données dessinées sous les étiquettes du fond, pour garder les noms de rues lisibles.
export function ajouterCouchesDonnees(carte) {
  recolorerFond(carte);
  const premiereEtiquette = carte.getStyle().layers.find((c) => c.type === "symbol")?.id;
  for (const id of ["carreaux", "notes", "commune", "cellule", "capture", "zone", "concurrents", "comptes", "reseau", "epiceries", "locaux", "voisins", "lieu",
    "voronoi-zones", "delaunay", "zone-actuelle", "liens-delaunay", "loin", "loin-centre"]) source(carte, id, vide);
  carte.addLayer({ id: "carreaux", type: "fill", source: "carreaux", paint: {
    "fill-color": ["interpolate", ["linear"], ["get", "habitants"], 0, RAMPE[0], 150, RAMPE[1], 350, RAMPE[2], 650, RAMPE[3], 1000, RAMPE[4]],
    "fill-opacity": 0.55 } }, premiereEtiquette);
  // Carte des notes : les carreaux faibles restent transparents, les bons prennent la couleur de l'accent.
  carte.addLayer({ id: "notes", type: "fill", source: "notes", layout: { visibility: "none" }, paint: {
    "fill-color": RAMPE_NOTES, "fill-opacity": 0.7 } }, premiereEtiquette);
  // Voronoï des concurrents : une zone par concurrent, en teintes douces, traits fins ; sous la zone de l'adresse testée.
  carte.addLayer({ id: "voronoi-zones", type: "fill", source: "voronoi-zones", layout: { visibility: "none" }, paint: {
    "fill-color": ["match", ["%", ["get", "couleur"], 6], 0, TEINTES_VORONOI[0], 1, TEINTES_VORONOI[1], 2, TEINTES_VORONOI[2],
      3, TEINTES_VORONOI[3], 4, TEINTES_VORONOI[4], TEINTES_VORONOI[5]],
    "fill-opacity": 0.42 } }, premiereEtiquette);
  carte.addLayer({ id: "voronoi-bords", type: "line", source: "voronoi-zones", layout: { visibility: "none" }, paint: {
    "line-color": "#1a1a1a", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 15, 1.1], "line-opacity": 0.45 } }, premiereEtiquette);
  // Le plus grand cercle de Delaunay vide qui respecte les critères : le point le plus loin de tout concurrent.
  carte.addLayer({ id: "loin", type: "fill", source: "loin", layout: { visibility: "none" }, paint: { "fill-color": ACCENT, "fill-opacity": 0.07 } }, premiereEtiquette);
  carte.addLayer({ id: "cellule", type: "fill", source: "cellule", paint: { "fill-color": ACCENT, "fill-opacity": 0.18 } }, premiereEtiquette);
  // La zone du concurrent qui sert aujourd'hui l'adresse testée : un trait d'encre épais.
  carte.addLayer({ id: "zone-actuelle", type: "line", source: "zone-actuelle", paint: { "line-color": "#1a1a1a", "line-width": 2.6, "line-opacity": 0.85 } }, premiereEtiquette);
  carte.addLayer({ id: "cellule-bord", type: "line", source: "cellule", paint: { "line-color": ACCENT, "line-width": 1.6, "line-dasharray": [2, 1.5] } });
  carte.addLayer({ id: "capture", type: "line", source: "capture", paint: { "line-color": ACCENT, "line-width": 1, "line-opacity": 0.55 } });
  carte.addLayer({ id: "commune", type: "line", source: "commune", paint: { "line-color": "#222222", "line-width": 1.4, "line-opacity": 0.7 } });
  // Triangulation de Delaunay (le dual : les concurrents voisins reliés), puis les liens de l'adresse testée à ses voisins.
  carte.addLayer({ id: "delaunay", type: "line", source: "delaunay", layout: { visibility: "none" }, paint: {
    "line-color": "#b81c42", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 15, 1.2], "line-opacity": 0.55 } });
  carte.addLayer({ id: "liens-delaunay", type: "line", source: "liens-delaunay", paint: { "line-color": ACCENT, "line-width": 2, "line-dasharray": [1.4, 1.1] } });
  carte.addLayer({ id: "loin-bord", type: "line", source: "loin", layout: { visibility: "none" }, paint: { "line-color": ACCENT, "line-width": 2.2 } });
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
    "circle-stroke-color": ACCENT, "circle-stroke-width": 2 } });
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
    "circle-radius": 7, "circle-color": "#ffffff", "circle-stroke-color": ACCENT, "circle-stroke-width": 3 } });
  // Lieu cliqué et ses concurrents proches, au-dessus de tout le reste (qui est alors estompé).
  carte.addLayer({ id: "voisins", type: "circle", source: "voisins", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3.5, 15, 6.5],
    "circle-color": ["match", ["get", "amenity"], "fast_food", COULEURS_LIEUX.fast_food, "cafe", COULEURS_LIEUX.cafe, "epicerie", COULEURS_LIEUX.epicerie, COULEURS_LIEUX.restaurant],
    "circle-stroke-color": ACCENT, "circle-stroke-width": 2.5 } });
  carte.addLayer({ id: "lieu", type: "circle", source: "lieu", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 8, 15, 13], "circle-color": "rgba(0, 0, 0, 0)",
    "circle-stroke-color": "#1a1a1a", "circle-stroke-width": 3 } });
  // Le centre du plus grand cercle vide : un point griotte cerclé de blanc, au-dessus de tout ; un clic le note.
  carte.addLayer({ id: "loin-centre", type: "circle", source: "loin-centre", layout: { visibility: "none" }, paint: {
    "circle-radius": 7, "circle-color": ACCENT, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 } });
}
