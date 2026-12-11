"""Assertions HTTP et géométriques, exclusivement avec les sources locales."""

from __future__ import annotations

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import importlib
import json
import math
from pathlib import Path
import tempfile
from threading import Event
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient
import numpy as np
import requests

import api
import projets
from donnees import Concurrent, ErreurDonnees, Ville, VERS_METRES, VERS_WGS84, charger_ville
import score


client = TestClient(api.app)


def points_metriques(geometrie: dict) -> np.ndarray:
    """Vérifier la géométrie réellement reçue, après arrondi et reprojection."""
    anneau = np.asarray(geometrie["coordinates"][0])
    x, y = VERS_METRES.transform(anneau[:, 0], anneau[:, 1])
    return np.column_stack((x, y))[:-1]


def contient(polygone: np.ndarray, positions: np.ndarray, marge: float = 0) -> np.ndarray:
    """Intérieur strict d'un polygone convexe antihoraire, marge en mètres."""
    positions = np.asarray(positions).reshape(-1, 2)
    aretes = np.roll(polygone, -1, axis=0) - polygone
    delta = positions[:, None, :] - polygone
    distances = (aretes[:, 0] * delta[:, :, 1] - aretes[:, 1] * delta[:, :, 0])
    return np.all(distances > marge * np.linalg.norm(aretes, axis=1), axis=1)


def ville_synthetique() -> tuple[Ville, np.ndarray]:
    origine = np.array(VERS_METRES.transform(7.3255, 47.7526))
    contour = origine + np.array([[-100, -100], [100, -100], [100, 100],
                                  [-100, 100], [-100, -100]])
    concurrents = []
    for i, dx in enumerate((-600, 600)):
        x, y = origine + [dx, 0]
        lon, lat = VERS_WGS84.transform(x, y)
        concurrents.append(Concurrent(str(i), str(i), x, y, lat, lon, "restaurant"))
    positions = origine + np.column_stack(([-400, -200, 0, 200, 400], np.zeros(5)))
    return (Ville("Synthétique", "00000", (contour,), tuple(concurrents),
                  positions[:, 0], positions[:, 1], np.arange(1, 6)), origine)


def test_ville_mulhouse() -> None:
    api.villes.clear()
    with patch("api.charger_ville", wraps=charger_ville) as charger:
        reponse = client.get("/api/villes/68224")
        assert client.get("/api/villes/68224").content == reponse.content
        assert charger.call_count == 1
    assert reponse.status_code == 200
    contenu = reponse.json()
    ville = api.villes["68224"][0]
    assert contenu["nom"] == ville.nom and contenu["code"] == ville.code
    assert contenu["contour"]["type"] == "Polygon"
    assert len(contenu["contour"]["coordinates"]) == len(ville.contours)
    assert contenu["population_officielle"] == ville.population_officielle
    assert contenu["attribution"] == api.ATTRIBUTION
    features = contenu["carreaux"]["features"]
    assert contenu["carreaux"]["type"] == "FeatureCollection"
    assert len(features) == np.count_nonzero(ville.population > 0)
    assert abs(sum(f["properties"]["habitants"] for f in features) - ville.population.sum()) < 0.5
    interieur = ville.contient(np.column_stack((ville.population_x, ville.population_y)))
    assert contenu["residents_commune"] == float(ville.population[interieur].sum())
    geometries = [contenu["contour"], *(f["geometry"] for f in features)]
    for geometrie in geometries:
        assert geometrie["type"] == "Polygon"
        for anneau in geometrie["coordinates"]:
            assert anneau[0] == anneau[-1]
            assert all(-6 < lon < 10 and 41 < lat < 52 for lon, lat in anneau)
            assert all(lon == round(lon, 6) and lat == round(lat, 6) for lon, lat in anneau)
    for feature, x, y in zip(features, ville.population_x[ville.population > 0],
                             ville.population_y[ville.population > 0]):
        attendu = np.array([[x - 100, y - 100], [x + 100, y - 100],
                            [x + 100, y + 100], [x - 100, y + 100]])
        assert np.allclose(points_metriques(feature["geometry"]), attendu, atol=0.1, rtol=0)
    assert all(-6 < c["lon"] < 10 and 41 < c["lat"] < 52 for c in contenu["concurrents"])
    assert len(contenu["concurrents"]) == len(ville.concurrents)
    assert contenu["types"]["amenities"] == dict(Counter(c.amenity for c in ville.concurrents))
    assert contenu["types"]["cuisines"] == dict(Counter(p for c in ville.concurrents
                                                        for p in c.cuisines).most_common(15))
    assert contenu["epiceries"] and contenu["locaux"]
    assert contenu["avertissements"] == ville.avertissements
    assert any("à vérifier" in message for message in contenu["avertissements"])
    for couche, cles in (("epiceries", {"id", "nom", "lat", "lon", "type"}),
                         ("locaux", {"id", "source", "lat", "lon", "nom", "ancien", "adresse", "depuis"})):
        assert len(contenu[couche]) == len(getattr(ville, couche))
        for point in contenu[couche]:
            assert set(point) == cles
            assert point["lat"] == round(point["lat"], 6) and point["lon"] == round(point["lon"], 6)
    assert {p["source"] for p in contenu["locaux"]} == {"osm", "sirene"}
    sommets = np.asarray(contenu["contour"]["coordinates"][0])
    assert contenu["emprise"] == [sommets[:, 1].min(), sommets[:, 0].min(),
                                   sommets[:, 1].max(), sommets[:, 0].max()]
    assert len(reponse.content) < 1_500_000


