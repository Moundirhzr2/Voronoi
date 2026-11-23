// Données géographiques sans dépendance à la carte : filtres de concurrents et petites géométries. Fonctions pures.

export const vide = { type: "FeatureCollection", features: [] };

// Même règle que donnees.Ville.filtrer : valeurs complètes, sans casse ; OU dans un filtre, ET entre filtres.
export function correspond(c, types, cuisine) {
  const type = types.size === 0 || types.has(String(c.amenity).toLowerCase());
  const plat = !cuisine || (c.cuisines || []).some((x) => x.toLowerCase() === cuisine.toLowerCase());
  return type && plat;
}

export function concurrentsGeojson(concurrents, types, cuisine) {
  return { type: "FeatureCollection", features: concurrents.map((c, i) => ({
    type: "Feature", geometry: { type: "Point", coordinates: [c.lon, c.lat] },
    properties: { i, nom: c.nom, amenity: c.amenity, cuisines: JSON.stringify(c.cuisines || []), actif: correspond(c, types, cuisine) } })) };
}

// Cercle de « rayon » mètres en 64 côtés, assez juste à l'échelle d'une ville.
export function cercle(lat, lon, rayon) {
  const dLat = rayon / 111320, dLon = rayon / (111320 * Math.cos((lat * Math.PI) / 180));
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [Array.from({ length: 65 }, (_, i) =>
    [lon + dLon * Math.cos((i / 64) * 2 * Math.PI), lat + dLat * Math.sin((i / 64) * 2 * Math.PI)])] } };
}
