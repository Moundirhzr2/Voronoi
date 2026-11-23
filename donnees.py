"""Chargement local, cache et téléchargement des données en EPSG:3035."""

from __future__ import annotations

import csv
import io
import json
import math
import re
import zipfile
from array import array
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from time import sleep
from threading import BoundedSemaphore, Lock
from typing import Callable, Iterable

import numpy as np
import requests
from matplotlib.path import Path as Chemin
from pyproj import Transformer


VERS_METRES = Transformer.from_crs(4326, 3035, always_xy=True)
VERS_WGS84 = Transformer.from_crs(3035, 4326, always_xy=True)
USER_AGENT = "SiteSelection/1.0 (etude d'implantation de restaurants)"
URL_GRILLE = "https://www.insee.fr/fr/statistiques/fichier/8735162/Filosofi2021_carreaux_200m_csv.zip"
GROUPES_ACTIVITE = ("commerce", "bureau", "transport", "etude", "service", "restauration")
limite_overpass = BoundedSemaphore(2)
verrou_grille = Lock()
COLONNES_PROFIL = ("ind_snv", "ind_0_3", "ind_4_10", "ind_11_17", "ind_18_24",
                   "ind_25_39", "ind_40_64", "ind_65p", "men", "men_pauv", "men_1ind")


class ErreurDonnees(ValueError):
    """Source absente, invalide ou hors du périmètre métropolitain."""


@dataclass(frozen=True)
class Concurrent:
    """Établissement OSM ; l'identifiant inclut le type pour éviter les collisions."""

    id: str
    nom: str
    x: float
    y: float
    lat: float
    lon: float
    amenity: str
    cuisines: tuple[str, ...] = ()


def normaliser_filtre(valeurs: Iterable[str] | str | None) -> tuple[str, ...] | None:
    """Accepter aussi une chaîne seule, sans la découper en caractères."""
    if valeurs is None:
        return None
    if isinstance(valeurs, str):
        valeurs = (valeurs,)
    return tuple(sorted({v.strip().casefold() for v in valeurs if v.strip()}))


@dataclass(frozen=True)
class Ville:
    """Contour Polygon (extérieur puis trous), concurrents et carreaux chargés.

    Les tableaux sont copiés et protégés contre les modifications accidentelles.
    Les carreaux extérieurs restent disponibles pour les zones de chalandise.
    """

    nom: str
    code: str
    contours: tuple[np.ndarray, ...]
    concurrents: tuple[Concurrent, ...]
    population_x: np.ndarray
    population_y: np.ndarray
    population: np.ndarray
    population_officielle: float | None = None
    doublons_fusionnes: int = 0
    sans_coordonnees: int = 0
    activite: dict[str, np.ndarray] = field(default_factory=dict)
    epiceries: list[dict] = field(default_factory=list)
    locaux: list[dict] = field(default_factory=list)
    avertissements: list[str] = field(default_factory=list)
    lieux: list[dict] = field(default_factory=list)
    profil: dict[str, np.ndarray] | None = None

    def __post_init__(self) -> None:
        anneaux = []
        for contour in self.contours:
            tableau = np.array(contour, dtype=float, copy=True)
            if (tableau.ndim != 2 or tableau.shape[1] != 2 or len(tableau) < 4
                    or not np.isfinite(tableau).all()
                    or not np.array_equal(tableau[0], tableau[-1])):
                raise ErreurDonnees("Contour invalide : anneau fermé d'au moins quatre points attendu.")
            tableau.flags.writeable = False
            anneaux.append(tableau)
        if not anneaux:
            raise ErreurDonnees("Le contour de la commune est vide.")
        object.__setattr__(self, "contours", tuple(anneaux))
        object.__setattr__(self, "concurrents", tuple(self.concurrents))
        for nom in ("population_x", "population_y", "population"):
            tableau = np.array(getattr(self, nom), dtype=float, copy=True)
            if tableau.ndim != 1 or not np.isfinite(tableau).all():
                raise ErreurDonnees("Les carreaux doivent contenir des vecteurs finis.")
            tableau.flags.writeable = False
            object.__setattr__(self, nom, tableau)
        if (len(self.population_x) != len(self.population)
                or len(self.population_y) != len(self.population)
                or np.any(self.population < 0)):
            raise ErreurDonnees("Carreaux incompatibles ou population négative.")
        if any(not all(math.isfinite(v) for v in (c.x, c.y, c.lat, c.lon))
               for c in self.concurrents):
            raise ErreurDonnees("Les coordonnées des concurrents doivent être finies.")
        if set(self.activite) - set(GROUPES_ACTIVITE):
            raise ErreurDonnees("Groupe d'activité inconnu.")
        activite = {}
        for groupe in GROUPES_ACTIVITE:
            positions = np.array(self.activite.get(groupe, np.empty((0, 2))), dtype=float, copy=True)
            if positions.ndim != 2 or positions.shape[1] != 2 or not np.isfinite(positions).all():
                raise ErreurDonnees("L'activité doit contenir des positions finies (x, y).")
            positions.flags.writeable = False
            activite[groupe] = positions
        object.__setattr__(self, "activite", activite)
        if self.profil is not None:
            profil = {}
            for nom, valeurs in self.profil.items():
                tableau = np.array(valeurs, dtype=float, copy=True)
                if tableau.shape != self.population.shape or not np.isfinite(tableau).all() or np.any(tableau < 0):
                    raise ErreurDonnees("Profil Insee incompatible avec les carreaux.")
                tableau.flags.writeable = False
                profil[nom] = tableau
            object.__setattr__(self, "profil", profil)

    @property
    def bornes(self) -> tuple[float, float, float, float]:
        """Rectangle de chargement, élargi de 2 000 m en EPSG:3035."""
        points = self.contours[0]
        return (float(points[:, 0].min() - 2000), float(points[:, 0].max() + 2000),
                float(points[:, 1].min() - 2000), float(points[:, 1].max() + 2000))

    def contient(self, positions: np.ndarray) -> np.ndarray:
        """Tester les centres dans l'extérieur, en excluant chaque trou."""
        positions = np.asarray(positions, dtype=float).reshape(-1, 2)
        masque = Chemin(self.contours[0]).contains_points(positions)
        for trou in self.contours[1:]:
            masque &= ~Chemin(trou).contains_points(positions)
        return masque

    def filtrer(self, amenities: Iterable[str] | str | None = None,
                cuisines: Iterable[str] | str | None = None) -> tuple[Concurrent, ...]:
        """OU dans chaque filtre, ET entre type et cuisine ; valeurs OSM exactes."""
        types, plats = normaliser_filtre(amenities), normaliser_filtre(cuisines)
        return tuple(c for c in self.concurrents
                     if (types is None or c.amenity.casefold() in types)
                     and (plats is None or bool(set(c.cuisines).intersection(plats))))


