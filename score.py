"""Le passage suit l'activité OSM ; le quartier mesure la population accessible.

Pour le quartier, chaque habitant rejoint le restaurant le plus proche en ligne
droite. Une ouverture capte les centres de carreaux strictement plus proches d'elle,
pondérés par leurs habitants. La cellule entière mesure ce transfert ; le score
le limite à rayon_max. Les habitants de toute la zone chargée sont comptés.
"""

from __future__ import annotations

import math
from typing import Iterable, Sequence

import numpy as np

from donnees import Concurrent, Ville, VERS_WGS84, normaliser_filtre
from geometrie import Carte


# Ajustement du 2026-11-11 : régression logistique sur les log1p des comptages à
# 300 m, standardisés ; 296 ouvertures face aux carreaux peuplés décalés de trois villes.
PASSAGE_RAYON = 300.0
PASSAGE_GROUPES = ("commerce", "bureau", "transport", "etude")
PASSAGE_MOYENNE = {"commerce": 1.4006, "bureau": 0.7966, "transport": 1.7928, "etude": 0.6553}
PASSAGE_ECART = {"commerce": 1.2814, "bureau": 0.9286, "transport": 0.923, "etude": 0.678}
PASSAGE_COEF = {"commerce": 0.25, "bureau": -0.002, "transport": 0.432, "etude": 0.097}


class ErreurScore(ValueError):
    """Paramètres de calcul invalides ou population absente."""


def _verifier_population(ville: Ville) -> None:
    if not np.any(ville.population > 0):
        raise ErreurScore("Aucune population dans la zone de chargement.")


def _positions(concurrents: Sequence[Concurrent]) -> np.ndarray:
    positions = np.array([(c.x, c.y) for c in concurrents], dtype=float).reshape(-1, 2)
    if not np.isfinite(positions).all():
        raise ErreurScore("Coordonnées des concurrents non finies.")
    return positions


def ajouter_reseau(concurrents: Sequence[Concurrent],
                   reseau: Sequence[tuple[float, float]] | None = None) -> tuple[Concurrent, ...]:
    """Conserver les indices concurrents et placer les sites propres à leur suite."""
    positions = np.asarray(reseau if reseau is not None else [], dtype=float)
    if positions.size == 0:
        positions = np.empty((0, 2))
    if positions.ndim != 2 or positions.shape[1] != 2 or not np.isfinite(positions).all():
        raise ErreurScore("Le réseau doit contenir des positions finies (x, y).")
    return tuple(concurrents) + tuple(Concurrent(str(i), "", float(x), float(y), 0, 0, "")
                                       for i, (x, y) in enumerate(positions))


def distances_actuelles(ville: Ville, concurrents: Sequence[Concurrent]
                        ) -> tuple[np.ndarray, np.ndarray]:
    """Distances exactes ; égalité attribuée au premier concurrent, absence : inf et -1."""
    _verifier_population(ville)
    positions = _positions(concurrents)
    distances = np.full(len(ville.population), np.inf)
    indices = np.full(len(ville.population), -1, dtype=np.int64)
    # Des blocs sur les deux axes bornent aussi la mémoire pour un très grand réseau.
    for debut in range(0, len(distances), 2048):
        fin = min(debut + 2048, len(distances))
        for premier in range(0, len(positions), 2048):
            sites = positions[premier:premier + 2048]
            matrice = np.hypot(ville.population_x[debut:fin, None] - sites[:, 0],
                               ville.population_y[debut:fin, None] - sites[:, 1])
            proches = matrice.argmin(axis=1)
            minima = matrice[np.arange(fin - debut), proches]
            mieux = minima < distances[debut:fin]
            distances[debut:fin][mieux] = minima[mieux]
            indices[debut:fin][mieux] = premier + proches[mieux]
    return distances, indices


def candidats_cercles(ville: Ville, concurrents: Sequence[Concurrent]) -> np.ndarray:
    """Centres circonscrits intérieurs ; la grille remplace un ensemble sans triangle."""
    _verifier_population(ville)
    if len(np.unique(_positions(concurrents), axis=0)) < 3:
        return candidats_grille(ville)
    carte = Carte(concurrents, ville.bornes)
    if not len(carte.triangles):
        return candidats_grille(ville)
    centres = carte.cercles_circonscrits()[:, :2]
    return np.unique(centres[ville.contient(centres)], axis=0)


def candidats_grille(ville: Ville) -> np.ndarray:
    """Référence exhaustive : chaque centre de carreau peuplé dans la commune."""
    _verifier_population(ville)
    positions = np.column_stack((ville.population_x, ville.population_y))
    return positions[(ville.population > 0) & ville.contient(positions)]