def test_recommandations_et_cellules() -> None:
    ville = api.obtenir_ville("68224")[0]
    cas = [([], {}),
           ([("type", "restaurant"), ("type", "fast_food"), ("cuisine", "pizza"),
             ("cuisine", "italian"), ("rayon", "aucun"), ("n", "3"), ("methode", "cercles")],
            dict(amenities=["restaurant", "fast_food"], cuisines=["pizza", "italian"],
                 rayon_max=None, n=3, methode="cercles")),
           ([("type", "absent"), ("n", "1"), ("rayon", "100")],
            dict(amenities=["absent"], n=1, rayon_max=100))]
    for parametres, arguments in cas:
        reponse = client.get("/api/villes/68224/recommandations", params=parametres)
        assert reponse.status_code == 200, reponse.text
        contenu = reponse.json()
        attendu = score.recommander(ville, **arguments)
        concurrents = ville.filtrer(arguments.get("amenities"), arguments.get("cuisines"))
        for site in contenu["sites"]:
            assert site["adresse"] is None
            assert site["cellule"]["type"] == "Polygon"
            polygone = points_metriques(site["cellule"])
            assert contient(polygone, [[site["x"], site["y"]]])[0]
            # L'arrondi WGS84 peut déplacer une frontière de quelques centimètres.
            assert np.all(contient(polygone, polygone, marge=-0.15))
            assert not contient(polygone, [(c.x, c.y) for c in concurrents], marge=0.15).any()
            masque = contient(polygone, np.column_stack((ville.population_x, ville.population_y)))
            assert abs(float(ville.population[masque].sum()) - site["population_cellule"]) < 0.5
            xmin, xmax, ymin, ymax = ville.bornes
            assert np.all((polygone[:, 0] >= xmin - 0.1) & (polygone[:, 0] <= xmax + 0.1))
            assert np.all((polygone[:, 1] >= ymin - 0.1) & (polygone[:, 1] <= ymax + 0.1))
            assert site["percentile"] == site["percentile_passage"]
            for champ in ("percentile", "percentile_passage", "percentile_quartier"):
                assert 0 <= site[champ] <= 100
                del site[champ]
            del site["cellule"], site["adresse"]
        assert contenu == attendu


def test_cellule_synthetique() -> None:
    ville, origine = ville_synthetique()
    polygone = api.cellule_site(ville, ville.concurrents, tuple(origine)) - origine
    # x entre -300 et 300, y entre -2100 et 2100 : aire = 600 * 4200.
    suivant = np.roll(polygone, -1, axis=0)
    aire = abs(np.sum(polygone[:, 0] * suivant[:, 1] - polygone[:, 1] * suivant[:, 0])) / 2
    assert math.isclose(aire, 600 * 4200, abs_tol=1e-6)
    assert contient(polygone, [[0, 0]])[0]
    assert not contient(polygone, [[-600, 0], [600, 0]]).any()
    positions = np.column_stack((ville.population_x, ville.population_y)) - origine
    resultat = score.evaluer(ville, ville.concurrents, [origine], None)[0]
    assert ville.population[contient(polygone, positions)].sum() == resultat["population_cellule"] == 9
    assert np.allclose(api.cellule_site(ville, (), tuple(origine)) - origine,
                       [[-2100, -2100], [2100, -2100], [2100, 2100], [-2100, 2100]])
    assert not len(api.cellule_site(ville, ville.concurrents, (ville.concurrents[0].x,
                                                              ville.concurrents[0].y)))
    # Un centre exactement sur la médiatrice appartient au concurrent existant.
    avec_egalite = replace(ville, population_x=np.append(ville.population_x, origine[0] + 300),
                          population_y=np.append(ville.population_y, origine[1]),
                          population=np.append(ville.population, 100))
    assert score.evaluer(avec_egalite, ville.concurrents, [origine], None)[0]["population_cellule"] == 9
    assert not contient(polygone, [[300, 0]])[0]


def test_voronoi_vitrine() -> None:
    """La vitrine : cellules et clientèle, plus grand cercle de Delaunay qui respecte les critères, plus isolé."""
    reponse = client.get("/api/villes/68224/voronoi")
    assert reponse.status_code == 200
    d = reponse.json()
    ville = api.villes["68224"][0]
    bornes = ville.bornes
    assert len(d["sites"]) == len(d["cellules"]) == len(ville.concurrents)
    sites = np.array([(bornes[0] + s["x"], bornes[3] - s["y"]) for s in d["sites"]])
    # Deux cellules voisines (Delaunay) n'ont jamais la même couleur ; la clientèle couvre tous les habitants chargés.
    assert all(d["sites"][i]["couleur"] != d["sites"][j]["couleur"] for i, s in enumerate(d["sites"]) for j in s["voisins"])
    assert abs(sum(s["clientele"] for s in d["sites"]) - ville.population.sum()) < len(d["sites"])
    loin = d["plus_loin"]
    centre = np.array([bornes[0] + loin["x"], bornes[3] - loin["y"]])
    distances = np.linalg.norm(sites - centre, axis=1)
    # Le cercle est vide, ses trois sommets sont dessus, le centre respecte les critères.
    assert distances.min() > loin["r"] - 1
    assert np.allclose(distances[loin["sommets"]], loin["r"], atol=1)
    assert ville.contient(centre)[0]
    assert loin["habitants"] >= d["criteres"]["habitants"]
    assert diagramme_habitants(ville, centre, d["criteres"]["rayon"]) == loin["habitants"]
    # Tout cercle écarté est plus grand et sans assez d'habitants à pied.
    assert all(e["r"] > loin["r"] and e["habitants"] < d["criteres"]["habitants"] for e in d["ecartes"])
    # Le plus isolé : vérification par force brute sur les établissements de la commune.
    isole = d["plus_isole"]
    dans = ville.contient(sites)
    paires = np.linalg.norm(sites[:, None] - sites[None], axis=2)
    np.fill_diagonal(paires, np.inf)
    proches = np.where(dans, paires.min(axis=1), -1)
    assert isole["i"] == int(np.argmax(proches)) and abs(isole["distance"] - proches.max()) < 1
    # Les filtres changent les établissements ; les paramètres hors bornes sont refusés en français.
    cafes = client.get("/api/villes/68224/voronoi?type=cafe").json()
    assert len(cafes["sites"]) == len(ville.filtrer("cafe")) and all(s["type"] == "cafe" for s in cafes["sites"])
    assert client.get("/api/villes/68224/voronoi?habitants=-1").json()["erreur"] == api.MESSAGES["habitants"]
    assert client.get("/api/villes/68224/voronoi?marche=50").json()["erreur"] == api.MESSAGES["marche"]