def centre_carreau(identifiant: str) -> tuple[float, float]:
    """Décoder le coin sud-ouest natif EPSG:3035 et décaler au centre."""
    correspondance = re.fullmatch(r"CRS3035RES200mN(\d+)E(\d+)", identifiant)
    if correspondance is None:
        raise ErreurDonnees(f"Identifiant de carreau métropolitain invalide : {identifiant!r}.")
    nord, est = map(int, correspondance.groups())
    return float(est + 100), float(nord + 100)


def telecharger_fichier(url: str, destination: Path) -> None:
    """Écrire atomiquement pour ne jamais remplacer une source par un fichier partiel."""
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporaire = destination.with_suffix(destination.suffix + ".part")
    try:
        with requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=120,
                          stream=True) as reponse:
            reponse.raise_for_status()
            with temporaire.open("wb") as fichier:
                for bloc in reponse.iter_content(1024 * 1024):
                    fichier.write(bloc)
        temporaire.replace(destination)
    except (requests.RequestException, OSError) as erreur:
        raise ErreurDonnees(f"Téléchargement impossible : {url} ({erreur}).") from erreur
    finally:
        temporaire.unlink(missing_ok=True)


def telecharger_concurrents(bornes: tuple[float, float, float, float],
                           destination: Path) -> None:
    """Interroger les deux serveurs ; le filtrage métrique exact a lieu à la lecture."""
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        bornes[0], bornes[2], bornes[1], bornes[3], densify_pts=101)
    requete = (f'[out:json][timeout:110];nwr["amenity"~"^(restaurant|fast_food|cafe)$"]'
               f'({sud},{ouest},{nord},{est});out center tags;')
    erreurs = []
    for serveur in ("https://overpass-api.de/api/interpreter",
                    "https://overpass.kumi.systems/api/interpreter"):
        try:
            with limite_overpass:
                reponse = requests.post(serveur, data={"data": requete},
                                        headers={"User-Agent": USER_AGENT}, timeout=120)
            reponse.raise_for_status()
            contenu = reponse.json()
            if "elements" not in contenu or contenu.get("remark"):
                raise ValueError("Réponse Overpass incomplète")
            destination = Path(destination)
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporaire = destination.with_suffix(".json.part")
            try:
                temporaire.write_text(json.dumps(contenu, ensure_ascii=False), encoding="utf-8")
                temporaire.replace(destination)
            finally:
                temporaire.unlink(missing_ok=True)
            return
        except (requests.RequestException, ValueError, OSError) as erreur:
            erreurs.append(str(erreur))
    raise ErreurDonnees("Échec des deux serveurs Overpass : " + " ; ".join(erreurs))


