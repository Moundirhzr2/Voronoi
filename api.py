"""API cartographique ; chargements et calculs exécutés dans les threads FastAPI."""

from __future__ import annotations

from collections import Counter, OrderedDict
from datetime import datetime, timezone
import json
from hashlib import sha256
from html import escape, unescape
import math
from pathlib import Path
import re
from threading import Lock
from typing import Literal
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
import numpy as np
import requests
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.exceptions import HTTPException
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, QueryParams, URL
from starlette.middleware.gzip import GZipMiddleware

from donnees import (Concurrent, ErreurDonnees, Ville, VERS_METRES, VERS_WGS84, charger_ville,
                     normaliser_filtre)
import projets
from projets import Position, Projet
import score
import activites
import diagramme
import opportunite


DOSSIER = Path(__file__).resolve().parent
ATTRIBUTION = "Données © contributeurs OpenStreetMap (ODbL) · Insee, Filosofi 2021"
app = FastAPI(debug=False)
villes: dict[str, tuple[Ville, JSONResponse]] = {}
recommandations: OrderedDict[tuple, JSONResponse] = OrderedDict()
notes: OrderedDict[tuple, JSONResponse] = OrderedDict()
diagrammes: OrderedDict[tuple, JSONResponse] = OrderedDict()
cartes_projet: OrderedDict[tuple, tuple[int, JSONResponse]] = OrderedDict()
distributions: OrderedDict[tuple, dict[str, np.ndarray]] = OrderedDict()
verrou_villes = Lock()
verrous_communes: dict[str, Lock] = {}
chargements: dict[str, dict] = {}
verrou_chargements = Lock()
verrou_recommandations = Lock()
verrou_notes = Lock()
verrou_diagrammes = Lock()
verrou_distributions = Lock()
ETAPES = (
    ("contour", "Contour de la commune"),
    ("restaurants", "Restaurants, cafés et restauration rapide"),
    ("activite", "Commerces, bureaux, écoles et arrêts"),
    ("lieux", "Commerces et services par type"),
    ("habitants", "Habitants (carreaux Insee)"),
    ("locaux", "Locaux vides et épiceries"),
    ("sirene", "Ouvertures et fermetures (registre SIRENE)"),
)
ENTETES_SECURITE = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}
MESSAGES = {
    "texte": "La description doit contenir entre 1 et 500 caractères.",
    "email": "Indiquez une adresse e-mail valide.",
    "sujet": "Sujet trop long.",
    "message": "Votre message doit contenir entre 10 et 4 000 caractères.",
    "description": "La description ne doit pas dépasser 500 caractères.",
    "activite": "Une activité connue du catalogue est attendue.",
    "clientele": "Au plus cinq clientèles connues sont attendues.",
    "gamme": "Gamme attendue : haut, bas ou une chaîne vide.",
    "lieu": "Préférence de lieu attendue : passage, quartier ou une chaîne vide.",
    "n": "Le nombre de sites doit être un entier entre 1 et 20.",
    "rayon": "Le rayon doit être compris entre 100 et 5000 mètres, ou valoir aucun.",
    "habitants": "Le seuil d'habitants doit être un entier entre 0 et 20 000.",
    "marche": "La distance à pied doit être un entier entre 100 et 2 000 mètres.",
    "ecart": "L'écart doit être compris entre 0 et 3000 mètres.",
    "rayon_concurrence": "La zone des concurrents doit être un entier entre 100 et 3000 mètres.",
    "methode": "Méthode attendue : grille ou cercles.",
    "concept": "Concept attendu : passage ou quartier.",
    "points": "Entre 1 et 50 points à évaluer.",
    "reseau": "Le réseau doit contenir au plus 100 établissements.",
    "lat": "La latitude doit être comprise entre 41 et 51,6.",
    "lon": "La longitude doit être comprise entre -5,6 et 10.",
    "nom": "Le nom doit contenir entre 1 et 120 caractères.",
    "ville": "Le code commune doit comporter cinq caractères : chiffres ou code corse 2A/2B.",
    "types": "Au plus 10 types de 40 caractères chacun.",
    "type": "Les types doivent être une liste de textes.",
    "cuisine": "La cuisine doit être valide et ne pas dépasser 60 caractères dans une recherche.",
    "adresses": "Une recherche doit contenir au plus 200 adresses.",
    "id": "L'identifiant doit être un texte de 40 caractères au plus.",
    "libelle": "Le libellé doit être un texte de 200 caractères au plus.",
    "note": "La note doit être un texte de 2000 caractères au plus.",
    "statut": "Statut attendu : a_etudier, visite, retenu ou ecarte.",
}


class Evaluation(BaseModel):
    """Adresses indépendantes évaluées avec les mêmes paramètres que la grille."""

    model_config = ConfigDict(extra="forbid")
    points: list[Position] = Field(min_length=1, max_length=50)
    concept: Literal["passage", "quartier"] = "passage"
    type: list[str] | None = None
    cuisine: list[str] | None = None
    rayon: float | None = Field(default=1000, ge=100, le=5000)
    reseau: list[Position] = Field(default_factory=list, max_length=100)