def test_voronoi_projet() -> None:
    """Carte de travail d'un projet : le diagramme suit les concurrents de /opportunites, et chaque adresse notée
    reçoit ses voisins de Delaunay exacts (ceux qu'une triangulation VTK recalculée avec elle lui donne)."""
    from geometrie import Carte, Restaurant
    opp = client.get("/api/villes/68224/opportunites?activite=boulangerie").json()
    d = client.get("/api/villes/68224/opportunites/voronoi?activite=boulangerie").json()
    assert len(d["cellules"]["features"]) == len(d["voisins"]) == len(opp["concurrents"])
    assert [f["properties"]["i"] for f in d["cellules"]["features"]] == list(range(len(opp["concurrents"])))
    etat = api.obtenir_opportunite("68224", "boulangerie", None, None, "", "")
    loin = d["plus_loin"]
    centre = np.array(VERS_METRES.transform(loin["lon"], loin["lat"]))
    distances = np.linalg.norm(etat["positions"] - centre, axis=1)
    assert distances.min() > loin["r"] - 2 and np.allclose(distances[loin["sommets"]], loin["r"], atol=2)
    assert etat["ville"].contient(centre)[0] and loin["habitants"] >= d["criteres"]["habitants"]
    point = {"lat": 47.7486, "lon": 7.3301}
    ev = client.post("/api/villes/68224/opportunites/evaluer", json={"activite": "boulangerie", "points": [point]}).json()["points"][0]
    for site in [ev, *opp["sites"][:2]]:
        carte = Carte([Restaurant(i, "", x, y) for i, (x, y) in enumerate(np.vstack((etat["positions"], [[site["x"], site["y"]]])))],
                      bornes=etat["ville"].bornes)
        assert site["voronoi_voisins"] == carte.voisins(len(etat["positions"]))
        proches = np.hypot(etat["positions"][:, 0] - site["x"], etat["positions"][:, 1] - site["y"])
        assert site["plus_proche_i"] == int(np.argmin(proches))
    assert client.get("/api/villes/68224/opportunites/voronoi?activite=inconnue").status_code == 400


def diagramme_habitants(ville: Ville, centre: np.ndarray, rayon: float) -> int:
    """Habitants à moins de rayon mètres, recalculés indépendamment du module."""
    distances = np.hypot(ville.population_x - centre[0], ville.population_y - centre[1])
    return round(float(ville.population[distances <= rayon].sum()))


def test_validation_et_erreurs() -> None:
    for nom, valeurs in {"n": ["0", "21", "1.5", "x"],
                         "rayon": ["99", "5001", "nan", "inf", "x"],
                         "ecart": ["-1", "3001", "nan", "inf", "x"],
                         "methode": ["autre"], "concept": ["autre", "PASSAGE", ""]}.items():
        for valeur in valeurs:
            reponse = client.get("/api/villes/68224/recommandations", params={nom: valeur})
            assert reponse.status_code == 400 and reponse.json() == {"erreur": api.MESSAGES[nom]}
    assert client.get("/api/villes/invalide").status_code == 400
    assert client.get("/api/villes/97101").status_code == 400
    # Simuler seulement la réponse HTTP distante : tester toute la chaîne du chargeur.
    reponse = requests.Response()
    reponse.status_code = 404
    with patch("donnees.requests.get", side_effect=requests.HTTPError(response=reponse)):
        erreur = client.get("/api/villes/00001")
    assert erreur.status_code == 404 and erreur.json() == {"erreur": "Commune inconnue : 00001."}
    with patch("api.charger_ville", side_effect=ErreurDonnees("Source invalide.")):
        erreur = client.get("/api/villes/00002")
    assert erreur.status_code == 400 and erreur.json() == {"erreur": "Source invalide."}
    api.recommandations.clear()
    with patch("api.score.recommander", side_effect=score.ErreurScore("Population absente.")):
        erreur = client.get("/api/villes/68224/recommandations")
    assert erreur.status_code == 400 and erreur.json() == {"erreur": "Population absente."}
    with patch("api.charger_ville", side_effect=RuntimeError("détail privé")):
        erreur = TestClient(api.app, raise_server_exceptions=False).get("/api/villes/00003")
    assert erreur.status_code == 500 and erreur.json() == {"erreur": "Erreur interne du serveur."}


def test_cache_recommandations() -> None:
    api.recommandations.clear()
    with patch("api.score.recommander", wraps=score.recommander) as calcul:
        premiere = client.get("/api/villes/68224/recommandations?type=fast_food&type=restaurant")
        seconde = client.get("/api/villes/68224/recommandations?type=restaurant&type=FAST_FOOD&type=restaurant")
        assert premiere.content == seconde.content and calcul.call_count == 1
        client.get("/api/villes/68224/recommandations?type=restaurant")
        assert calcul.call_count == 2
    api.recommandations.clear()
    with patch("api.score.recommander", return_value={"sites": []}) as calcul:
        for ecart in range(65):
            assert client.get(f"/api/villes/68224/recommandations?ecart={ecart}").status_code == 200
        assert len(api.recommandations) == 64 and calcul.call_count == 65
        client.get("/api/villes/68224/recommandations?ecart=1")
        client.get("/api/villes/68224/recommandations?ecart=65")
        assert calcul.call_count == 66
        client.get("/api/villes/68224/recommandations?ecart=1")
        assert calcul.call_count == 66
        client.get("/api/villes/68224/recommandations?ecart=0")
        assert calcul.call_count == 67
    api.recommandations.clear()


