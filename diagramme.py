"""Le diagramme de Voronoï des établissements d'une commune : la vitrine de l'accueil et la carte de travail.

Cellules, triangulation et cercles de Delaunay viennent du moteur (geometrie.Carte, construit avec VTK). On y ajoute :
- la clientèle de chaque cellule : les habitants (carreaux Insee) pour qui cet établissement est le plus proche ;
- le point le plus éloigné de tout établissement en respectant les critères : le centre du plus grand cercle
  circonscrit d'un triangle de Delaunay (un cercle vide : aucun établissement à l'intérieur) dont le centre est dans
  la commune et a assez d'habitants à pied autour de lui ;
- l'établissement le plus isolé : celui dont le plus proche voisin est le plus loin (ce voisin est toujours un voisin
  de Delaunay, on ne cherche donc que le long des arêtes de la triangulation).

Deux sorties pour le même calcul : la vitrine reçoit des mètres dans le repère du dessin (origine au coin haut gauche
du rectangle chargé, y vers le bas) qu'elle trace en SVG ; la carte de travail reçoit du GeoJSON (longitude, latitude).
"""
from __future__ import annotations

from collections import Counter

import numpy as np

from donnees import Concurrent, VERS_WGS84, Ville
from geometrie import Carte, Restaurant


def dessin(points, bornes) -> np.ndarray:
    """EPSG:3035 → repère du dessin (x vers la droite, y vers le bas, origine au coin haut gauche)."""
    points = np.asarray(points, dtype=float).reshape(-1, 2)
    return np.column_stack((points[:, 0] - bornes[0], bornes[3] - points[:, 1]))


def arrondi(valeurs) -> list:
    """Au décimètre : assez pour un dessin de plusieurs kilomètres, et une réponse légère."""
    return np.round(np.asarray(valeurs, dtype=float), 1).tolist()


def wgs84(points) -> list:
    """EPSG:3035 → [longitude, latitude] à six décimales (une dizaine de centimètres)."""
    points = np.asarray(points, dtype=float).reshape(-1, 2)
    lon, lat = VERS_WGS84.transform(points[:, 0], points[:, 1])
    return np.round(np.column_stack((lon, lat)), 6).tolist()


def habitants_autour(ville: Ville, x: float, y: float, rayon: float) -> float:
    """Habitants des carreaux dont le centre est à moins de rayon mètres du point."""
    distances2 = (ville.population_x - x) ** 2 + (ville.population_y - y) ** 2
    return float(ville.population[distances2 <= rayon * rayon].sum())


def analyser(ville: Ville, positions, noms, habitants_min: int = 1000, rayon: int = 400) -> dict:
    """Le calcul commun aux deux sorties, en mètres (EPSG:3035)."""
    bornes = ville.bornes
    carte = Carte([Restaurant(i, nom or "", x, y) for i, ((x, y), nom) in enumerate(zip(positions, noms))], bornes=bornes)
    sites = carte.sites
    dans_commune = ville.contient(sites) if carte.n else np.zeros(0, dtype=bool)

    # Chaque carreau habité va à l'établissement le plus proche (localisateur VTK) : la clientèle de sa cellule.
    clientele = np.zeros(carte.n)
    if carte.n:
        for x, y, habitants in zip(ville.population_x, ville.population_y, ville.population):
            if habitants > 0:
                clientele[carte.plus_proche(x, y)] += habitants

    cercles = carte.cercles_circonscrits() if len(carte.triangles) else np.empty((0, 3))
    xmin, xmax, ymin, ymax = bornes
    # Un centre hors du rectangle chargé vient du bord de l'ensemble (enveloppe convexe), pas d'un vide réel.
    visibles = ((cercles[:, 0] >= xmin) & (cercles[:, 0] <= xmax)
                & (cercles[:, 1] >= ymin) & (cercles[:, 1] <= ymax))
    dans = ville.contient(cercles[:, :2]) if len(cercles) else np.zeros(0, dtype=bool)

    # Du plus grand cercle au plus petit : le premier dont le centre respecte les critères donne le point le plus loin.
    plus_loin, ecartes, hors_commune, sans_habitants = None, [], 0, 0
    for k in np.argsort(-cercles[:, 2], kind="stable"):
        if not visibles[k]:
            continue
        cx, cy, r = cercles[k]
        if not dans[k]:
            hors_commune += 1
            continue
        autour = habitants_autour(ville, cx, cy, rayon)
        if autour < habitants_min:
            sans_habitants += 1
            if len(ecartes) < 2:
                ecartes.append({"centre": (float(cx), float(cy)), "r": float(r), "habitants": round(autour)})
            continue
        plus_loin = {"centre": (float(cx), float(cy)), "r": float(r), "habitants": round(autour),
                     "sommets": [int(i) for i in carte.triangles[k]],
                     "hors_commune": hors_commune, "sans_habitants": sans_habitants}
        break

    # Le plus proche voisin d'un site est un voisin de Delaunay : on ne parcourt que les arêtes.
    plus_isole = None
    if len(carte.aretes):
        proche = np.full(carte.n, np.inf)
        voisin = np.full(carte.n, -1)
        longueurs = np.linalg.norm(sites[carte.aretes[:, 0]] - sites[carte.aretes[:, 1]], axis=1)
        for (i, j), d in zip(carte.aretes, longueurs):
            for a, b in ((i, j), (j, i)):
                if d < proche[a]:
                    proche[a], voisin[a] = d, b
        candidats = np.flatnonzero(dans_commune & np.isfinite(proche))
        if len(candidats):
            i = int(candidats[np.argmax(proche[candidats])])
            plus_isole = {"i": i, "voisin": int(voisin[i]), "distance": round(float(proche[i]))}

    return {"carte": carte, "dans_commune": dans_commune, "clientele": clientele, "cercles": cercles,
            "visibles": visibles, "plus_loin": plus_loin, "ecartes": ecartes, "plus_isole": plus_isole,
            "couleurs": carte.coloration(6) if carte.n else np.zeros(0, dtype=int),
            "criteres": {"habitants": habitants_min, "rayon": rayon}}