class DescriptionProjet(BaseModel):
    """Description libre courte, avant le choix de la commune."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    texte: str = Field(min_length=1, max_length=500)


class EvaluationOpportunite(BaseModel):
    """Options commerciales partagées avec la recherche de sites."""

    model_config = ConfigDict(extra="forbid")
    activite: str
    cuisine: list[str] = Field(default_factory=list)
    clientele: list[str] = Field(default_factory=list)
    gamme: str = ""
    lieu: str = ""
    points: list[Position] = Field(min_length=1, max_length=50)


class LimiteProjets:
    """Borner le corps reçu avant le décodage JSON, même sans Content-Length."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if (scope["type"] == "http" and scope["path"].startswith("/api/projets")
                and scope["method"] in ("POST", "PUT")):
            corps = bytearray()
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                bloc = message.get("body", b"")
                if len(corps) + len(bloc) > 256 * 1024:
                    reponse = JSONResponse({"erreur": "Recherche trop volumineuse."}, status_code=413)
                    await reponse(scope, receive, send)
                    return
                corps.extend(bloc)
                if not message.get("more_body", False):
                    break

            async def recevoir():
                return {"type": "http.request", "body": bytes(corps), "more_body": False}

            await self.app(scope, recevoir, send)
        else:
            await self.app(scope, receive, send)