def test_chargement_en_thread() -> None:
    entree, terminer = Event(), Event()
    ville = api.obtenir_ville("68224")[0]

    def chargement(code, dossier, *, progres=None):
        entree.set()
        assert terminer.wait(5), "Chargement bloqué"
        return replace(ville, code=code)

    with TestClient(api.app) as connexion, ThreadPoolExecutor(max_workers=2) as threads:
        with patch("api.charger_ville", side_effect=chargement) as charger:
            premiere = threads.submit(connexion.get, "/api/villes/00004")
            try:
                assert entree.wait(5)
                seconde = threads.submit(connexion.get, "/api/villes/00004")
                debut = perf_counter()
                assert connexion.get("/api/sante").json() == {"ok": True}
                assert perf_counter() - debut < 1
            finally:
                terminer.set()
            assert premiere.result(5).status_code == seconde.result(5).status_code == 200
            assert charger.call_count == 1
    del api.villes["00004"]


def test_accueil() -> None:
    if not (api.DOSSIER / "web").is_dir():
        reponse = client.get("/")
        assert reponse.status_code == 200 and "interface" in reponse.text
    # Simuler le montage ailleurs pour ne jamais créer ni modifier web/.
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporaire:
        dossier = Path(temporaire)
        (dossier / "web").mkdir()
        (dossier / "web" / "index.html").write_text("<html>Interface test</html>", encoding="utf-8")
        with patch("pathlib.Path.resolve", return_value=dossier / "api.py"):
            module = importlib.reload(api)
        try:
            connexion = TestClient(module.app)
            assert "Interface test" in connexion.get("/").text
            assert connexion.get("/api/sante").json() == {"ok": True}
        finally:
            importlib.reload(api)


def test_interface_vite() -> None:
    """Le build React (front/dist) passe avant web/ ; ses fichiers assets/ gardent leur nom sans « ?v= »
    (un module ES chargé sous deux adresses existerait en double) et se gardent un an."""
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporaire:
        dossier = Path(temporaire)
        (dossier / "web").mkdir()
        (dossier / "web" / "index.html").write_text("<html>Ancienne</html>", encoding="utf-8")
        dist = dossier / "front" / "dist"
        (dist / "assets").mkdir(parents=True)
        (dist / "index.html").write_text('<html><script type="module" src="/assets/accueil-a1.js"></script>'
                                         '<link rel="icon" href="/icone.svg"></html>', encoding="utf-8")
        (dist / "assets" / "accueil-a1.js").write_text("export {};", encoding="utf-8")
        (dist / "icone.svg").write_text("<svg/>", encoding="utf-8")
        with patch("pathlib.Path.resolve", return_value=dossier / "api.py"):
            module = importlib.reload(api)
        try:
            connexion = TestClient(module.app)
            page = connexion.get("/").text
            assert 'src="/assets/accueil-a1.js"' in page and 'href="/icone.svg?v=' in page and "Ancienne" not in page
            fichier = connexion.get("/assets/accueil-a1.js")
            assert fichier.status_code == 200 and fichier.headers["cache-control"] == "public, max-age=31536000, immutable"
            absent = connexion.get("/assets/absent.js")
            assert absent.status_code == 404 and "immutable" not in absent.headers.get("cache-control", "")
        finally:
            importlib.reload(api)


def test_contact(tmp_path) -> None:
    """Un message valide s'ajoute à data/contacts.jsonl ; un e-mail ou un message invalide est refusé en français."""
    with patch.object(api, "DOSSIER", tmp_path):
        (tmp_path / "data").mkdir()
        message = {"nom": "Lina", "email": "lina@exemple.fr", "sujet": "Pro", "message": "Je voudrais tester Terroir pour trois villes."}
        assert client.post("/api/contact", json=message).status_code == 201
        ligne = json.loads((tmp_path / "data" / "contacts.jsonl").read_text(encoding="utf-8"))
        assert ligne["email"] == "lina@exemple.fr" and ligne["sujet"] == "Pro" and ligne["recu"]
        erreur = client.post("/api/contact", json={**message, "email": "pas-un-email"})
        assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES["email"]}
        erreur = client.post("/api/contact", json={**message, "message": "court"})
        assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES["message"]}
        # Champ piège rempli (robot) : réponse de succès, mais rien n'est écrit.
        avant = (tmp_path / "data" / "contacts.jsonl").read_text(encoding="utf-8")
        assert client.post("/api/contact", json={**message, "site": "http://spam.example"}).status_code == 201
        assert (tmp_path / "data" / "contacts.jsonl").read_text(encoding="utf-8") == avant
        # Fichier plein : le message est refusé avec une consigne.
        with patch.object(api, "TAILLE_MAX_CONTACTS", 10):
            plein = client.post("/api/contact", json=message)
        assert plein.status_code == 429 and "Réessayez" in plein.json()["erreur"]


def test_evaluer_adresses() -> None:
    ville, origine = ville_synthetique()
    lon, lat = VERS_WGS84.transform(*(origine + [4000, 0]))
    demande = {"points": [{"lat": 47.7526, "lon": 7.3255}, {"lat": lat, "lon": lon}],
               "type": ["restaurant"], "rayon": None}
    api.distributions.clear()
    with patch("api.obtenir_ville", return_value=(ville, None)):
        reponse = client.post("/api/villes/00000/evaluer", json=demande)
    assert reponse.status_code == 200, reponse.text
    sites = reponse.json()["points"]
    assert len(sites) == 2
    assert sites[0]["dans_commune"] is True and sites[1]["dans_commune"] is False
    assert sites[0]["population_captee"] == sites[0]["population_nette"] == 9
    assert sites[0]["cannibalisation"] == 0 and sites[0]["reseau_touche"] == []
    assert sites[0]["percentile"] == 0  # Le seul carreau intérieur a le même score.
    for site in sites:
        assert {"x", "y", "lat", "lon", "population_captee", "population_nette", "cannibalisation",
                "rayon_vide", "gain_distance_moyen", "concurrents_touches", "reseau_touche",
                "cellule", "dans_commune", "percentile"} <= site.keys()
        assert 0 <= site["percentile"] <= 100
        assert site["cellule"]["type"] == "Polygon"