def points_reference(ville: Ville) -> np.ndarray:
    """Décaler les centres pour ne pas avantager la référence par sa distance nulle."""
    centres = candidats_grille(ville)
    return centres + np.random.default_rng(0).uniform(-100, 100, centres.shape)


def activite_autour(ville: Ville, points: np.ndarray) -> dict[str, np.ndarray]:
    """Borner la mémoire sur les deux axes pour les communes riches en points OSM."""
    points = np.asarray(points, dtype=float)
    if points.size == 0:
        points = np.empty((0, 2))
    if points.ndim != 2 or points.shape[1] != 2 or not np.isfinite(points).all():
        raise ErreurScore("Les points doivent être un tableau fini de positions (x, y).")
    comptages = {}
    for groupe, positions in ville.activite.items():
        nombres = np.zeros(len(points), dtype=np.int64)
        for debut in range(0, len(points), 2048):
            bloc = points[debut:debut + 2048]
            for premier in range(0, len(positions), 2048):
                sites = positions[premier:premier + 2048]
                distances = np.hypot(bloc[:, 0, None] - sites[:, 0],
                                     bloc[:, 1, None] - sites[:, 1])
                nombres[debut:debut + len(bloc)] += np.count_nonzero(distances <= PASSAGE_RAYON, axis=1)
        comptages[groupe] = nombres
    return comptages


def _passage(comptages: dict[str, np.ndarray]) -> np.ndarray:
    """Partager la formule avec l'évaluation sans recompter les points OSM."""
    return sum(PASSAGE_COEF[groupe] * (np.log1p(comptages[groupe]) - PASSAGE_MOYENNE[groupe])
               / PASSAGE_ECART[groupe] for groupe in PASSAGE_GROUPES)


def passage(ville: Ville, points: np.ndarray) -> np.ndarray:
    """Estimer l'attractivité de passage avec les coefficients validés sur les ouvertures."""
    return _passage(activite_autour(ville, points))


def evaluer(ville: Ville, concurrents: Sequence[Concurrent], candidats: np.ndarray,
            rayon_max: float | None = 1000.0,
            reseau: Sequence[tuple[float, float]] | None = None) -> list[dict]:
    """Évaluer chaque site ; distances sans concurrent et gain associé : None en JSON.

    Sans concurrent, aucun établissement ne perd de clientèle : la liste des pertes
    est vide, même lorsque le site capte des habitants jusque-là sans affectation.
    """
    if rayon_max is not None and (not math.isfinite(rayon_max) or rayon_max < 0):
        raise ErreurScore("Le rayon doit être fini et positif ou nul, ou None.")
    candidats = np.asarray(candidats, dtype=float)
    if candidats.size == 0:
        candidats = np.empty((0, 2))
    if candidats.ndim != 2 or candidats.shape[1] != 2 or not np.isfinite(candidats).all():
        raise ErreurScore("Les candidats doivent être un tableau fini de positions (x, y).")
    etablissements = ajouter_reseau(concurrents, reseau)
    distances, indices = distances_actuelles(ville, etablissements)
    positions = _positions(etablissements)
    comptages = activite_autour(ville, candidats)
    scores_passage = _passage(comptages)
    resultats = []
    for i, (x, y) in enumerate(candidats):
        nouvelles = np.hypot(ville.population_x - x, ville.population_y - y)
        cellule = nouvelles < distances
        captes = cellule if rayon_max is None else cellule & (nouvelles <= rayon_max)
        population_captee = float(ville.population[captes].sum())
        pertes = (np.bincount(indices[captes], weights=ville.population[captes],
                              minlength=len(etablissements)) if len(etablissements) else np.array([]))
        touches = [{"indice": int(i), "nom": concurrents[i].nom, "population_perdue": float(pertes[i])}
                   for i in sorted(np.flatnonzero(pertes[:len(concurrents)] > 0),
                                   key=lambda i: (-pertes[i], i))]
        pertes_reseau = pertes[len(concurrents):]
        cannibalisation = float(pertes_reseau.sum())
        reseau_touche = [{"indice": int(i), "population_perdue": float(pertes_reseau[i])}
                        for i in sorted(np.flatnonzero(pertes_reseau > 0),
                                        key=lambda i: (-pertes_reseau[i], i))]
        rayon = float(np.hypot(positions[:, 0] - x, positions[:, 1] - y).min()) if len(positions) else None
        gain = (float(np.dot((distances - nouvelles)[captes], ville.population[captes]) / population_captee)
                if population_captee and len(etablissements) else (0.0 if len(etablissements) else None))
        lon, lat = VERS_WGS84.transform(float(x), float(y))
        resultats.append({"x": float(x), "y": float(y), "lat": lat, "lon": lon,
                          "passage": float(scores_passage[i]),
                          "activite": {groupe: int(comptages[groupe][i])
                                       for groupe in (*PASSAGE_GROUPES, "restauration")},
                          "population_cellule": float(ville.population[cellule].sum()),
                          "population_captee": population_captee, "rayon_vide": rayon,
                          "population_nette": population_captee - cannibalisation,
                          "cannibalisation": cannibalisation, "reseau_touche": reseau_touche,
                          "gain_distance_moyen": gain, "concurrents_touches": touches})
    return resultats