class EntetesSecurite:
    """Ajouter les protections communes sans modifier les corps des réponses."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def envoyer(message):
            if message["type"] == "http.response.start":
                message["headers"] = [*message["headers"],
                                      *((cle.lower().encode(), valeur.encode())
                                        for cle, valeur in ENTETES_SECURITE.items())]
            await send(message)

        await self.app(scope, receive, envoyer)


app.add_middleware(LimiteProjets)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(EntetesSecurite)


@app.exception_handler(ErreurDonnees)
@app.exception_handler(score.ErreurScore)
async def erreur_metier(requete: Request, erreur: ValueError) -> JSONResponse:
    """Conserver les messages français du moteur et des sources."""
    return JSONResponse({"erreur": str(erreur)}, status_code=400)


@app.exception_handler(RequestValidationError)
async def erreur_parametres(requete: Request, erreur: RequestValidationError) -> JSONResponse:
    """Remplacer les erreurs 422 techniques par le contrat public en français."""
    detail = erreur.errors()[0]
    nom = next((champ for champ in reversed(detail["loc"]) if champ in MESSAGES), None)
    message = MESSAGES.get(nom, "Paramètres de requête invalides.")
    if detail["type"] == "extra_forbidden":
        message = "Champ non autorisé dans le corps de la requête."
    elif detail["type"] == "json_invalid":
        message = "Corps JSON invalide."
    elif nom == "rayon" and requete.url.path.startswith("/api/projets"):
        message = "Le rayon de la recherche doit être un entier entre 300 et 3000 mètres, ou null."
    elif nom in ("activite", "clientele") and detail["type"] == "value_error":
        message = str(detail["ctx"]["error"])
    return JSONResponse({"erreur": message}, status_code=400)


@app.exception_handler(HTTPException)
async def erreur_http(requete: Request, erreur: HTTPException) -> JSONResponse:
    """Partager la même forme pour les communes et les routes introuvables."""
    message = str(erreur.detail) if erreur.status_code != 404 else "Ressource introuvable."
    if erreur.status_code == 404 and (str(erreur.detail).startswith("Commune inconnue")
                                     or erreur.detail == "Recherche introuvable."):
        message = str(erreur.detail)
    return JSONResponse({"erreur": message}, status_code=erreur.status_code)


@app.exception_handler(Exception)
async def erreur_interne(requete: Request, erreur: Exception) -> JSONResponse:
    """Ne jamais exposer les détails internes dans une réponse HTTP."""
    return JSONResponse({"erreur": "Erreur interne du serveur."}, status_code=500,
                        headers=ENTETES_SECURITE)


def anneau_wgs84(points: np.ndarray) -> list[list[float]]:
    """Reprojeter les sommets métriques ; six décimales suffisent à la carte."""
    lon, lat = VERS_WGS84.transform(points[:, 0], points[:, 1])
    return np.round(np.column_stack((lon, lat)), 6).tolist()


def decrire_ville(ville: Ville) -> dict:
    """Reconstituer le contour depuis Ville, sans relire les fichiers bruts."""
    contour = {"type": "Polygon", "coordinates": [anneau_wgs84(a) for a in ville.contours]}
    peuple = ville.population > 0
    centres = np.column_stack((ville.population_x[peuple], ville.population_y[peuple]))
    coins = centres[:, None, :] + np.array([[-100, -100], [100, -100], [100, 100],
                                           [-100, 100], [-100, -100]])
    anneaux = np.asarray(anneau_wgs84(coins.reshape(-1, 2))).reshape(-1, 5, 2).tolist()
    carreaux = [{"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [a]},
                 "properties": {"habitants": float(p)}}
                for a, p in zip(anneaux, ville.population[peuple])]
    positions = np.column_stack((ville.population_x, ville.population_y))
    sommets = np.asarray(contour["coordinates"][0])
    return {"nom": ville.nom, "code": ville.code,
            "population_officielle": ville.population_officielle,
            "residents_commune": float(ville.population[ville.contient(positions)].sum()),
            "contour": contour, "carreaux": {"type": "FeatureCollection", "features": carreaux},
            "concurrents": [{"id": c.id, "nom": c.nom, "lat": round(c.lat, 6),
                             "lon": round(c.lon, 6), "amenity": c.amenity,
                             "cuisines": list(c.cuisines)} for c in ville.concurrents],
            "epiceries": [{**p, "lat": round(p["lat"], 6), "lon": round(p["lon"], 6)}
                          for p in ville.epiceries],
            "locaux": [{**p, "lat": round(p["lat"], 6), "lon": round(p["lon"], 6)}
                       for p in ville.locaux],
            "avertissements": ville.avertissements,
            "types": {"amenities": dict(sorted(Counter(c.amenity for c in ville.concurrents).items())),
                      "cuisines": dict(Counter(p for c in ville.concurrents for p in c.cuisines)
                                       .most_common(15))},
            "emprise": [float(sommets[:, 1].min()), float(sommets[:, 0].min()),
                        float(sommets[:, 1].max()), float(sommets[:, 0].max())],
            "attribution": ATTRIBUTION}


def valider_code(code: str) -> str:
    """Accepter les codes communaux métropolitains et corses."""
    code = code.upper()
    if re.fullmatch(r"(?:[0-9]{5}|2[AB][0-9]{3})", code) is None:
        raise ErreurDonnees(MESSAGES["ville"])
    return code


def obtenir_ville(code: str) -> tuple[Ville, JSONResponse]:
    """Charger et sérialiser une seule fois, même lors de requêtes simultanées."""
    code = valider_code(code)
    if code not in villes:
        with verrou_villes:
            verrou = verrous_communes.setdefault(code, Lock())
        with verrou:
            if code not in villes:
                with verrou_chargements:
                    chargements[code] = {"etat": "en_cours", "etapes": {}}

                def progres(etape, etat):
                    with verrou_chargements:
                        chargements[code]["etapes"][etape] = etat

                try:
                    ville = charger_ville(code, dossier=DOSSIER / "data", progres=progres)
                    reponse = JSONResponse(decrire_ville(ville))
                    with verrou_chargements:
                        villes[code] = (ville, reponse)
                except ErreurDonnees as erreur:
                    cause = erreur.__cause__
                    # Le chargeur conserve le HTTPError d'origine, mais l'enveloppe en erreur métier.
                    if (isinstance(cause, requests.HTTPError) and cause.response is not None
                            and cause.response.status_code == 404
                            and f"https://geo.api.gouv.fr/communes/{code}?" in str(erreur)):
                        raise HTTPException(404, f"Commune inconnue : {code}.") from erreur
                    raise
                finally:
                    with verrou_chargements:
                        chargements.pop(code, None)
    return villes[code]


def cellule_site(ville: Ville, concurrents, position: tuple[float, float],
                 rayon: float | None = None, voisins: bool = False):
    """Intersection exacte des demi-plans, bornée au rectangle de chargement ou, avec un rayon,
    au disque (64 côtés) sur lequel le moteur d'opportunité compte les habitants captés.

    Les concurrents sont des objets à coordonnées x, y ou des positions (x, y) en mètres.
    Les calculs sont centrés sur le site pour éviter la soustraction de grands carrés.
    Un site confondu avec un concurrent ne capte rien, comme dans score.evaluer.
    Avec voisins=True, renvoie aussi les indices des concurrents dont la médiatrice borde la cellule :
    ses voisins de Voronoï, donc de Delaunay (chaque arête garde l'indice du demi-plan qui l'a tracée).
    """
    origine = np.asarray(position, dtype=float)
    if rayon is None:
        xmin, xmax, ymin, ymax = ville.bornes
        polygone = np.array([[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]]) - origine
    else:
        angles = np.linspace(0, 2 * np.pi, 64, endpoint=False)
        polygone = rayon * np.column_stack((np.cos(angles), np.sin(angles)))
    # Étiquette de l'arête qui part de chaque sommet : -1 pour le bord, sinon le concurrent dont la médiatrice la porte.
    etiquettes = np.full(len(polygone), -1)
    deltas = np.array([(c.x, c.y) if hasattr(c, "x") else c for c in concurrents],
                      dtype=float).reshape(-1, 2) - origine
    distances2 = np.einsum("ij,ij->i", deltas, deltas)
    if np.any(distances2 == 0):
        return (np.empty((0, 2)), []) if voisins else np.empty((0, 2))
    for i in np.argsort(distances2):
        if distances2[i] > 4 * np.max(np.einsum("ij,ij->i", polygone, polygone)):
            break
        signes = polygone @ deltas[i] - distances2[i] / 2
        interieur = signes <= 0
        suivants, marques = [], []
        for j in range(len(polygone)):
            a, b = polygone[j - 1], polygone[j]
            if interieur[j - 1] != interieur[j]:
                t = signes[j - 1] / (signes[j - 1] - signes[j])
                suivants.append(a + t * (b - a))
                # Sortie du demi-plan : l'arête suivante longe la médiatrice de i ; entrée : elle reprend l'ancienne arête.
                marques.append(int(i) if interieur[j - 1] else etiquettes[j - 1])
            if interieur[j]:
                suivants.append(b)
                marques.append(etiquettes[j])
        polygone = np.asarray(suivants).reshape(-1, 2)
        etiquettes = np.asarray(marques, dtype=int)
        if not len(polygone):
            break
    if not voisins:
        return polygone + origine
    longueurs = np.linalg.norm(np.roll(polygone, -1, axis=0) - polygone, axis=1) if len(polygone) else np.zeros(0)
    return polygone + origine, sorted({int(e) for e, l in zip(etiquettes, longueurs) if e >= 0 and l > 1e-6})


def ajouter_cellule(ville: Ville, concurrents: tuple[Concurrent, ...], site: dict) -> None:
    """Partager la même géométrie entre recommandations et adresses évaluées."""
    points = cellule_site(ville, concurrents, (site["x"], site["y"]))
    anneau = anneau_wgs84(np.vstack((points, points[0]))) if len(points) else []
    site["cellule"] = {"type": "Polygon", "coordinates": [anneau] if anneau else []}
    site["adresse"] = None


def ajouter_cellules_opportunite(etat: dict, sites: list[dict]) -> list[dict]:
    """La zone où le site serait l'établissement le plus proche de son activité (Voronoï),
    limitée au disque de 2 × rayon où le moteur compte ces habitants : le dessin correspond au chiffre.
    S'y ajoutent ses voisins de Delaunay (sur la cellule entière) et le concurrent dont il est aujourd'hui
    dans la zone, en indices de la liste « concurrents » de /opportunites."""
    positions = etat["positions"]
    for site in sites:
        points = cellule_site(etat["ville"], positions, (site["x"], site["y"]), 2 * etat["profil"]["rayon"])
        anneau = anneau_wgs84(np.vstack((points, points[0]))) if len(points) else []
        site["cellule"] = {"type": "Polygon", "coordinates": [anneau] if anneau else []}
        _, voisins = cellule_site(etat["ville"], positions, (site["x"], site["y"]), voisins=True)
        distances = np.hypot(positions[:, 0] - site["x"], positions[:, 1] - site["y"]) if len(positions) else np.zeros(0)
        site["voronoi_voisins"] = voisins
        site["plus_proche_i"] = int(np.argmin(distances)) if len(distances) else None
    return sites


def positions_metriques(points: list[Position]) -> tuple[tuple[float, float], ...]:
    """Reprojeter les coordonnées déjà validées, en conservant l'ordre du réseau."""
    return tuple(VERS_METRES.transform(point.lon, point.lat) for point in points)