def test_percentile_meilleur_carreau() -> None:
    ville, origine = ville_synthetique()
    contour = origine + np.array([[-10100, -100], [10100, -100], [10100, 100],
                                  [-10100, 100], [-10100, -100]])
    ville = replace(ville, contours=(contour,), population_x=origine[0] + np.arange(-10000, 10001, 200),
                    population_y=np.full(101, origine[1]), population=np.arange(1, 102))
    lon, lat = VERS_WGS84.transform(ville.population_x[-1], ville.population_y[-1])
    demande = {"points": [{"lat": lat, "lon": lon}], "type": ["absent"], "rayon": 100,
               "concept": "quartier"}
    api.distributions.clear()
    with patch("api.obtenir_ville", return_value=(ville, None)):
        reponse = client.post("/api/villes/00000/evaluer", json=demande)
    assert reponse.status_code == 200, reponse.text
    site = reponse.json()["points"][0]
    assert site["population_nette"] == 101
    assert site["percentile"] == site["percentile_quartier"] >= 99
    assert site["percentile_passage"] == 0


def test_reseau_recommandations_et_evaluation() -> None:
    ville, origine = ville_synthetique()
    lon, lat = VERS_WGS84.transform(*(origine + [-50, 0]))
    reseau = [{"lat": lat, "lon": lon}]
    api.recommandations.clear()
    api.distributions.clear()
    with patch("api.obtenir_ville", return_value=(ville, None)), \
            patch("api.score.recommander", wraps=score.recommander) as calcul:
        parametres = [("reseau", f"{lat},{lon}"), ("type", "absent")]
        premiere = client.get("/api/villes/00000/recommandations", params=parametres)
        assert client.get("/api/villes/00000/recommandations", params=parametres).content == premiere.content
        assert calcul.call_count == 1
        sans_reseau = client.get("/api/villes/00000/recommandations?type=absent")
        assert calcul.call_count == 2
        reponse = client.post("/api/villes/00000/evaluer",
                              json={"points": [{"lat": 47.7526, "lon": 7.3255}],
                                    "type": ["absent"], "reseau": reseau})
    assert premiere.status_code == reponse.status_code == sans_reseau.status_code == 200
    contenu = premiere.json()
    assert contenu["parametres"]["reseau"] == contenu["comptages"]["reseau"] == 1
    assert contenu["comptages"]["concurrents"] == 0
    site = reponse.json()["points"][0]
    assert site["cannibalisation"] > 0 and site["population_nette"] == 0
    assert site["concurrents_touches"] == []
    assert site["reseau_touche"] == [{"indice": 0, "population_perdue": site["population_captee"]}]
    polygone = points_metriques(site["cellule"])
    assert not contient(polygone, [origine + [-50, 0]], marge=0.15).any()
    for valeur in ("47.75", "a,b", "47,7,1", "", "47;7"):
        erreur = client.get("/api/villes/00000/recommandations", params={"reseau": valeur})
        assert erreur.status_code == 400
        assert erreur.json() == {"erreur": "Format attendu pour reseau : lat,lon."}
    for valeur, champ in (("40,7", "lat"), ("52,7", "lat"), ("47,-6", "lon"),
                          ("47,11", "lon"), ("nan,7", "lat"), ("47,inf", "lon")):
        erreur = client.get("/api/villes/00000/recommandations", params={"reseau": valeur})
        assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES[champ]}
    erreur = client.get("/api/villes/00000/recommandations", params=[("reseau", "47,7")] * 101)
    assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES["reseau"]}


def test_cache_distributions() -> None:
    ville, _ = ville_synthetique()
    demande = {"points": [{"lat": 47.7526, "lon": 7.3255}], "type": ["restaurant", "fast_food"]}
    api.distributions.clear()
    with patch("api.obtenir_ville", return_value=(ville, None)), \
            patch("api.score.points_reference", wraps=score.points_reference) as grille:
        with ThreadPoolExecutor(max_workers=4) as threads:
            reponses = list(threads.map(lambda _: client.post("/api/villes/00000/evaluer", json=demande),
                                        range(4)))
        assert all(r.status_code == 200 for r in reponses) and grille.call_count == 1
        demande["type"] = ["FAST_FOOD", "restaurant", "restaurant"]
        client.post("/api/villes/00000/evaluer", json=demande)
        assert grille.call_count == 1
        for champ, valeur in (("type", ["absent"]), ("cuisine", ["pizza"]),
                              ("reseau", [{"lat": 47.75, "lon": 7.33}])):
            client.post("/api/villes/00000/evaluer", json={**demande, champ: valeur})
        assert grille.call_count == 4
        api.distributions.clear()
        grille.reset_mock()
        for rayon in range(100, 133):
            reponse = client.post("/api/villes/00000/evaluer", json={**demande, "rayon": rayon})
            assert reponse.status_code == 200
        assert len(api.distributions) == 32 and grille.call_count == 33
        for rayon, appels in ((101, 33), (133, 34), (101, 34), (100, 35)):
            client.post("/api/villes/00000/evaluer", json={**demande, "rayon": rayon})
            assert grille.call_count == appels
    api.distributions.clear()


def test_validation_corps_francais() -> None:
    point = {"lat": 47.75, "lon": 7.33}
    cas = [({}, "points"), ({"points": []}, "points"), ({"points": [point] * 51}, "points"),
           ({"points": [{"lat": 0, "lon": 7}]}, "lat"),
           ({"points": [{"lat": 47, "lon": 11}]}, "lon"),
           ({"points": [point], "reseau": [point] * 101}, "reseau"),
           ({"points": [point], "reseau": [{"lat": 0, "lon": 7}]}, "lat"),
           ({"points": [point], "rayon": 99}, "rayon"),
           ({"points": [point], "rayon": 5001}, "rayon"),
           ({"points": [point], "type": "restaurant"}, "type"),
           ({"points": [point], "cuisine": "pizza"}, "cuisine")]
    cas.append(({"points": [point], "concept": "autre"}, "concept"))
    for demande, champ in cas:
        erreur = client.post("/api/villes/00000/evaluer", json=demande)
        assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES[champ]}
    erreur = client.post("/api/villes/00000/evaluer", content=b'{"points":',
                         headers={"Content-Type": "application/json"})
    assert erreur.status_code == 400 and erreur.json() == {"erreur": "Corps JSON invalide."}