def telecharger_activite(bornes: tuple[float, float, float, float], destination: Path) -> None:
    """Conserver les pôles de passage dans le même rectangle que la population."""
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        bornes[0], bornes[2], bornes[1], bornes[3], densify_pts=101)
    cadre = f"({sud},{ouest},{nord},{est})"
    requete = (
        '[out:json][timeout:180];('
        f'nwr["shop"]{cadre};'
        f'nwr["office"]{cadre};'
        'nwr["amenity"~"^(bank|pharmacy|post_office|school|college|university|cinema|theatre|'
        'townhall|hospital|clinic|doctors|marketplace|library|bar|pub|cafe|fast_food|restaurant)$"]'
        f'{cadre};'
        f'node["highway"="bus_stop"]{cadre};'
        f'node["railway"~"^(tram_stop|station|halt)$"]{cadre};'
        f'node["public_transport"="stop_position"]{cadre};'
        f'nwr["tourism"~"^(hotel|museum|attraction)$"]{cadre};);out center tags;')
    erreurs = []
    for serveur in ("https://overpass-api.de/api/interpreter",
                    "https://overpass.kumi.systems/api/interpreter"):
        try:
            with limite_overpass:
                reponse = requests.post(serveur, data={"data": requete},
                                        headers={"User-Agent": USER_AGENT}, timeout=190)
            reponse.raise_for_status()
            contenu = reponse.json()
            if "elements" not in contenu or contenu.get("remark"):
                raise ValueError("Réponse Overpass incomplète")
            activite = []
            for element in contenu["elements"]:
                position = element if "lat" in element and "lon" in element else (element.get("center") or {})
                if position.get("lat") is None or position.get("lon") is None:
                    continue
                tags = element.get("tags", {})
                if "shop" in tags:
                    groupe = "commerce"
                elif "office" in tags:
                    groupe = "bureau"
                elif tags.get("highway") == "bus_stop" or "railway" in tags or "public_transport" in tags:
                    groupe = "transport"
                elif tags.get("amenity") in ("school", "college", "university"):
                    groupe = "etude"
                elif tags.get("amenity") in ("bar", "pub", "cafe", "fast_food", "restaurant"):
                    groupe = "restauration"
                else:
                    groupe = "service"
                activite.append({"g": groupe, "lat": position["lat"], "lon": position["lon"]})
            lire_activite(activite)
            destination = Path(destination)
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporaire = destination.with_suffix(".json.part")
            try:
                temporaire.write_text(json.dumps(activite, ensure_ascii=False), encoding="utf-8")
                temporaire.replace(destination)
            finally:
                temporaire.unlink(missing_ok=True)
            return
        except (requests.RequestException, ValueError, OSError, KeyError, TypeError) as erreur:
            erreurs.append(str(erreur))
    raise ErreurDonnees("Échec des deux serveurs Overpass : " + " ; ".join(erreurs))


def telecharger_locaux(bornes: tuple[float, float, float, float], destination: Path) -> None:
    """Séparer les commerces et vacances OSM des concurrents utilisés dans les scores."""
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        bornes[0], bornes[2], bornes[1], bornes[3], densify_pts=101)
    cadre = f"({sud},{ouest},{nord},{est})"
    requete = (
        '[out:json][timeout:180];('
        f'nwr["shop"~"^(convenience|supermarket|greengrocer|deli|grocery|general)$"]{cadre};'
        f'nwr["shop"="vacant"]{cadre};'
        f'nwr["vacant"="yes"]{cadre};'
        f'nwr["disused:shop"]{cadre};'
        f'nwr["disused:amenity"~"^(restaurant|fast_food|cafe|bar|pub)$"]{cadre};'
        ');out center tags;')
    erreurs = []
    for serveur in ("https://overpass-api.de/api/interpreter",
                    "https://overpass.kumi.systems/api/interpreter"):
        try:
            with limite_overpass:
                reponse = requests.post(serveur, data={"data": requete},
                                        headers={"User-Agent": USER_AGENT}, timeout=190)
            reponse.raise_for_status()
            contenu = reponse.json()
            if (not isinstance(contenu, dict) or not isinstance(contenu.get("elements"), list)
                    or contenu.get("remark")):
                raise ValueError("Réponse Overpass incomplète")
            locaux = []
            for element in contenu["elements"]:
                if not isinstance(element, dict):
                    raise ValueError("Élément OSM invalide")
                position = element if "lat" in element and "lon" in element else (element.get("center") or {})
                if not isinstance(position, dict):
                    raise ValueError("Centre du local OSM invalide")
                if position.get("lat") is None or position.get("lon") is None:
                    continue
                tags = element.get("tags", {})
                if not isinstance(tags, dict):
                    raise ValueError("Tags du local OSM invalides")
                vacant = (tags.get("shop") == "vacant" or tags.get("vacant") == "yes"
                          or "disused:shop" in tags or "disused:amenity" in tags)
                locaux.append({"id": f"{element['type']}/{element['id']}",
                               "genre": "vacant" if vacant else "epicerie",
                               "nom": tags.get("name") or tags.get("old_name") or "",
                               "lat": position["lat"], "lon": position["lon"],
                               "detail": tags.get("disused:shop") or tags.get("disused:amenity")
                                         or tags.get("shop") or "",
                               "rue": " ".join(tags[k] for k in ("addr:housenumber", "addr:street")
                                               if tags.get(k))})
            lire_locaux(locaux, bornes)
            destination = Path(destination)
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporaire = destination.with_suffix(".json.part")
            try:
                temporaire.write_text(json.dumps(locaux, ensure_ascii=False), encoding="utf-8")
                temporaire.replace(destination)
            finally:
                temporaire.unlink(missing_ok=True)
            return
        except (requests.RequestException, ValueError, OSError, KeyError, TypeError) as erreur:
            erreurs.append(str(erreur))
    raise ErreurDonnees("Échec des deux serveurs Overpass : " + " ; ".join(erreurs))