def classer(resultats: Iterable[dict], n: int = 5, ecart_min: float = 400.0,
            cle: str | None = None) -> list[dict]:
    """Garder les départages historiques et l'espacement après le critère choisi."""
    if not isinstance(n, (int, np.integer)) or n < 0:
        raise ErreurScore("Le nombre de sites doit être un entier positif ou nul.")
    if not math.isfinite(ecart_min) or ecart_min < 0:
        raise ErreurScore("L'écart minimal doit être fini et positif ou nul.")
    ordre = sorted(resultats, key=lambda r: ((-r[cle],) if cle else ()) +
                   (-r.get("population_nette", r["population_captee"]),
                   -(r["rayon_vide"] if r["rayon_vide"] is not None else math.inf), r["x"], r["y"]))
    retenus = []
    for site in ordre:
        if len(retenus) >= n:
            break
        if all(math.hypot(site["x"] - r["x"], site["y"] - r["y"]) >= ecart_min for r in retenus):
            retenus.append(site)
    return retenus


def recommander(ville: Ville, amenities: Iterable[str] | str | None = None,
                cuisines: Iterable[str] | str | None = None, n: int = 5,
                methode: str = "grille", rayon_max: float | None = 1000.0,
                ecart_min: float = 400.0,
                reseau: Sequence[tuple[float, float]] | None = None,
                concept: str = "passage") -> dict:
    """Point d'entrée de l'API ; sortie composée uniquement de types JSON natifs.

    La grille garde les mêmes candidats pour les deux concepts. Pour le quartier,
    le meilleur centre de cercle vide à Mulhouse ne capte que 74 % des habitants du
    meilleur carreau : l'éloignement des concurrents ne suffit pas à mesurer la demande.
    """
    if concept not in ("passage", "quartier"):
        raise ErreurScore("Concept attendu : passage ou quartier.")
    if methode not in ("cercles", "grille"):
        raise ErreurScore("Méthode attendue : cercles ou grille.")
    _verifier_population(ville)
    amenities, cuisines = normaliser_filtre(amenities), normaliser_filtre(cuisines)
    concurrents = ville.filtrer(amenities, cuisines)
    etablissements = ajouter_reseau(concurrents, reseau)
    avertissements = []
    effective = methode
    if methode == "cercles":
        distincts = len(np.unique(_positions(etablissements), axis=0))
        if distincts < 3:
            avertissements.append("Moins de trois concurrents distincts : repli sur la grille.")
            effective = "grille"
        elif not len(Carte(etablissements, ville.bornes).triangles):
            avertissements.append("Concurrents colinéaires : aucun triangle, repli sur la grille.")
            effective = "grille"
    candidats = candidats_grille(ville) if effective == "grille" else candidats_cercles(ville, etablissements)
    if not len(candidats):
        avertissements.append("Aucun candidat intérieur à la commune pour cette méthode.")
    if not etablissements:
        avertissements.append("Aucun concurrent : rayon vide et gain de distance indéfinis ; aucune perte attribuable.")
    interieur = ville.contient(np.column_stack((ville.population_x, ville.population_y)))
    resultats = evaluer(ville, concurrents, candidats, rayon_max, reseau)
    return {"ville": {"nom": ville.nom, "code": ville.code,
                      "population_officielle": ville.population_officielle},
            "parametres": {"amenities": list(amenities) if amenities is not None else None,
                           "concept": concept,
                           "cuisines": list(cuisines) if cuisines is not None else None,
                           "n": int(n), "methode": methode, "methode_effective": effective,
                           "rayon_max": rayon_max, "ecart_min": ecart_min,
                           "reseau": len(etablissements) - len(concurrents),
                           "population_score": "zone de chargement"},
            "comptages": {"concurrents": len(concurrents), "carreaux": len(ville.population),
                          "reseau": len(etablissements) - len(concurrents),
                          "residents_commune": float(ville.population[interieur].sum()),
                          "residents_zone": float(ville.population.sum()),
                          "candidats_evalues": len(candidats), "doublons_fusionnes": ville.doublons_fusionnes,
                          "sans_coordonnees": ville.sans_coordonnees},
            "avertissements": avertissements,
            "sites": classer(resultats, n, ecart_min, cle="passage" if concept == "passage" else None)}