def test_percentiles_concepts_et_gare_mulhouse() -> None:
    api.recommandations.clear()
    api.distributions.clear()
    demande = {"points": [{"lat": 47.7418, "lon": 7.3424}]}
    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")), \
            patch("api.score.points_reference", wraps=score.points_reference) as reference, \
            patch("api.score.recommander", wraps=score.recommander) as calcul:
        defaut = client.get("/api/villes/68224/recommandations?n=3")
        assert defaut.status_code == 200, defaut.text
        assert client.get("/api/villes/68224/recommandations?n=3&concept=passage").content == defaut.content
        gare = client.post("/api/villes/68224/evaluer", json=demande)
        assert gare.status_code == 200, gare.text
        assert client.post("/api/villes/68224/evaluer", json={**demande, "concept": "passage"}).json() == gare.json()
        site_gare = gare.json()["points"][0]
        assert site_gare["percentile_passage"] >= 80
        for concept in ("passage", "quartier"):
            recommandations = client.get(f"/api/villes/68224/recommandations?n=3&concept={concept}")
            evaluation = client.post("/api/villes/68224/evaluer", json={**demande, "concept": concept})
            assert recommandations.status_code == evaluation.status_code == 200
            contenu = recommandations.json()
            assert contenu["parametres"]["concept"] == concept
            sites = contenu["sites"]
            valeurs = [s["passage" if concept == "passage" else "population_nette"] for s in sites]
            assert valeurs == sorted(valeurs, reverse=True)
            point = evaluation.json()["points"][0]
            assert point["percentile_passage"] == site_gare["percentile_passage"]
            assert point["percentile_quartier"] == site_gare["percentile_quartier"]
            for site in [*sites, point]:
                assert site["percentile"] == site[f"percentile_{concept}"]
                for champ in ("percentile", "percentile_passage", "percentile_quartier"):
                    assert 0 <= site[champ] <= 100 and round(site[champ], 1) == site[champ]
                assert set(site["activite"]) == {"commerce", "bureau", "transport", "etude", "restauration"}
        assert calcul.call_count == 2 and len(api.recommandations) == 2
        assert reference.call_count == 1 and len(api.distributions) == 1
        assert set(next(iter(api.distributions.values()))) == {
            "quartier", "passage", "valeurs_quartier", "valeurs_passage"}
        filtre = client.post("/api/villes/68224/evaluer",
                             json={**demande, "type": ["absent"], "rayon": 300,
                                   "reseau": [{"lat": 47.75, "lon": 7.33}]})
        assert filtre.status_code == 200
        assert filtre.json()["points"][0]["percentile_passage"] == site_gare["percentile_passage"]
    ville = api.obtenir_ville("68224")[0]
    valeurs = score.passage(ville, score.points_reference(ville))
    assert site_gare["percentile_passage"] == round(100 * sum(valeurs < site_gare["passage"]) / len(valeurs), 1)
    api.recommandations.clear()
    api.distributions.clear()


def test_reference_decalee_corrige_biais() -> None:
    ville, origine = ville_synthetique()
    ville = replace(ville, concurrents=(replace(ville.concurrents[0], x=origine[0] + 40, y=origine[1]),),
                    population_x=np.array([origine[0]]), population_y=np.array([origine[1]]),
                    population=np.array([10]))
    lon, lat = VERS_WGS84.transform(*(origine + [20, 0]))
    api.distributions.clear()
    with patch("api.obtenir_ville", return_value=(ville, None)):
        reponse = client.post("/api/villes/00000/evaluer",
                              json={"points": [{"lat": lat, "lon": lon}], "concept": "quartier"})
    assert reponse.status_code == 200, reponse.text
    site = reponse.json()["points"][0]
    assert site["population_nette"] == 10
    assert site["percentile"] == site["percentile_quartier"] == 100
    assert next(iter(api.distributions.values()))["quartier"].tolist() == [0]
    api.distributions.clear()


def test_percentiles_egalites_et_reference_vide() -> None:
    site = {"population_nette": 2, "passage": 4}
    distributions = {"quartier": np.array([1, 2, 2, 3]), "passage": np.array([1, 2, 3, 4])}
    api.ajouter_percentiles(site, distributions, "passage")
    assert site["percentile_quartier"] == 25
    assert site["percentile"] == site["percentile_passage"] == 75
    api.ajouter_percentiles(site, distributions, "quartier")
    assert site["percentile"] == 25
    api.ajouter_percentiles(site, {"quartier": np.array([]), "passage": np.array([])}, "quartier")
    assert site["percentile"] == site["percentile_passage"] == site["percentile_quartier"] == 0