def lire_reseau(valeurs: list[str] | None) -> tuple[tuple[float, float], ...]:
    """Valider le même périmètre pour le réseau en query et dans les corps JSON."""
    if valeurs is not None and len(valeurs) > 100:
        raise score.ErreurScore(MESSAGES["reseau"])
    points = []
    for valeur in valeurs or []:
        try:
            lat, lon = map(float, valeur.split(","))
        except ValueError:
            raise score.ErreurScore("Format attendu pour reseau : lat,lon.") from None
        try:
            points.append(Position(lat=lat, lon=lon))
        except ValidationError as erreur:
            raise score.ErreurScore(MESSAGES[erreur.errors()[0]["loc"][-1]]) from None
    return positions_metriques(points)


def obtenir_distribution(code: str, ville: Ville, types: tuple | None, cuisines: tuple | None,
                         rayon: float | None, reseau: tuple) -> dict[str, np.ndarray]:
    """Partager les deux références décalées entre concepts et garder 32 configurations."""
    cle = (code.upper(), types, cuisines, rayon, reseau)
    with verrou_distributions:
        if cle not in distributions:
            resultats = score.evaluer(ville, ville.filtrer(types, cuisines),
                                     score.points_reference(ville), rayon, reseau)
            valeurs = {concept: np.array([site[champ] for site in resultats])
                       for concept, champ in (("quartier", "population_nette"), ("passage", "passage"))}
            distributions[cle] = {**{concept: np.sort(tableau) for concept, tableau in valeurs.items()},
                                  **{f"valeurs_{concept}": tableau for concept, tableau in valeurs.items()}}
            if len(distributions) > 32:
                distributions.popitem(last=False)
        distributions.move_to_end(cle)
        return distributions[cle]


def ajouter_percentiles(site: dict, distributions: dict[str, np.ndarray], concept: str) -> None:
    """Comparer adresses et recommandations à la même référence, avec des égalités exclues."""
    for nom, champ in (("quartier", "population_nette"), ("passage", "passage")):
        reference = distributions[nom]
        site[f"percentile_{nom}"] = (round(100 * int(np.searchsorted(reference, site[champ], side="left"))
                                          / len(reference), 1) if len(reference) else 0.0)
    site["percentile"] = site[f"percentile_{concept}"]