def lire_lieux(contenu: list[dict], bornes: tuple[float, float, float, float]) -> list[dict]:
    """Conserver les types précis sans modifier les groupes du modèle de passage."""
    if not isinstance(contenu, list):
        raise ErreurDonnees("Une liste de commerces et services est attendue.")
    lieux = []
    for point in contenu:
        if (not isinstance(point, dict) or not isinstance(point.get("t"), str)
                or re.fullmatch(r"(shop|amenity|leisure|healthcare|office|tourism)=[^=]+", point["t"]) is None
                or not isinstance(point.get("n", ""), str)
                or not isinstance(point.get("c", []), list)
                or any(not isinstance(c, str) for c in point.get("c", []))):
            raise ErreurDonnees("Type de commerce ou service invalide.")
        lat, lon = float(point["lat"]), float(point["lon"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ErreurDonnees("Coordonnées des commerces hors WGS84.")
        x, y = VERS_METRES.transform(lon, lat)
        if bornes[0] <= x <= bornes[1] and bornes[2] <= y <= bornes[3]:
            lieux.append({"t": point["t"], "n": point.get("n", ""),
                          "c": [c.strip().casefold() for c in point.get("c", [])],
                          "lat": lat, "lon": lon, "x": x, "y": y})
    return lieux


def telecharger_lieux(bornes: tuple[float, float, float, float], destination: Path) -> None:
    """Télécharger une source facultative, avec les mêmes limites Overpass que les locaux."""
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        bornes[0], bornes[2], bornes[1], bornes[3], densify_pts=101)
    cadre = f"({sud},{ouest},{nord},{est})"
    filtres = ('["shop"]',
               '["amenity"~"^(restaurant|fast_food|cafe|bar|pub|ice_cream|pharmacy|doctors|dentist|clinic|hospital|veterinary|kindergarten|childcare|school|college|university|driving_school|bank|post_office|marketplace|cinema|theatre|library)$"]',
               '["leisure"~"^(fitness_centre|sports_centre)$"]', '["healthcare"]',
               '["office"~"^(estate_agent|insurance)$"]',
               '["tourism"~"^(hotel|museum|attraction)$"]')
    requete = '[out:json][timeout:180];(' + ''.join(f'nwr{f}{cadre};' for f in filtres) + ');out center tags;'
    erreurs = []
    destination = Path(destination)
    for serveur in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
        try:
            with limite_overpass:
                reponse = requests.post(serveur, data={"data": requete},
                                        headers={"User-Agent": USER_AGENT}, timeout=190)
            reponse.raise_for_status()
            contenu = reponse.json()
            if not isinstance(contenu.get("elements"), list) or contenu.get("remark"):
                raise ValueError("Réponse Overpass incomplète")
            lieux = []
            for element in contenu["elements"]:
                position = element if "lat" in element else (element.get("center") or {})
                if position.get("lat") is None or position.get("lon") is None:
                    continue
                tags = element.get("tags", {})
                cle = next((c for c in ("shop", "amenity", "leisure", "healthcare", "office", "tourism") if tags.get(c)), None)
                if cle:
                    lieux.append({"t": f"{cle}={tags[cle]}", "n": tags.get("name") or "",
                                  "c": [c.strip().casefold() for c in tags.get("cuisine", "").split(";") if c.strip()],
                                  "lat": position["lat"], "lon": position["lon"]})
            lire_lieux(lieux, bornes)
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporaire = destination.with_suffix(".json.part")
            try:
                temporaire.write_text(json.dumps(lieux, ensure_ascii=False), encoding="utf-8")
                temporaire.replace(destination)
            finally:
                temporaire.unlink(missing_ok=True)
            return
        except (requests.RequestException, ValueError, OSError, KeyError, TypeError, AttributeError) as erreur:
            erreurs.append(str(erreur))
    raise ErreurDonnees("Échec des deux serveurs Overpass : " + " ; ".join(erreurs))


def telecharger_sirene(code: str, destination: Path) -> None:
    """Publier le cache seulement après réception de toutes les pages des deux activités."""
    etablissements = {}
    for naf in ("56.10A", "56.10C"):
        page, pages = 1, 1
        while page <= pages:
            url = (f"https://recherche-entreprises.api.gouv.fr/search?activite_principale={naf}"
                   f"&code_commune={code}&per_page=25&page={page}")
            for essai in range(5):
                try:
                    reponse = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=30)
                    reponse.raise_for_status()
                    contenu = reponse.json()
                    pages = contenu["total_pages"]
                    if not isinstance(pages, int) or pages < 0 or not isinstance(contenu["results"], list):
                        raise ValueError("Réponse SIRENE incomplète")
                    for resultat in contenu["results"]:
                        if (not isinstance(resultat, dict)
                                or not isinstance(resultat.get("matching_etablissements", []), list)):
                            raise ValueError("Résultat SIRENE invalide")
                        for etablissement in resultat.get("matching_etablissements", []):
                            if not isinstance(etablissement, dict):
                                raise ValueError("Établissement SIRENE invalide")
                            if (etablissement.get("commune") == code
                                    and etablissement.get("activite_principale") in ("56.10A", "56.10C")):
                                etablissements[etablissement["siret"]] = {
                                    cle: etablissement.get(cle) for cle in
                                    ("siret", "activite_principale", "date_creation", "date_fermeture",
                                     "etat_administratif", "latitude", "longitude", "adresse")}
                    break
                except (requests.RequestException, ValueError, KeyError, TypeError) as erreur:
                    if essai == 4:
                        raise ErreurDonnees(f"Téléchargement SIRENE impossible : {url} ({erreur}).") from erreur
                    sleep(2 + 3 * essai)
            page += 1
            sleep(0.2)
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporaire = destination.with_suffix(".json.part")
    try:
        temporaire.write_text(json.dumps(list(etablissements.values()), ensure_ascii=False), encoding="utf-8")
        temporaire.replace(destination)
    except OSError as erreur:
        raise ErreurDonnees(f"Écriture du cache SIRENE impossible : {erreur}.") from erreur
    finally:
        temporaire.unlink(missing_ok=True)