def test_projets_crud(tmp_path) -> None:
    demande = {"nom": "  Étude Mulhouse  ", "ville": "68224", "types": ["restaurant"],
               "cuisine": "pizza", "rayon": None, "ecart": 500, "n": 3,
               "reseau": [{"id": "r1", "nom": "Centre", "lat": 47.75, "lon": 7.33}],
               "adresses": [{"id": "a1", "libelle": "1 rue du Test", "lat": 47.76, "lon": 7.34}]}
    with patch("projets.CHEMIN_BDD", tmp_path / "projets.db"):
        reponse = client.post("/api/projets", json=demande)
        assert reponse.status_code == 201, reponse.text
        cree = reponse.json()
        assert cree["nom"] == "Étude Mulhouse" and len(cree["id"]) == 12
        assert cree["concept"] == "passage"
        assert cree["cree"] == cree["modifie"] and cree["cree"].endswith("+00:00")
        assert cree["adresses"][0]["note"] == "" and cree["adresses"][0]["statut"] == "a_etudier"
        assert {k: cree[k] for k in demande if k not in ("nom", "adresses")} == {
            k: v for k, v in demande.items() if k not in ("nom", "adresses")}
        chemin = f"/api/projets/{cree['id']}"
        # Une nouvelle instance de client retrouve les données écrites sur disque.
        assert TestClient(api.app).get(chemin).json() == cree
        modifie = {"nom": "Autre étude", "ville": "2A004", "adresses": [
            {**demande["adresses"][0], "note": "Visité", "statut": "retenu"}]}
        reponse = client.put(chemin, json=modifie)
        assert reponse.status_code == 200
        resultat = reponse.json()
        assert resultat["id"] == cree["id"] and resultat["cree"] == cree["cree"]
        assert resultat["modifie"] >= cree["modifie"]
        assert resultat["nom"] == "Autre étude" and resultat["types"] == resultat["reseau"] == []
        assert resultat["rayon"] == 1000 and resultat["ecart"] == 800 and resultat["n"] == 5
        assert resultat["adresses"][0]["note"] == "Visité"
        assert client.get(chemin).json() == resultat
        reponse = client.delete(chemin)
        assert reponse.status_code == 204 and reponse.content == b""
        for methode in ("get", "put", "delete"):
            arguments = {"json": demande} if methode == "put" else {}
            for chemin_absent in (chemin, "/api/projets/inconnu"):
                erreur = getattr(client, methode)(chemin_absent, **arguments)
                assert erreur.status_code == 404 and erreur.json() == {"erreur": "Recherche introuvable."}
        assert projets.obtenir("' OR 1=1 --") is None


def test_projet_concept_et_compatibilite(tmp_path) -> None:
    demande = {"nom": "Quartier", "ville": "68224", "concept": "quartier"}
    with patch("projets.CHEMIN_BDD", tmp_path / "projets.db"):
        reponse = client.post("/api/projets", json=demande)
        assert reponse.status_code == 201, reponse.text
        cree = reponse.json()
        chemin = f"/api/projets/{cree['id']}"
        assert cree["concept"] == "quartier"
        assert TestClient(api.app).get(chemin).json() == cree
        # Reproduire un ancien enregistrement sans imposer de migration de la base.
        with projets.connexion() as base:
            ancien = json.loads(base.execute("SELECT donnees FROM projets WHERE id = ?", (cree["id"],)).fetchone()[0])
            del ancien["concept"]
            base.execute("UPDATE projets SET donnees = ? WHERE id = ?", (json.dumps(ancien), cree["id"]))
        assert TestClient(api.app).get(chemin).json() == {**cree, "concept": "passage"}
        resultat = client.put(chemin, json={**demande, "concept": "passage"})
        assert resultat.status_code == 200 and resultat.json()["concept"] == "passage"
        assert client.get(chemin).json() == resultat.json()
        erreur = client.post("/api/projets", json={**demande, "concept": "autre"})
        assert erreur.status_code == 400 and erreur.json() == {"erreur": api.MESSAGES["concept"]}


def test_projets_validation_et_taille(tmp_path) -> None:
    demande = {"nom": "Projet", "ville": "68224"}
    point = {"id": "1", "lat": 47.75, "lon": 7.33}
    cas = [("nom", "  "), ("nom", "x" * 121), ("ville", "abcde"),
           ("ville", "68224\n"), ("types", ["x"] * 11), ("types", ["x" * 41]),
           ("cuisine", "x" * 61), ("rayon", 299), ("rayon", 3001), ("rayon", 300.5),
           ("ecart", -1), ("ecart", 3001), ("n", 0), ("n", 21),
           ("rayon_concurrence", 99), ("rayon_concurrence", 3001), ("rayon_concurrence", 500.5),
           ("reseau", [{**point, "nom": "Site"}] * 101),
           ("reseau", [{**point, "nom": "x" * 121}]),
           ("reseau", [{**point, "nom": "Site", "lon": 11}]),
           ("adresses", [{**point, "libelle": "Adresse"}] * 201),
           ("adresses", [{**point, "libelle": "x" * 201}]),
           ("adresses", [{**point, "libelle": "Adresse", "note": "x" * 2001}]),
           ("adresses", [{**point, "libelle": "Adresse", "statut": "inconnu"}]),
           ("adresses", [{**point, "id": "x" * 41, "libelle": "Adresse"}]),
           ("adresses", [{**point, "libelle": "Adresse", "lat": 52}]),
           ("adresses", [{**point, "libelle": "Adresse", "extra": True}]), ("extra", True)]
    with patch("projets.CHEMIN_BDD", tmp_path / "projets.db"):
        for champ, valeur in cas:
            erreur = client.post("/api/projets", json={**demande, champ: valeur})
            assert erreur.status_code == 400, (champ, valeur, erreur.text)
            assert list(erreur.json()) == ["erreur"]
            assert any(mot in erreur.json()["erreur"] for mot in
                       ("doit", "doivent", "entre", "Au plus", "Statut", "Champ", "L'", "Le "))
        contenu = json.dumps(demande).encode()
        limite = contenu + b" " * (256 * 1024 - len(contenu))
        reponse = client.post("/api/projets", content=limite, headers={"Content-Type": "application/json"})
        assert reponse.status_code == 201
        chemin = f"/api/projets/{reponse.json()['id']}"
        for methode, url in (("post", "/api/projets"), ("put", chemin)):
            erreur = getattr(client, methode)(url, content=limite + b" ")
            assert erreur.status_code == 413 and erreur.json() == {"erreur": "Recherche trop volumineuse."}
        erreur = client.post("/api/projets", content=iter([limite, b" "]))
        assert "content-length" not in erreur.request.headers
        assert erreur.status_code == 413 and erreur.json() == {"erreur": "Recherche trop volumineuse."}
        assert client.get(chemin).json() == reponse.json()


if __name__ == "__main__":
    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")):
        for test in (test_ville_mulhouse, test_recommandations_et_cellules, test_cellule_synthetique,
                     test_validation_et_erreurs, test_cache_recommandations,
                     test_chargement_en_thread, test_accueil):
            test()
            print(f"OK : {test.__name__}")