def lire_rayon(rayon: str) -> float | None:
    """Partager les bornes et les messages entre recommandations et carte des notes."""
    try:
        valeur = None if rayon == "aucun" else float(rayon)
    except ValueError:
        raise score.ErreurScore(MESSAGES["rayon"]) from None
    if valeur is not None and (not math.isfinite(valeur) or not 100 <= valeur <= 5000):
        raise score.ErreurScore(MESSAGES["rayon"])
    return valeur


@app.get("/api/sante")
def sante() -> dict:
    """Sonde indépendante des chargements et des calculs."""
    return {"ok": True}


@app.get("/api/villes/{code}")
def ville(code: str) -> Response:
    """Fournir la carte précalculée et sérialisée en mémoire."""
    return Response(obtenir_ville(code)[1].body, media_type="application/json")


@app.get("/api/villes/{code}/chargement")
async def chargement(code: str) -> dict:
    """Consulter l'avancement sans attendre le verrou de chargement de la commune."""
    code = valider_code(code)
    with verrou_chargements:
        etat = "pret" if code in villes else chargements.get(code, {}).get("etat", "absent")
        etapes = chargements.get(code, {}).get("etapes", {}) if etat == "en_cours" else {}
        return {"etat": etat, "etapes": [
            {"cle": cle, "libelle": libelle,
             "etat": "fait" if etat == "pret" else etapes.get(cle, "attente")}
            for cle, libelle in ETAPES]}


@app.get("/api/villes/{code}/recommandations")
def recommander(code: str, amenities: list[str] | None = Query(None, alias="type"),
                cuisine: list[str] | None = Query(None), n: int = Query(5, ge=1, le=20),
                rayon: str = "1000", ecart: float = Query(400, ge=0, le=3000),
                methode: Literal["grille", "cercles"] = "grille",
                reseau: list[str] | None = Query(None),
                concept: Literal["passage", "quartier"] = "passage") -> Response:
    """Ajouter les cellules au résultat du moteur ; conserver au plus 64 réponses."""
    rayon_max = lire_rayon(rayon)
    types, plats = normaliser_filtre(amenities), normaliser_filtre(cuisine)
    positions_reseau = lire_reseau(reseau)
    cle = (code.upper(), types, plats, n, rayon_max, ecart, methode, positions_reseau, concept)
    ville = obtenir_ville(code)[0]
    with verrou_recommandations:
        if cle not in recommandations:
            resultat = score.recommander(ville, amenities=types, cuisines=plats, n=n,
                                         rayon_max=rayon_max, ecart_min=ecart, methode=methode,
                                         reseau=positions_reseau, concept=concept)
            concurrents = score.ajouter_reseau(ville.filtrer(types, plats), positions_reseau)
            distribution = obtenir_distribution(code, ville, types, plats, rayon_max, positions_reseau)
            for site in resultat["sites"]:
                ajouter_cellule(ville, concurrents, site)
                ajouter_percentiles(site, distribution, concept)
            recommandations[cle] = JSONResponse(resultat)
            if len(recommandations) > 64:
                recommandations.popitem(last=False)
        recommandations.move_to_end(cle)
        # GZip modifie les en-têtes ; seul le corps sérialisé reste partagé.
        return Response(recommandations[cle].body, media_type="application/json")


@app.get("/api/villes/{code}/notes")
def noter_carreaux(code: str, amenities: list[str] | None = Query(None, alias="type"),
                  cuisine: list[str] | None = Query(None), rayon: str = "1000",
                  reseau: list[str] | None = Query(None),
                  concept: Literal["passage", "quartier"] = "passage") -> Response:
    """Colorer chaque carreau selon son point de référence, sans recalculer la distribution."""
    rayon_max = lire_rayon(rayon)
    types, plats = normaliser_filtre(amenities), normaliser_filtre(cuisine)
    positions_reseau = lire_reseau(reseau)
    cle = (code.upper(), types, plats, rayon_max, positions_reseau, concept)
    ville = obtenir_ville(code)[0]
    with verrou_notes:
        if cle not in notes:
            distribution = obtenir_distribution(code, ville, types, plats, rayon_max, positions_reseau)
            reference = distribution[concept]
            rangs = np.searchsorted(reference, distribution[f"valeurs_{concept}"], side="left")
            centres = score.candidats_grille(ville)
            coins = centres[:, None, :] + np.array([[-100, -100], [100, -100], [100, 100],
                                                   [-100, 100], [-100, -100]])
            anneaux = np.asarray(anneau_wgs84(coins.reshape(-1, 2))).reshape(-1, 5, 2).tolist()
            features = [{"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [anneau]},
                         "properties": {"note": round(100 * int(rang) / len(reference), 1)}}
                        for anneau, rang in zip(anneaux, rangs)]
            notes[cle] = JSONResponse({"concept": concept,
                                      "carreaux": {"type": "FeatureCollection", "features": features}})
            if len(notes) > 64:
                notes.popitem(last=False)
        notes.move_to_end(cle)
        return Response(notes[cle].body, media_type="application/json")