def lire_locaux(contenu: list[dict], bornes: tuple[float, float, float, float]
                ) -> tuple[list[dict], list[dict]]:
    """Écarter les centres hors du rectangle métrique, comme les restaurants OSM."""
    if not isinstance(contenu, list):
        raise ErreurDonnees("Une liste de locaux OSM est attendue.")
    epiceries, locaux = [], []
    usages = {"restaurant": "restaurant", "fast_food": "restauration rapide", "cafe": "café",
              "bar": "bar", "pub": "bar", "vacant": "", "yes": ""}
    for point in contenu:
        if not isinstance(point, dict) or point.get("genre") not in ("epicerie", "vacant"):
            raise ErreurDonnees("Genre de local OSM inconnu.")
        lat, lon = float(point["lat"]), float(point["lon"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ErreurDonnees("Coordonnées des locaux hors WGS84.")
        x, y = VERS_METRES.transform(lon, lat)
        if not (bornes[0] <= x <= bornes[1] and bornes[2] <= y <= bornes[3]):
            continue
        detail = point.get("detail") or ""
        commun = {"id": point["id"], "nom": point.get("nom") or "", "lat": lat, "lon": lon}
        if point["genre"] == "epicerie":
            epiceries.append({**commun, "type": detail})
        else:
            locaux.append({**commun, "source": "osm", "ancien": usages.get(detail, detail),
                           "adresse": point.get("rue") or "", "depuis": None})
    return epiceries, locaux


def lire_sirene(contenu: list[dict], bornes: tuple[float, float, float, float],
                date_reference: date | None = None) -> list[dict]:
    """Une fermeture récente n'est un indice que sans restaurant actif au même endroit."""
    if not isinstance(contenu, list):
        raise ErreurDonnees("Une liste d'établissements SIRENE est attendue.")
    reference = date_reference if date_reference is not None else date.today()
    actifs, fermes = [], []
    usages = {"56.10A": "restaurant", "56.10C": "restauration rapide"}
    for point in contenu:
        if not isinstance(point, dict):
            raise ErreurDonnees("Établissement SIRENE invalide.")
        if point.get("activite_principale") not in usages:
            continue
        try:
            lat, lon = float(point.get("latitude")), float(point.get("longitude"))
        except (ValueError, TypeError):
            continue
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        position = VERS_METRES.transform(lon, lat)
        if point.get("etat_administratif") == "A":
            actifs.append(position)
            continue
        if point.get("etat_administratif") != "F":
            continue
        try:
            fermeture = date.fromisoformat(point.get("date_fermeture"))
        except (ValueError, TypeError):
            continue
        adresse = point.get("adresse") or ""
        if (not 0 <= (reference - fermeture).days <= 730
                or re.search(r"\b(BP|CS|CHEZ|DOMICILI)", adresse, re.IGNORECASE)):
            continue
        x, y = position
        if not (bornes[0] <= x <= bornes[1] and bornes[2] <= y <= bornes[3]):
            continue
        fermes.append((position, {"id": f"sirene/{point['siret']}", "source": "sirene",
                                 "lat": lat, "lon": lon, "nom": "",
                                 "ancien": usages[point["activite_principale"]],
                                 "adresse": adresse.title(), "depuis": fermeture.isoformat()}))
    retenus = []
    for position, local in sorted(fermes, key=lambda p: p[1]["depuis"], reverse=True):
        if (any(math.dist(position, actif) <= 20 for actif in actifs)
                or any(math.dist(position, autre) < 10 for autre, _ in retenus)):
            continue
        retenus.append((position, local))
    return [local for _, local in retenus]


def fusionner_locaux(osm: list[dict], sirene: list[dict]) -> list[dict]:
    """Préférer le relevé OSM et compléter l'ancien usage seulement s'il est inconnu."""
    locaux = [dict(local) for local in osm]
    positions = [VERS_METRES.transform(local["lon"], local["lat"]) for local in locaux]
    for local in sirene:
        position = VERS_METRES.transform(local["lon"], local["lat"])
        indice = min(range(len(positions)), key=lambda i: math.dist(position, positions[i]), default=None)
        if indice is not None and math.dist(position, positions[indice]) <= 15:
            for cle in ("depuis", "ancien"):
                if not locaux[indice][cle]:
                    locaux[indice][cle] = local[cle]
        else:
            locaux.append(local)
    for local in locaux:
        if not local["ancien"]:
            local["ancien"] = "commerce"
    return locaux


def lire_activite(contenu: list[dict]) -> dict[str, np.ndarray]:
    """Valider le cache WGS84 avant de compter des points en mètres."""
    if not isinstance(contenu, list):
        raise ErreurDonnees("Une liste de points d'activité est attendue.")
    groupes = {groupe: [] for groupe in GROUPES_ACTIVITE}
    for point in contenu:
        if not isinstance(point, dict) or point.get("g") not in groupes:
            raise ErreurDonnees("Groupe d'activité inconnu.")
        lat, lon = float(point["lat"]), float(point["lon"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ErreurDonnees("Coordonnées d'activité hors WGS84.")
        groupes[point["g"]].append(VERS_METRES.transform(lon, lat))
    return {groupe: np.asarray(positions, dtype=float).reshape(-1, 2)
            for groupe, positions in groupes.items()}


def lire_concurrents(contenu: dict, bornes: tuple[float, float, float, float]
                     ) -> tuple[tuple[Concurrent, ...], int, int]:
    """Garder le premier site à moins de 1 m, en comparant les neuf cases voisines."""
    retenus, cases = [], {}
    fusionnes = absents = 0
    for element in contenu["elements"]:
        coordonnees = element if element.get("type") == "node" else (element.get("center") or {})
        if coordonnees.get("lat") is None or coordonnees.get("lon") is None:
            absents += 1
            continue
        lat, lon = float(coordonnees["lat"]), float(coordonnees["lon"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ErreurDonnees("Coordonnées OSM hors WGS84.")
        x, y = VERS_METRES.transform(lon, lat)
        if not (bornes[0] <= x <= bornes[1] and bornes[2] <= y <= bornes[3]):
            continue
        case = math.floor(x), math.floor(y)
        proches = (i for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                   for i in cases.get((case[0] + dx, case[1] + dy), ()))
        if any(math.hypot(x - retenus[i].x, y - retenus[i].y) <= 1 for i in proches):
            fusionnes += 1
            continue
        tags = element.get("tags", {})
        plats = tuple(dict.fromkeys(c.strip().casefold()
                                   for c in tags.get("cuisine", "").split(";") if c.strip()))
        identifiant = f"{element['type']}/{element['id']}"
        cases.setdefault(case, []).append(len(retenus))
        retenus.append(Concurrent(identifiant, tags.get("name") or "Sans nom", x, y,
                                  lat, lon, tags.get("amenity", ""), plats))
    return tuple(retenus), fusionnes, absents


def _grille_nationale(archive: Path, chemin: Path, rafraichir: bool = False) -> np.ndarray:
    """Lire le CSV national une seule fois et le garder en binaire (x, y, habitants).

    Relire 467 Mo de CSV coûtait environ 45 s par nouvelle ville ; le tableau binaire
    (environ 30 Mo) se charge en une fraction de seconde. Le float32 reste exact : les
    coordonnées sont des entiers inférieurs à 2**24 et les habitants des demi-unités.
    """
    if chemin.exists() and not rafraichir:
        return np.load(chemin)
    lignes = []
    with zipfile.ZipFile(archive) as zippe:
        with zippe.open("carreaux_200m_met.csv") as source:
            lecteur = csv.reader(io.TextIOWrapper(source, encoding="utf-8-sig", newline=""))
            entete = next(lecteur)
            colonne_id, colonne_ind = entete.index("idcar_200m"), entete.index("ind")
            for ligne in lecteur:
                x, y = centre_carreau(ligne[colonne_id])
                habitants = float(ligne[colonne_ind])
                if not math.isfinite(habitants) or habitants < 0:
                    raise ErreurDonnees("Population INSEE négative ou non finie.")
                lignes.append((x, y, habitants))
    grille = np.asarray(lignes, dtype=np.float32).reshape(-1, 3)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    temporaire = chemin.with_suffix(".part.npy")
    np.save(temporaire, grille)
    temporaire.replace(chemin)
    return grille


def _profil_national(archive: Path, chemin: Path) -> np.ndarray:
    """Garder l'ordre du CSV national et limiter la mémoire pendant sa lecture."""
    if not chemin.exists():
        colonnes = ("ind_snv", "ind_0_3", "ind_4_5", "ind_6_10", "ind_11_17", "ind_18_24",
                    "ind_25_39", "ind_40_54", "ind_55_64", "ind_65_79", "ind_80p", "men", "men_pauv", "men_1ind")
        valeurs = array("f")
        with zipfile.ZipFile(archive) as zippe, zippe.open("carreaux_200m_met.csv") as source:
            lecteur = csv.reader(io.TextIOWrapper(source, encoding="utf-8-sig", newline=""))
            entete = next(lecteur)
            indices = [entete.index(c) for c in colonnes]
            for ligne in lecteur:
                v = [float(ligne[i]) for i in indices]
                valeurs.extend((v[0], v[1], v[2] + v[3], v[4], v[5], v[6], v[7] + v[8],
                                v[9] + v[10], v[11], v[12], v[13]))
        tableau = np.frombuffer(valeurs, dtype=np.float32).reshape(-1, len(COLONNES_PROFIL))
        if not np.isfinite(tableau).all() or np.any(tableau < 0):
            raise ErreurDonnees("Profil Insee négatif ou non fini.")
        chemin.parent.mkdir(parents=True, exist_ok=True)
        temporaire = chemin.with_suffix(".part.npy")
        try:
            np.save(temporaire, tableau)
            temporaire.replace(chemin)
        finally:
            temporaire.unlink(missing_ok=True)
    return np.load(chemin, mmap_mode="r")


def lire_profil(archive: Path, dossier_cache: Path, x: np.ndarray, y: np.ndarray) -> dict | None:
    """Aligner aussi les anciens CSV de ville ; une source manquante reste facultative."""
    chemin = dossier_cache / "france_200m_profil.npy"
    if not chemin.exists() and not archive.exists():
        return None
    with verrou_grille:
        profils = _profil_national(archive, chemin)
        national = dossier_cache / "france_200m.npy"
        grille = np.load(national, mmap_mode="r") if national.exists() else _grille_nationale(archive, national)
    if profils.shape != (len(grille), len(COLONNES_PROFIL)):
        raise ErreurDonnees("Les caches nationaux Insee ne sont pas alignés.")
    garde = ((grille[:, 0] >= x.min()) & (grille[:, 0] <= x.max())
             & (grille[:, 1] >= y.min()) & (grille[:, 1] <= y.max()))
    indices = {tuple(grille[i, :2]): i for i in np.flatnonzero(garde)}
    selection = profils[[indices[(px, py)] for px, py in zip(x, y)]]
    if not np.isfinite(selection).all() or np.any(selection < 0):
        raise ErreurDonnees("Profil Insee négatif ou non fini.")
    return {nom: selection[:, i] for i, nom in enumerate(COLONNES_PROFIL)}


def lire_population(archive: Path, cache: Path,
                    bornes: tuple[float, float, float, float],
                    rafraichir: bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Parcourir une seule fois le CSV national sans extraction sur disque."""
    if cache.exists() and not rafraichir:
        with cache.open(encoding="utf-8", newline="") as fichier:
            lecteur = csv.reader(fichier)
            if next(lecteur, None) != ["x", "y", "ind"]:
                raise ErreurDonnees(f"Entête du cache invalide : {cache}.")
            lignes = [tuple(map(float, ligne)) for ligne in lecteur]
    else:
        grille = _grille_nationale(archive, cache.parent / "france_200m.npy", rafraichir)
        garde = ((grille[:, 0] >= bornes[0]) & (grille[:, 0] <= bornes[1])
                 & (grille[:, 1] >= bornes[2]) & (grille[:, 1] <= bornes[3]))
        lignes = grille[garde].astype(float).tolist()
        cache.parent.mkdir(parents=True, exist_ok=True)
        temporaire = cache.with_suffix(".csv.part")
        try:
            with temporaire.open("w", encoding="utf-8", newline="") as fichier:
                auteur = csv.writer(fichier)
                auteur.writerow(("x", "y", "ind"))
                auteur.writerows(lignes)
            temporaire.replace(cache)
        finally:
            temporaire.unlink(missing_ok=True)
    tableau = np.asarray(lignes, dtype=float).reshape(-1, 3)
    if not len(tableau) or not np.any(tableau[:, 2] > 0):
        raise ErreurDonnees("Aucune population dans la zone de chargement.")
    return tableau[:, 0], tableau[:, 1], tableau[:, 2]


def charger_ville(code_insee: str, dossier: str | Path = "data",
                  rafraichir: bool = False, date_reference: date | None = None, *,
                  progres: Callable[[str, str], None] | None = None) -> Ville:
    """Charger les sources locales ; télécharger seulement si absentes ou sur demande."""
    code = str(code_insee).upper()
    if code.startswith(("97", "98")):
        raise ErreurDonnees("Outre-mer hors périmètre : seule la grille métropolitaine EPSG:3035 est prise en charge.")
    if re.fullmatch(r"(?:\d{5}|2[AB]\d{3})", code) is None:
        raise ErreurDonnees("Code INSEE attendu sur cinq caractères (Corse : 2A ou 2B).")
    dossier = Path(dossier)
    brut = dossier / "brut"
    contour = brut / f"commune_{code}.geojson"
    osm = brut / f"osm_{code}.json"
    activite = brut / f"activite_{code}.json"
    archive = brut / "filosofi2021_200m_csv.zip"
    cache = dossier / "cache" / f"population_{code}.csv"
    verrou_progres = Lock()

    def signaler(etape, etat):
        if progres is not None:
            with verrou_progres:
                try:
                    progres(etape, etat)
                except Exception:
                    pass

    def executer(etape, present, travail):
        if not present:
            signaler(etape, "en_cours")
        try:
            resultat = travail()
        except Exception:
            signaler(etape, "erreur")
            raise
        signaler(etape, "fait")
        return resultat

    ville = None
    try:
        if rafraichir or not contour.exists():
            signaler("contour", "en_cours")
            telecharger_fichier(f"https://geo.api.gouv.fr/communes/{code}?fields=nom,code,population,centre,contour&format=geojson&geometry=contour", contour)
        contenu = json.loads(contour.read_text(encoding="utf-8-sig"))
        if contenu["type"] != "Feature" or contenu["geometry"]["type"] != "Polygon":
            raise ErreurDonnees("Un Feature GeoJSON Polygon est attendu pour la commune.")
        proprietes = contenu["properties"]
        if proprietes["code"] != code:
            raise ErreurDonnees("Le code du contour ne correspond pas à la commune demandée.")
        anneaux = []
        for anneau in contenu["geometry"]["coordinates"]:
            positions = np.asarray(anneau, dtype=float)
            x, y = VERS_METRES.transform(positions[:, 0], positions[:, 1])
            anneaux.append(np.column_stack((x, y)))
        ville = Ville(proprietes["nom"], code, tuple(anneaux), (),
                      np.array([]), np.array([]), np.array([]), proprietes.get("population"))
        signaler("contour", "fait")

        def restaurants():
            if rafraichir or not osm.exists():
                telecharger_concurrents(ville.bornes, osm)
            return lire_concurrents(json.loads(osm.read_text(encoding="utf-8-sig")), ville.bornes)

        def activites():
            if rafraichir or not activite.exists():
                telecharger_activite(ville.bornes, activite)
            return lire_activite(json.loads(activite.read_text(encoding="utf-8-sig")))

        def habitants():
            if cache.exists() and not rafraichir:
                return lire_population(archive, cache, ville.bornes)
            # L'archive et le binaire nationaux sont partagés entre les communes.
            with verrou_grille:
                if rafraichir or (not cache.exists() and not archive.exists()):
                    telecharger_fichier(URL_GRILLE, archive)
                return lire_population(archive, cache, ville.bornes, rafraichir)

        def optionnelle(etape, chemin, telechargement, parametre, libelle):
            avertissements = []
            echec = False
            try:
                if rafraichir or not chemin.exists():
                    signaler(etape, "en_cours")
                    try:
                        telechargement(parametre, chemin)
                    except (ErreurDonnees, requests.RequestException, OSError):
                        echec = True
                        signaler(etape, "erreur")
                        if not chemin.exists():
                            return [], [f"{libelle} indisponibles pour cette ville (téléchargement impossible)."]
                        avertissements.append(f"{libelle} : actualisation impossible, données en cache conservées.")
                contenu = json.loads(chemin.read_text(encoding="utf-8-sig"))
                source = (lire_locaux(contenu, ville.bornes) if etape == "locaux" else
                          lire_lieux(contenu, ville.bornes) if etape == "lieux" else
                          lire_sirene(contenu, ville.bornes, date_reference))
                if not echec:
                    signaler(etape, "fait")
                return source, avertissements
            except (ErreurDonnees, OSError, ValueError, KeyError, TypeError):
                signaler(etape, "erreur")
                avertissements.append(f"{libelle} indisponibles pour cette ville (source invalide).")
                return [], avertissements

        with ThreadPoolExecutor(max_workers=6) as threads:
            taches = [threads.submit(executer, etape, present and not rafraichir, travail)
                      for etape, present, travail in (("restaurants", osm.exists(), restaurants),
                                                     ("activite", activite.exists(), activites),
                                                     ("habitants", cache.exists() or archive.exists(), habitants))]
            facultatives = [threads.submit(optionnelle, etape, chemin, telechargement, parametre, libelle)
                           for etape, chemin, telechargement, parametre, libelle in (
                               ("locaux", brut / f"locaux_{code}.json", telecharger_locaux,
                                ville.bornes, "Locaux OSM et épiceries"),
                               ("sirene", brut / "sirene" / f"sirene_{code}.json", telecharger_sirene,
                                code, "Locaux SIRENE"),
                               ("lieux", brut / f"lieux_{code}.json", telecharger_lieux,
                                ville.bornes, "Commerces et services par type"))]
            concurrents, fusionnes, absents = taches[0].result()
            groupes = taches[1].result()
            x, y, population = taches[2].result()
            sources, avertissements = [], []
            for tache in facultatives:
                source, messages = tache.result()
                sources.append(source)
                avertissements.extend(messages)
        epiceries, locaux_osm = sources[0] if sources[0] else ([], [])
        locaux = fusionner_locaux(locaux_osm, sources[1])
        if locaux:
            avertissements.append("Locaux probablement libres, à vérifier : la disponibilité à la location n'est pas garantie.")
        profil = None
        try:
            profil = lire_profil(archive, dossier / "cache", x, y)
        except (ErreurDonnees, OSError, ValueError, KeyError, TypeError, IndexError, csv.Error, zipfile.BadZipFile):
            avertissements.append("Profil des habitants indisponible : calcul avec la population totale.")
        return Ville(ville.nom, code, ville.contours, concurrents, x, y, population,
                     ville.population_officielle, fusionnes, absents, groupes,
                     epiceries, locaux, avertissements, sources[2], profil)
    except ErreurDonnees:
        if ville is None:
            signaler("contour", "erreur")
        raise
    except (OSError, ValueError, KeyError, TypeError, IndexError, csv.Error,
            zipfile.BadZipFile, requests.RequestException) as erreur:
        if ville is None:
            signaler("contour", "erreur")
        raise ErreurDonnees(f"Sources de la commune {code} invalides : {erreur}.") from erreur