def test_api_catalogue_et_description():
    catalogue = client.get("/api/activites")
    assert catalogue.status_code == 200
    assert len(catalogue.json()["activites"]) >= 40
    assert {c["cle"] for c in catalogue.json()["clienteles"]} == {"etudiants", "actifs", "familles", "seniors", "touristes"}
    assert next(a for a in catalogue.json()["activites"] if a["cle"] == "restaurant")["cuisines"]
    reponse = client.post("/api/projet/analyser", json={"texte":"resto japonais pas cher pour étudiants à Strasbourg"})
    assert reponse.status_code == 200
    assert reponse.json()["activite"] == "restaurant" and reponse.json()["ville"] == "Strasbourg"
    for texte in ("", "   ", "x"*501):
        assert client.post("/api/projet/analyser", json={"texte":texte}).status_code == 400


def test_api_opportunites_contrat_et_coherence():
    import opportunite
    ville, origine = ville_synthetique()
    contour = origine + np.array([[-900,-200],[900,-200],[900,200],[-900,200],[-900,-200]])
    lieux = [{"t":"shop=bakery","n":c.nom,"c":[],"lat":c.lat,"lon":c.lon,"x":c.x,"y":c.y} for c in ville.concurrents]
    ville = replace(ville,contours=(contour,),lieux=lieux)
    opportunite.cache.clear()
    with patch("api.obtenir_ville",return_value=(ville,None)):
        route = "/api/villes/00000/opportunites"
        reponse = client.get(route,params={"activite":"boulangerie","n":3})
        assert reponse.status_code == 200
        resultat = reponse.json()
        sites = resultat["sites"]
        assert 1 <= len(sites) <= 3
        assert resultat["profil"]["cle"] == "boulangerie" and len(resultat["concurrents"]) == 2
        for i,site in enumerate(sites):
            assert 0 <= site["note"] <= 100 and site["raisons"] and site["adresse"] is None
            assert all(math.hypot(site["x"]-s["x"],site["y"]-s["y"])>=500 for s in sites[:i])
        evaluation = client.post(route+"/evaluer",json={"activite":"boulangerie","points":[{"lat":s["lat"],"lon":s["lon"]} for s in sites]})
        assert evaluation.status_code == 200
        assert [s["note"] for s in evaluation.json()["points"]] == [s["note"] for s in sites]
        assert all(s["dans_commune"] for s in evaluation.json()["points"])
        carte = client.get(route+"/carreaux",params={"activite":"boulangerie"})
        assert carte.status_code == 200
        features = carte.json()["carreaux"]["features"]
        centres = score.candidats_grille(ville)
        assert len(features) == len(centres)
        lon,lat = VERS_WGS84.transform(centres[:,0],centres[:,1])
        evaluation = client.post(route+"/evaluer",json={"activite":"boulangerie","points":[{"lat":y,"lon":x} for x,y in zip(lon,lat)]})
        assert [s["note"] for s in evaluation.json()["points"]] == [f["properties"]["note"] for f in features]
        assert all(f["geometry"]["coordinates"][0][0] == f["geometry"]["coordinates"][0][-1] for f in features)
        for parametre,valeur in (("activite","inconnue"),("clientele","autre"),("gamme","moyenne"),("lieu","autre"),("n",0)):
            options = {"activite":"boulangerie",parametre:valeur}
            assert client.get(route,params=options).status_code == 400
            assert client.get(route+"/carreaux",params=options).status_code == 400
            if parametre != "n":
                assert client.post(route+"/evaluer",json={**options,"points":[{"lat":47.75,"lon":7.32}]}).status_code == 400
        assert client.get(route,params={"activite":"inconnue"}).json() == {"erreur":"Activité inconnue : inconnue"}
        for points in ([],[{"lat":47.75,"lon":7.32}]*51):
            assert client.post(route+"/evaluer",json={"activite":"restaurant","points":points}).status_code == 400
    assert client.get("/api/villes/invalide/opportunites?activite=restaurant").status_code == 400


def test_projet_nouveaux_champs_et_anciens_clients(tmp_path, monkeypatch):
    import sqlite3
    monkeypatch.setattr(projets,"CHEMIN_BDD",tmp_path/"projets.db")
    ancien = {"nom":"Ancien client","ville":"68224"}
    reponse = client.post("/api/projets",json=ancien)
    assert reponse.status_code == 201
    identifiant = reponse.json()["id"]
    assert client.get("/api/projets/"+identifiant).json()["activite"] is None
    nouveau = {**ancien,"description":"Une boulangerie artisanale","activite":"boulangerie",
               "clientele":["familles"],"gamme":"haut","lieu":"quartier","cuisine":"pizza,italian"}
    assert client.put("/api/projets/"+identifiant,json=nouveau).status_code == 200
    relu = client.get("/api/projets/"+identifiant).json()
    assert all(relu[k] == v for k,v in nouveau.items())
    for champ,valeur in (("activite","inconnue"),("clientele",["autre"]),("clientele",["familles"]*6),
                         ("description","x"*501),("gamme","moyenne"),("lieu","ailleurs"),("cuisine","x"*61)):
        assert client.post("/api/projets",json={**ancien,champ:valeur}).status_code == 400
    with sqlite3.connect(projets.CHEMIN_BDD) as base:
        base.execute("UPDATE projets SET donnees=? WHERE id=?",(json.dumps(ancien),identifiant))
    relu = client.get("/api/projets/"+identifiant).json()
    assert relu["description"] == "" and relu["clientele"] == [] and relu["gamme"] == "" and relu["lieu"] == ""


def test_cellule_voronoi_bornee_au_disque():
    """Un concurrent à 1 000 m : la cellule s'arrête à la médiatrice (500 m) et reste dans le disque de 2 000 m."""
    points = api.cellule_site(None, np.array([[1000.0, 0.0]]), (0.0, 0.0), 2000)
    assert len(points) >= 3
    assert np.all(np.hypot(points[:, 0], points[:, 1]) <= 2000 + 1e-6)
    assert np.all(points[:, 0] <= 500 + 1e-6) and np.isclose(points[:, 0].max(), 500)