@app.get("/api/villes/{code}/voronoi")
def voronoi(code: str, amenities: list[str] | None = Query(None, alias="type"),
            cuisine: list[str] | None = Query(None), habitants: int = Query(1000, ge=0, le=20000),
            marche: int = Query(400, ge=100, le=2000)) -> Response:
    """Diagramme de Voronoï, triangulation et cercles de Delaunay, point le plus loin et établissement le plus isolé,
    pour les établissements filtrés. Critères du point : dans la commune, au moins « habitants » à moins de « marche »
    mètres. 32 réponses gardées en mémoire."""
    types, plats = normaliser_filtre(amenities), normaliser_filtre(cuisine)
    cle = (code.upper(), types, plats, habitants, marche)
    ville = obtenir_ville(code)[0]
    with verrou_diagrammes:
        if cle not in diagrammes:
            diagrammes[cle] = JSONResponse(diagramme.diagramme(ville, ville.filtrer(types, plats), habitants, marche))
            if len(diagrammes) > 32:
                diagrammes.popitem(last=False)
        diagrammes.move_to_end(cle)
        return Response(diagrammes[cle].body, media_type="application/json")


@app.post("/api/villes/{code}/evaluer")
def evaluer(code: str, demande: Evaluation) -> dict:
    """Situer chaque adresse parmi les références décalées de la commune."""
    ville = obtenir_ville(code)[0]
    types, cuisines = normaliser_filtre(demande.type), normaliser_filtre(demande.cuisine)
    reseau = positions_metriques(demande.reseau)
    positions = positions_metriques(demande.points)
    concurrents = ville.filtrer(types, cuisines)
    sites = score.evaluer(ville, concurrents, positions, demande.rayon, reseau)
    distribution = obtenir_distribution(code, ville, types, cuisines, demande.rayon, reseau)
    etablissements = score.ajouter_reseau(concurrents, reseau)
    for site, interieur in zip(sites, ville.contient(positions)):
        ajouter_cellule(ville, etablissements, site)
        site["dans_commune"] = bool(interieur)
        ajouter_percentiles(site, distribution, demande.concept)
    return {"points": sites}


class MessageContact(BaseModel):
    """Message du formulaire « Contactez-nous » de l'accueil."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    nom: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    sujet: str = Field(default="", max_length=60)
    message: str = Field(min_length=10, max_length=4000)
    # Champ piège, invisible dans la page : une personne le laisse vide, un robot qui remplit tout le remplit.
    site: str = Field(default="", max_length=200)


verrou_contacts = Lock()
# Le formulaire est ouvert à tous : au-delà de cette taille (environ 2 000 messages), on n'écrit plus, le disque reste protégé.
TAILLE_MAX_CONTACTS = 2_000_000


@app.post("/api/contact", status_code=201)
def contacter(demande: MessageContact) -> dict:
    """Garder le message dans data/contacts.jsonl (une ligne JSON par message), à relire ou à brancher sur un envoi d'e-mail."""
    if demande.site:
        return {"ok": True}  # robot : même réponse qu'un envoi réussi, rien n'est gardé
    chemin = DOSSIER / "data" / "contacts.jsonl"
    ligne = {"recu": datetime.now(timezone.utc).isoformat(timespec="seconds"), **demande.model_dump(exclude={"site"})}
    with verrou_contacts:
        if chemin.exists() and chemin.stat().st_size > TAILLE_MAX_CONTACTS:
            raise HTTPException(429, "Trop de messages reçus pour le moment. Réessayez plus tard.")
        with chemin.open("a", encoding="utf-8") as fichier:
            fichier.write(json.dumps(ligne, ensure_ascii=False) + "\n")
    return {"ok": True}


@app.post("/api/projets", status_code=201)
def creer_projet(projet: Projet) -> dict:
    """Enregistrer une nouvelle étude."""
    return projets.creer(projet)


@app.get("/api/projets/{identifiant}")
def obtenir_projet(identifiant: str) -> dict:
    """Retrouver une étude lors d'une visite ultérieure."""
    projet = projets.obtenir(identifiant)
    if projet is None:
        raise HTTPException(404, "Recherche introuvable.")
    return projet


@app.put("/api/projets/{identifiant}")
def remplacer_projet(identifiant: str, projet: Projet) -> dict:
    """Remplacer une étude existante sans changer son identifiant."""
    resultat = projets.remplacer(identifiant, projet)
    if resultat is None:
        raise HTTPException(404, "Recherche introuvable.")
    return resultat


@app.delete("/api/projets/{identifiant}", status_code=204)
def supprimer_projet(identifiant: str) -> Response:
    """Supprimer l'étude désignée."""
    if not projets.supprimer(identifiant):
        raise HTTPException(404, "Recherche introuvable.")
    return Response(status_code=204)