def diagramme(ville: Ville, concurrents: tuple[Concurrent, ...], habitants_min: int = 1000,
              rayon: int = 400) -> dict:
    """La vitrine de l'accueil : tout en mètres dans le repère du dessin, pour les établissements donnés."""
    a = analyser(ville, [(c.x, c.y) for c in concurrents], [c.nom for c in concurrents], habitants_min, rayon)
    carte, bornes = a["carte"], ville.bornes

    def centre(cercle):
        (x, y), = dessin([cercle["centre"]], bornes)
        return {"x": round(float(x), 1), "y": round(float(y), 1), "r": round(cercle["r"], 1)}

    loin = a["plus_loin"]
    if loin:
        lon, lat = VERS_WGS84.transform(*loin["centre"])
        loin = {**centre(loin), "lat": round(lat, 5), "lon": round(lon, 5),
                **{cle: loin[cle] for cle in ("habitants", "sommets", "hors_commune", "sans_habitants")}}
    contour = ville.contours[0]
    xmin, xmax, ymin, ymax = bornes
    x0, y0 = dessin([(contour[:, 0].min(), contour[:, 1].max())], bornes)[0]
    x1, y1 = dessin([(contour[:, 0].max(), contour[:, 1].min())], bornes)[0]
    peuples = ville.population > 0
    return {
        "nom": ville.nom,
        "cadre": [round(xmax - xmin, 1), round(ymax - ymin, 1)],
        # La commune et 400 m autour : ce que la vitrine cadre d'abord.
        "vue": [round(x0 - 400, 1), round(y0 - 400, 1), round(x1 - x0 + 800, 1), round(y1 - y0 + 800, 1)],
        "contour": [arrondi(dessin(anneau, bornes)) for anneau in ville.contours],
        "carreaux": [[*arrondi(p), round(float(h))] for p, h in
                     zip(dessin(np.column_stack((ville.population_x[peuples], ville.population_y[peuples])), bornes),
                         ville.population[peuples])],
        "sites": [{"nom": c.nom, "type": c.amenity, "cuisines": list(c.cuisines),
                   "x": p[0], "y": p[1], "couleur": int(a["couleurs"][i]), "commune": bool(a["dans_commune"][i]),
                   "clientele": round(float(a["clientele"][i])), "voisins": carte.voisins(i)}
                  for i, (c, p) in enumerate(zip(concurrents, arrondi(dessin(carte.sites, bornes))))],
        "cellules": [arrondi(dessin(carte.tuile(i), bornes)) for i in range(carte.n)],
        "triangles": carte.triangles.tolist(),
        "cercles": [[*arrondi(dessin([c[:2]], bornes)[0]), round(float(c[2]), 1)] for c in a["cercles"][a["visibles"]]],
        "plus_loin": loin,
        "ecartes": [{**centre(e), "habitants": e["habitants"]} for e in a["ecartes"]],
        "plus_isole": a["plus_isole"],
        "criteres": a["criteres"],
        "temps_ms": {cle: round(valeur, 1) for cle, valeur in carte.temps_ms.items()},
        "types": dict(sorted(Counter(c.amenity for c in ville.concurrents).items())),
        "cuisines": dict(Counter(p for c in ville.concurrents for p in c.cuisines).most_common(8)),
        # Frontières entre cellules en longitude, latitude : la carte de l'ouverture les trace en fond.
        "aretes": {"type": "MultiLineString",
                   "coordinates": [wgs84([p, q]) for p, q, _, _ in carte.segments_voronoi()]},
    }


def carte_projet(ville: Ville, concurrents: list[dict], habitants_min: int = 1000, rayon: int = 400) -> dict:
    """La carte de travail d'un projet : les concurrents de son activité (lieux typés, dans l'ordre de la réponse
    /opportunites), en GeoJSON. Chaque cellule porte l'indice de son concurrent, sa couleur et sa clientèle."""
    a = analyser(ville, [(p["x"], p["y"]) for p in concurrents], [p.get("n") for p in concurrents], habitants_min, rayon)
    carte = a["carte"]
    loin = a["plus_loin"]
    if loin:
        (lon, lat), = wgs84([loin["centre"]])
        loin = {"lat": lat, "lon": lon, "r": round(loin["r"]),
                **{cle: loin[cle] for cle in ("habitants", "sommets", "hors_commune", "sans_habitants")}}
    aretes_delaunay = [wgs84(carte.sites[[i, j]]) for i, j in carte.aretes]
    return {
        "cellules": {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [wgs84(np.vstack((tuile, tuile[:1])))]},
             "properties": {"i": i, "couleur": int(a["couleurs"][i]), "clientele": round(float(a["clientele"][i]))}}
            for i, tuile in ((i, carte.tuile(i)) for i in range(carte.n))]},
        "delaunay": {"type": "MultiLineString", "coordinates": aretes_delaunay},
        "voisins": [carte.voisins(i) for i in range(carte.n)],
        "plus_loin": loin,
        "plus_isole": a["plus_isole"],
        "criteres": a["criteres"],
        "temps_ms": {cle: round(valeur, 1) for cle, valeur in carte.temps_ms.items()},
    }