@app.get("/api/activites")
def catalogue_activites() -> dict:
    """Fournir les choix publics sans exposer les paramètres internes de calcul."""
    return {"activites": [{k:e[k] for k in ("cle", "libelle", "famille", "cuisines")}
                          for e in activites.CATALOGUE.values()],
            "clienteles": [{"cle":c,"libelle":l} for c,l in activites.CLIENTELES.items()],
            "gammes": [{"cle":c,"libelle":l} for c,l in activites.GAMMES.items()]}


@app.post("/api/projet/analyser")
def analyser_projet(demande: DescriptionProjet) -> dict:
    """Interpréter le texte sans source distante."""
    return activites.analyser(demande.texte)


def obtenir_opportunite(code, activite, cuisine, clientele, gamme, lieu):
    """Valider les options avant de charger les données communales."""
    valider_code(code)
    try:
        activites.valider(activite, clientele or [], gamme, lieu)
    except ValueError as erreur:
        raise score.ErreurScore(str(erreur)) from None
    ville = obtenir_ville(code)[0]
    return opportunite.distribution(ville, activite, cuisine or [], clientele or [], gamme, lieu)


@app.get("/api/villes/{code}/opportunites")
def opportunites(code: str, activite: str, cuisine: list[str] | None = Query(None),
                 clientele: list[str] | None = Query(None), gamme: str = "", lieu: str = "",
                 n: int = Query(5, ge=1, le=20)) -> dict:
    """Recommander des emplacements pour l'activité et la clientèle choisies."""
    etat = obtenir_opportunite(code, activite, cuisine, clientele, gamme, lieu)
    resultat = opportunite.recommander(etat, n)
    ajouter_cellules_opportunite(etat, resultat["sites"])
    return resultat


@app.get("/api/villes/{code}/opportunites/voronoi")
def voronoi_opportunites(code: str, activite: str, cuisine: list[str] | None = Query(None),
                         clientele: list[str] | None = Query(None), gamme: str = "", lieu: str = "",
                         habitants: int = Query(1000, ge=0, le=20000), marche: int = Query(400, ge=100, le=2000)) -> Response:
    """Le diagramme de Voronoï des concurrents du projet (mêmes concurrents, même ordre que /opportunites), en
    GeoJSON : cellules, Delaunay, point le plus loin qui respecte les critères, concurrent le plus isolé."""
    etat = obtenir_opportunite(code, activite, cuisine, clientele, gamme, lieu)
    # Les mêmes concurrents donnent le même diagramme : la clé ne garde que ce qui les choisit.
    cle = (code.upper(), activite, tuple(sorted(cuisine or [])), habitants, marche)
    with verrou_diagrammes:
        if cle not in cartes_projet or cartes_projet[cle][0] != len(etat["concurrents"]):
            cartes_projet[cle] = (len(etat["concurrents"]),
                                  JSONResponse(diagramme.carte_projet(etat["ville"], etat["concurrents"], habitants, marche)))
            if len(cartes_projet) > 32:
                cartes_projet.popitem(last=False)
        cartes_projet.move_to_end(cle)
        return Response(cartes_projet[cle][1].body, media_type="application/json")


@app.get("/api/villes/{code}/opportunites/carreaux")
def carreaux_opportunites(code: str, activite: str, cuisine: list[str] | None = Query(None),
                         clientele: list[str] | None = Query(None), gamme: str = "", lieu: str = "",
                         n: int = Query(5, ge=1, le=20)) -> dict:
    """Noter les carreaux de 200 m avec la même distribution que les suggestions."""
    etat = obtenir_opportunite(code, activite, cuisine, clientele, gamme, lieu)
    centres = etat["points"][:etat["n_grille"]]
    coins = centres[:,None,:] + np.array([[-100,-100],[100,-100],[100,100],[-100,100],[-100,-100]])
    anneaux = np.asarray(anneau_wgs84(coins.reshape(-1,2))).reshape(-1,5,2).tolist()
    valeurs = opportunite.percentile(etat["totaux"][:len(centres)],etat["totaux"])
    return {"carreaux": {"type":"FeatureCollection", "features":[
        {"type":"Feature", "geometry":{"type":"Polygon", "coordinates":[anneau]},
         "properties":{"note":round(float(note),1)}} for anneau,note in zip(anneaux,valeurs)]}}


@app.post("/api/villes/{code}/opportunites/evaluer")
def evaluer_opportunites(code: str, demande: EvaluationOpportunite) -> dict:
    """Situer chaque adresse parmi les mêmes candidats que la carte."""
    etat = obtenir_opportunite(code, demande.activite, demande.cuisine, demande.clientele, demande.gamme, demande.lieu)
    return {"points": ajouter_cellules_opportunite(etat, opportunite.evaluer(etat, positions_metriques(demande.points)))}


def origine_requete(scope) -> str:
    """Reconstituer l'origine publique lorsque le serveur est derrière un mandataire."""
    entetes = Headers(scope=scope)
    url = URL(scope=scope)
    schema = entetes.get("x-forwarded-proto", url.scheme).split(",")[0].strip()
    hote = entetes.get("x-forwarded-host", url.netloc).split(",")[0].strip()
    return f"{schema}://{hote}".rstrip("/")


@app.get("/robots.txt")
def robots(requete: Request) -> PlainTextResponse:
    """Réserver l'indexation à la partie publique."""
    return PlainTextResponse(f"User-agent: *\nDisallow: /api/\nSitemap: {origine_requete(requete.scope)}/sitemap.xml\n")


@app.get("/sitemap.xml")
def sitemap(requete: Request) -> Response:
    """Ne publier que l'accueil ; les recherches enregistrées restent privées."""
    origine = escape(origine_requete(requete.scope))
    return Response(f'<?xml version="1.0" encoding="UTF-8"?>'
                    f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    f'<url><loc>{origine}/</loc></url></urlset>', media_type="application/xml")


class Interface(StaticFiles):
    """Revalider le HTML et ne conserver durablement que les ressources versionnées."""

    extensions = {".js", ".css", ".svg", ".png", ".webp", ".jpg", ".ico", ".json", ".webmanifest"}
    liens = re.compile(r'''((?<![\w:-])(?:href|src)\s*=\s*)(["'])(.*?)\2''', re.IGNORECASE)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.versions = {}
        self.verrou_versions = Lock()

    def version(self, chemin) -> str:
        chemin = Path(chemin)
        with self.verrou_versions:
            stat = chemin.stat()
            cle = (stat.st_mtime_ns, stat.st_size)
            if chemin not in self.versions or self.versions[chemin][:2] != cle:
                self.versions[chemin] = (*cle, sha256(chemin.read_bytes()).hexdigest()[:10])
            return self.versions[chemin][2]

    def reecrire_html(self, chemin, origine) -> str:
        def remplacer(lien):
            adresse = unescape(lien[3])
            try:
                url = urlsplit(adresse)
            except ValueError:
                return lien[0]
            # assets/ : fichiers de Vite, déjà nommés d'après leur contenu. Un « ?v= » ferait charger deux fois le même
            # module ES (avec et sans la requête), donc deux copies de React.
            if url.scheme or adresse.startswith("//") or not url.path or url.path.lstrip("/").startswith("assets/"):
                return lien[0]
            relatif = unquote(url.path)
            parent = Path(chemin).parent.relative_to(Path(self.directory).resolve())
            fichier = relatif.lstrip("/") if relatif.startswith("/") else str(parent / relatif)
            complet, stat = self.lookup_path(fichier)
            if stat is None or not Path(complet).is_file() or Path(complet).suffix.lower() not in self.extensions:
                return lien[0]
            parametres = [(cle, valeur) for cle, valeur in parse_qsl(url.query) if cle != "v"]
            parametres.append(("v", self.version(complet)))
            adresse = urlunsplit(("", "", url.path, urlencode(parametres), url.fragment))
            return f"{lien[1]}{lien[2]}{escape(adresse, quote=True)}{lien[2]}"

        contenu = Path(chemin).read_text(encoding="utf-8")
        return self.liens.sub(remplacer, contenu).replace("__ORIGINE__", escape(origine, quote=True))

    def file_response(self, full_path, stat_result, scope, status_code=200):
        # Le contenu HTML dépend de l'origine et des ressources, pas de son seul mtime.
        if Path(full_path).suffix.lower() == ".html":
            return FileResponse(full_path, stat_result=stat_result, status_code=status_code)
        return super().file_response(full_path, stat_result, scope, status_code)

    async def get_response(self, path, scope):
        if scope["path"] == "/api" or scope["path"].startswith("/api/"):
            raise HTTPException(404)
        reponse = await super().get_response(path, scope)
        chemin = getattr(reponse, "path", None)
        cache = "no-cache"
        # Vite met l'empreinte du contenu dans le nom des fichiers de assets/ : ils ne changent jamais.
        if scope["path"].startswith("/assets/") and reponse.status_code in (200, 304):
            cache = "public, max-age=31536000, immutable"
        elif chemin is not None and Path(chemin).suffix.lower() == ".html":
            contenu = await run_in_threadpool(self.reecrire_html, chemin, origine_requete(scope))
            reponse = HTMLResponse(contenu, status_code=reponse.status_code)
            if scope["method"] == "HEAD":
                reponse.body = b""
        elif "v" in QueryParams(scope.get("query_string", b"")):
            complet, stat = await run_in_threadpool(self.lookup_path, path)
            if stat is not None and Path(complet).is_file():
                version = await run_in_threadpool(self.version, complet)
                if QueryParams(scope["query_string"])["v"] == version:
                    cache = "public, max-age=31536000, immutable"
        reponse.headers["Cache-Control"] = cache
        return reponse


# L'interface React compilée (« npm run build » dans front/) ; à défaut, l'ancienne interface de web/.
INTERFACE = next((d for d in (DOSSIER / "front" / "dist", DOSSIER / "web") if d.is_dir()), None)
# Le montage vient après les routes API pour ne pas les masquer.
if INTERFACE:
    app.mount("/", Interface(directory=INTERFACE, html=True), name="web")
else:
    @app.get("/")
    def accueil() -> PlainTextResponse:
        """Accueillir le navigateur pendant la construction de l'interface."""
        return PlainTextResponse("L'interface n'est pas encore construite.")
