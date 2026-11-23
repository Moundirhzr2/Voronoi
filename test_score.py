"""Vérifications par assertions, sans téléchargement ni framework de test."""

from __future__ import annotations

import csv
from dataclasses import replace
import io
import json
import math
from pathlib import Path
import shutil
import tempfile
from unittest.mock import Mock, patch
import zipfile

import numpy as np
import requests

from donnees import (Concurrent, ErreurDonnees, GROUPES_ACTIVITE, Ville, VERS_METRES,
                     VERS_WGS84, centre_carreau, charger_ville, lire_activite,
                     lire_concurrents, lire_population, telecharger_activite,
                     telecharger_concurrents, telecharger_fichier)
from score import (ErreurScore, candidats_cercles, candidats_grille, classer,
                   activite_autour, distances_actuelles, evaluer, passage,
                   points_reference, recommander)


def concurrent(i: int, x: float, y: float = 0) -> Concurrent:
    return Concurrent(str(i), f"Restaurant {i}", x, y, 0, 0, "fast_food", ("pizza",))


def ville_test(concurrents=None) -> Ville:
    contour = np.array([[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]])
    return Ville("Test", "00000", (contour,),
                 tuple(concurrents if concurrents is not None else [concurrent(0, 0), concurrent(1, 10)]),
                 np.array([0, 2, 4, 5, 6, 8, 10]), np.zeros(7), np.array([1, 2, 3, 4, 5, 6, 7]))


def doit_echouer(fonction, exception=ValueError) -> None:
    try:
        fonction()
    except exception:
        return
    raise AssertionError("L'entrée invalide devait être refusée.")


def test_milieu_et_distances() -> None:
    ville = ville_test()
    distances, indices = distances_actuelles(ville, ville.concurrents)
    assert distances.tolist() == [0, 2, 4, 5, 4, 2, 0]
    assert indices.tolist() == [0, 0, 0, 0, 1, 1, 1]
    site = evaluer(ville, ville.concurrents, [[5, 0]], None)[0]
    assert site["population_cellule"] == 12  # x = 4, 5, 6, poids 3 + 4 + 5.
    assert site["population_captee"] == 12
    assert site["rayon_vide"] == 5
    assert math.isclose(site["gain_distance_moyen"], 44 / 12)


def test_recompte_independant() -> None:
    hasard = np.random.default_rng(42)
    ville = ville_test([concurrent(0, -8, 4), concurrent(1, 9, -3), concurrent(2, 2, 12)])
    points = hasard.uniform(-19, 19, (121, 2))
    ville = replace(ville, population_x=points[:, 0], population_y=points[:, 1],
                    population=hasard.uniform(0, 30, len(points)))
    candidats = hasard.uniform(-15, 15, (9, 2))
    for candidat, resultat in zip(candidats, evaluer(ville, ville.concurrents, candidats, 8)):
        cellule = captee = gain = 0.0
        pertes = [0.0] * len(ville.concurrents)
        for x, y, habitants in zip(ville.population_x, ville.population_y, ville.population):
            choix = sorted((math.dist((x, y), (c.x, c.y)), i)
                           for i, c in enumerate(ville.concurrents))
            distance = math.dist((x, y), candidat)
            if distance < choix[0][0]:
                cellule += habitants
                if distance <= 8:
                    captee += habitants
                    gain += habitants * (choix[0][0] - distance)
                    pertes[choix[0][1]] += habitants
        assert math.isclose(resultat["population_cellule"], cellule)
        assert math.isclose(resultat["population_captee"], captee)
        assert math.isclose(resultat["gain_distance_moyen"], gain / captee if captee else 0)
        for touche in resultat["concurrents_touches"]:
            assert math.isclose(touche["population_perdue"], pertes[touche["indice"]])


def test_pertes_et_superposition() -> None:
    ville = ville_test()
    site = evaluer(ville, ville.concurrents, [[5, 0]], None)[0]
    assert sum(c["population_perdue"] for c in site["concurrents_touches"]) == site["population_captee"]
    assert [c["population_perdue"] for c in site["concurrents_touches"]] == [7, 5]
    for c in ville.concurrents:
        site = evaluer(ville, ville.concurrents, [[c.x, c.y]], None)[0]
        assert site["population_captee"] == site["population_cellule"] == 0


def test_rayon() -> None:
    ville = ville_test()
    limite = evaluer(ville, ville.concurrents, [[5, 0]], 0.5)[0]
    assert limite["population_cellule"] == 12
    assert limite["population_captee"] == 4
    assert evaluer(ville, ville.concurrents, [[5, 0]], 1)[0]["population_captee"] == 12
    assert evaluer(ville, ville.concurrents, [[5, 0]], None)[0]["population_captee"] == 12
    doit_echouer(lambda: evaluer(ville, ville.concurrents, [[5, 0]], -1), ErreurScore)
    doit_echouer(lambda: evaluer(ville, ville.concurrents, [[math.nan, 0]]), ErreurScore)


def test_classement() -> None:
    sites = [{"x": x, "y": y, "population_captee": p, "rayon_vide": r}
             for x, y, p, r in [(0, 0, 10, 5), (100, 0, 10, 6), (500, 0, 10, 6),
                                (500, 1, 10, 6), (900, 0, 9, 100)]]
    attendu = [sites[1], sites[2], sites[4]]
    assert classer(sites, 5, 400) == attendu
    assert classer(reversed(sites), 5, 400) == attendu
    assert classer(sites, 0) == []
    assert classer(sites, 1) == [sites[1]]
    doit_echouer(lambda: classer(sites, -1))
    doit_echouer(lambda: classer(sites, ecart_min=math.inf))


def test_reseau_sans_changement() -> None:
    ville = ville_test()
    site = evaluer(ville, ville.concurrents, [[5, 0]], None)[0]
    assert site == evaluer(ville, ville.concurrents, [[5, 0]], None, reseau=[])[0]
    assert site["population_captee"] == site["population_nette"] == 12
    assert site["cannibalisation"] == 0 and site["reseau_touche"] == []
    assert site["rayon_vide"] == 5
    assert math.isclose(site["gain_distance_moyen"], 44 / 12)
    resultat = recommander(ville)
    assert resultat == recommander(ville, reseau=[])
    assert resultat["parametres"]["reseau"] == resultat["comptages"]["reseau"] == 0


def test_cannibalisation_et_filtres() -> None:
    ville = ville_test()
    reseau = [(4, 0), (7, 0)]
    site = evaluer(ville, ville.concurrents, [[5, 0]], None, reseau)[0]
    assert site["population_captee"] == site["cannibalisation"] == 4
    assert site["population_nette"] == 0 < site["population_captee"]
    assert site["reseau_touche"] == [{"indice": 0, "population_perdue": 4}]
    assert site["concurrents_touches"] == [] and site["rayon_vide"] == 1
    assert evaluer(ville, ville.concurrents, [[4, 0]], None, reseau)[0]["population_captee"] == 0
    assert evaluer(ville, (), [[5, 0]], 0.5, reseau)[0]["cannibalisation"] == 4
    resultat = recommander(ville, amenities=["absent"], reseau=reseau)
    assert resultat["comptages"]["concurrents"] == 0
    assert resultat["comptages"]["reseau"] == resultat["parametres"]["reseau"] == 2
    assert all(s["population_nette"] == 0 and s["concurrents_touches"] == [] for s in resultat["sites"])
    # Les égalités restent attribuées au concurrent, placé avant le réseau.
    egalite = evaluer(ville, ville.concurrents, [[5, 0]], None, [(0, 0)])[0]
    assert egalite["cannibalisation"] == 0 and egalite["population_nette"] == 12
    # Les indices publics du réseau ne suivent pas l'ordre des pertes.
    pertes = evaluer(ville, (), [[5, 0]], None, [(-1, 0), (10, 0)])[0]
    assert pertes["reseau_touche"] == [{"indice": 1, "population_perdue": 9},
                                       {"indice": 0, "population_perdue": 3}]
    assert evaluer(ville, (), [[5, 0]], 0, reseau)[0]["cannibalisation"] == 4
    for invalide in ([(math.nan, 0)], [(1,)], [1, 2]):
        doit_echouer(lambda: evaluer(ville, (), [[5, 0]], reseau=invalide), ErreurScore)


def test_classement_population_nette() -> None:
    sites = [{"x": i * 1000, "y": 0, "rayon_vide": 10, "population_captee": p,
              "population_nette": nette} for i, (p, nette) in enumerate([(100, 5), (80, 60)])]
    ancien = {"x": 3000, "y": 0, "rayon_vide": 10, "population_captee": 30}
    assert classer([sites[0], ancien, sites[1]]) == [sites[1], ancien, sites[0]]


def test_degenerescences() -> None:
    ville = ville_test()
    resultat = recommander(ville, methode="cercles")
    assert resultat["parametres"]["methode_effective"] == "grille"
    assert resultat["avertissements"]
    assert np.array_equal(candidats_cercles(ville, ville.concurrents), candidats_grille(ville))
    alignee = ville_test([concurrent(i, i * 5) for i in range(3)])
    assert recommander(alignee, methode="cercles")["parametres"]["methode_effective"] == "grille"
    vide = ville_test([])
    distances, indices = distances_actuelles(vide, ())
    assert np.isinf(distances).all() and np.all(indices == -1)
    site = evaluer(vide, (), [[5, 0]], None)[0]
    assert site["population_cellule"] == site["population_captee"] == 28
    assert site["rayon_vide"] is None and site["gain_distance_moyen"] is None
    assert site["concurrents_touches"] == []
    assert evaluer(vide, (), [[5, 0]], 1)[0]["population_captee"] == 12
    json.dumps(recommander(vide), allow_nan=False)
    sans_habitants = replace(ville, population=np.zeros(7))
    for fonction in (lambda: recommander(sans_habitants),
                     lambda: distances_actuelles(sans_habitants, ville.concurrents),
                     lambda: candidats_grille(sans_habitants)):
        doit_echouer(fonction, ErreurScore)
    doit_echouer(lambda: charger_ville("97101"), ErreurDonnees)
    doit_echouer(lambda: charger_ville("../x"), ErreurDonnees)


def test_triangle_et_trou() -> None:
    ville = ville_test([concurrent(0, 0), concurrent(1, 10), concurrent(2, 0, 10)])
    assert np.allclose(candidats_cercles(ville, ville.concurrents), [[5, 5]])
    trou = np.array([[3, 3], [7, 3], [7, 7], [3, 7], [3, 3]])
    percee = replace(ville, contours=(*ville.contours, trou))
    assert not len(candidats_cercles(percee, percee.concurrents))
    assert percee.contient([[0, 0], [5, 5], [30, 30]]).tolist() == [True, False, False]
    assert not ville.population.flags.writeable
    assert not ville.contours[0].flags.writeable


def test_blocs_et_filtrage() -> None:
    # Franchir les deux limites de bloc sans faire dépendre l'oracle de NumPy.
    concurrents = [concurrent(i, i * 3) for i in range(2050)]
    ville = ville_test(concurrents)
    ville = replace(ville, population_x=np.arange(2051) * 3.0,
                    population_y=np.zeros(2051), population=np.ones(2051))
    distances, indices = distances_actuelles(ville, concurrents)
    assert distances[-1] == 3 and indices[-1] == 2049
    assert np.all(distances[:-1] == 0) and np.array_equal(indices[:-1], np.arange(2050))
    assert ville.filtrer("fast_food", "PIZZA") == ville.concurrents
    assert ville.filtrer(cuisines="burger") == ()
    assert ville.filtrer(amenities=[]) == ()
    assert recommander(ville_test(), cuisines=(c for c in ["pizza"]))["comptages"]["concurrents"] == 2


def test_identifiant_et_projection() -> None:
    assert centre_carreau("CRS3035RES200mN2029400E4259000") == (4259100, 2029500)
    doit_echouer(lambda: centre_carreau("CRS2975RES200mN2029400E4259000"), ErreurDonnees)
    x, y = VERS_METRES.transform(7.3255, 47.7526)
    assert abs(x - 4120390.58) < 0.5 and abs(y - 2741292.48) < 0.5


def test_lectures_et_cache() -> None:
    source = {"elements": [
        {"type": "node", "id": 1, "lat": 47.7526, "lon": 7.3255,
         "tags": {"amenity": "fast_food", "cuisine": "pizza; italian ;pizza", "name": "Premier"}},
        {"type": "way", "id": 1, "center": {"lat": 47.7526001, "lon": 7.3255}},
        {"type": "relation", "id": 1, "center": None},
        {"type": "node", "id": 2, "lat": 0, "lon": 0}]}
    x, y = VERS_METRES.transform(7.3255, 47.7526)
    sites, fusionnes, absents = lire_concurrents(source, (x - 10, x + 10, y - 10, y + 10))
    assert len(sites) == 1 and sites[0].nom == "Premier" and sites[0].id == "node/1"
    assert sites[0].cuisines == ("pizza", "italian") and fusionnes == absents == 1
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporaire:
        dossier = Path(temporaire)
        archive, cache = dossier / "test.zip", dossier / "population.csv"
        texte = io.StringIO(newline="")
        auteur = csv.writer(texte)
        auteur.writerows([["idcar_200m", "ind", "lcog_geo"],
                         ["CRS3035RES200mN2029400E4259000", "83.5", "autre_commune"],
                         ["CRS3035RES200mN2029400E4259200", "10", "68224"]])
        with zipfile.ZipFile(archive, "w") as zippe:
            zippe.writestr("carreaux_200m_met.csv", texte.getvalue())
            zippe.writestr("carreaux_200m_mart.csv", "NE PAS LIRE")
        attendu = lire_population(archive, cache, (4259000, 4259200, 2029400, 2029600))
        assert [v.tolist() for v in attendu] == [[4259100], [2029500], [83.5]]
        archive.unlink()
        assert all(np.array_equal(a, b) for a, b in zip(attendu, lire_population(archive, cache, (0, 1, 0, 1))))


def test_telechargements_simules() -> None:
    class Reponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def raise_for_status(self):
            pass

        def iter_content(self, taille):
            yield b"fichier"

        def json(self):
            return {"elements": []}

    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporaire:
        destination = Path(temporaire) / "source.json"
        with patch("donnees.requests.get", return_value=Reponse()) as requete:
            telecharger_fichier("https://exemple.fr/source", destination)
            assert destination.read_bytes() == b"fichier"
            assert requete.call_args.kwargs["timeout"] == 120
            assert requete.call_args.kwargs["headers"]["User-Agent"]
        with patch("donnees.requests.post", side_effect=[requests.Timeout("essai"), Reponse()]) as requete:
            telecharger_concurrents((4120000, 4121000, 2741000, 2742000), destination)
            assert json.loads(destination.read_text(encoding="utf8")) == {"elements": []}
            assert requete.call_count == 2
            assert requete.call_args.kwargs["timeout"] == 120
            assert "data" in requete.call_args.kwargs["data"]
        with patch("donnees.requests.get", side_effect=requests.Timeout("échec")):
            doit_echouer(lambda: telecharger_fichier("https://exemple.fr", destination), ErreurDonnees)
            assert json.loads(destination.read_text(encoding="utf8")) == {"elements": []}
            assert not destination.with_suffix(".json.part").exists()


def test_mulhouse() -> None:
    brut = Path("data/brut")
    if not all((brut / nom).exists() for nom in
               ("commune_68224.geojson", "osm_68224.json", "filosofi2021_200m_csv.zip")):
        print("IGNORÉ : Mulhouse, fichiers bruts absents.")
        return
    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")):
        ville = charger_ville("68224")
    resultat = recommander(ville, concept="quartier")
    assert abs(resultat["comptages"]["residents_commune"] / ville.population_officielle - 1) <= 0.15
    assert resultat["sites"]
    assert ville.contient([[s["x"], s["y"]] for s in resultat["sites"]]).all()
    scores = [s["population_captee"] for s in resultat["sites"]]
    assert scores == sorted(scores, reverse=True)
    assert all(math.isclose(sum(c["population_perdue"] for c in s["concurrents_touches"]),
                            s["population_captee"]) for s in resultat["sites"])
    json.dumps(resultat, allow_nan=False)


def test_activite_et_formule_passage() -> None:
    positions = {"commerce": [[0, 0], [300, 0], [300.0001, 0]],
                 "bureau": [[-300, 0]], "transport": [[0, 0], [0, 100], [0, 200]],
                 "etude": [[0, -300]], "service": [[0, 0]], "restauration": [[0, 0], [1, 0]]}
    ville = replace(ville_test(), activite=positions)
    points = [[0, 0], [1000, 0]]
    comptages = activite_autour(ville, points)
    assert {g: n.tolist() for g, n in comptages.items()} == {
        "commerce": [2, 0], "bureau": [1, 0], "transport": [3, 0],
        "etude": [1, 0], "service": [1, 0], "restauration": [2, 0]}
    attendu = [
        0.25 * (math.log1p(2) - 1.4006) / 1.2814
        - 0.002 * (math.log1p(1) - 0.7966) / 0.9286
        + 0.432 * (math.log1p(3) - 1.7928) / 0.923
        + 0.097 * (math.log1p(1) - 0.6553) / 0.678,
        -0.25 * 1.4006 / 1.2814 + 0.002 * 0.7966 / 0.9286
        - 0.432 * 1.7928 / 0.923 - 0.097 * 0.6553 / 0.678]
    np.testing.assert_allclose(passage(ville, points), attendu)
    sites = evaluer(ville, ville.concurrents, points)
    np.testing.assert_allclose([s["passage"] for s in sites], attendu)
    assert sites[0]["activite"] == {"commerce": 2, "bureau": 1, "transport": 3,
                                   "etude": 1, "restauration": 2}
    assert all(isinstance(n, int) for n in sites[0]["activite"].values())
    assert isinstance(sites[0]["passage"], float)
    assert passage(ville, []).shape == (0,)
    for invalide in ([1, 2], [[math.nan, 0]], [[0, 0, 0]]):
        doit_echouer(lambda: activite_autour(ville, invalide), ErreurScore)
    for invalide in ({"inconnu": np.empty((0, 2))}, {"commerce": [[math.inf, 0]]},
                     {"transport": np.zeros((2, 3))}):
        doit_echouer(lambda: replace(ville, activite=invalide), ErreurDonnees)
    assert all(a.shape == (0, 2) for a in ville_test().activite.values())
    positions["commerce"][0][0] = 1000
    assert ville.activite["commerce"][0, 0] == 0
    assert not ville.activite["commerce"].flags.writeable


def test_activite_par_blocs() -> None:
    points = np.column_stack((np.arange(2051) * 1000.0, np.zeros(2051)))
    ville = replace(ville_test(), activite={"commerce": points[:-1]})
    comptages = activite_autour(ville, points)
    assert np.all(comptages["commerce"][:-1] == 1) and comptages["commerce"][-1] == 0
    assert all(np.all(comptages[g] == 0) for g in GROUPES_ACTIVITE if g != "commerce")


def test_points_reference() -> None:
    ville = replace(ville_test(), population_x=np.array([0, 2, 4, 5, 6, 8, 100]),
                    population=np.array([0, 2, 3, 4, 5, 6, 7]))
    centres = candidats_grille(ville)
    reference = points_reference(ville)
    assert len(reference) == 5
    assert np.array_equal(reference, points_reference(ville))
    decalages = reference - centres
    assert np.all(decalages >= -100) and np.all(decalages < 100)
    assert np.all(decalages != 0)
    np.testing.assert_allclose(decalages, np.random.default_rng(0).uniform(-100, 100, centres.shape))
    assert points_reference(replace(ville, population_x=np.full(7, 100))).shape == (0, 2)


def test_classement_concepts() -> None:
    contour = np.array([[-500, -500], [3500, -500], [3500, 500], [-500, 500], [-500, -500]])
    ville = replace(ville_test([]), contours=(contour,), population_x=np.arange(4) * 1000.0,
                    population_y=np.zeros(4), population=np.array([20, 30, 40, 50]),
                    activite={"commerce": [[0, 0]], "transport": [[1000, 0], [2000, 0]]})
    quartier = recommander(ville, concept="quartier", n=4, ecart_min=0, rayon_max=0)
    passant = recommander(ville, n=4, ecart_min=0, rayon_max=0)
    assert quartier["parametres"]["concept"] == "quartier"
    assert passant["parametres"]["concept"] == "passage"
    assert [s["x"] for s in quartier["sites"]] == [3000, 2000, 1000, 0]
    assert [s["x"] for s in passant["sites"]] == [2000, 1000, 0, 3000]
    assert quartier["sites"] == classer(evaluer(ville, (), candidats_grille(ville), 0), 4, 0)
    assert [s["passage"] for s in passant["sites"]] == sorted(
        [s["passage"] for s in passant["sites"]], reverse=True)
    assert [s["x"] for s in recommander(ville, n=4, ecart_min=1100)["sites"]] == [2000, 0]
    doit_echouer(lambda: recommander(ville, concept="autre"), ErreurScore)
    # À passage égal, tous les départages historiques restent actifs.
    for site in quartier["sites"]:
        site["passage"] = 1.0
    assert classer(quartier["sites"], 4, 0, cle="passage") == quartier["sites"]


def test_telechargement_activite(tmp_path) -> None:
    tags = [{"shop": "", "office": "yes", "railway": "station"},
            {"office": "", "railway": "station"}, {"highway": "bus_stop", "amenity": "school"},
            {"railway": "", "amenity": "university"},
            {"public_transport": "platform", "amenity": "restaurant"},
            *({"amenity": a} for a in ("school", "college", "university", "bar", "pub", "cafe",
                                      "fast_food", "restaurant", "bank")), {"tourism": "hotel"}]
    elements = [{"type": "node", "lat": 47.7526, "lon": 7.3255, "tags": t} for t in tags]
    elements += [{"type": "way", "center": {"lat": 47.75, "lon": 7.32}, "tags": {"shop": "bakery"}},
                 {"type": "relation", "center": None}]
    reponse = Mock()
    reponse.json.return_value = {"elements": elements}
    destination = tmp_path / "activite.json"
    bornes = (4120000, 4121000, 2741000, 2742000)
    with patch("donnees.requests.post", side_effect=[requests.Timeout("essai"), reponse]) as requete:
        telecharger_activite(bornes, destination)
    contenu = json.loads(destination.read_text(encoding="utf-8"))
    assert [p["g"] for p in contenu] == ["commerce", "bureau", *(["transport"] * 3),
                                         *(["etude"] * 3), *(["restauration"] * 5),
                                         "service", "service", "commerce"]
    assert contenu[-1] == {"g": "commerce", "lat": 47.75, "lon": 7.32}
    assert requete.call_args_list[0].args[0] == "https://overpass-api.de/api/interpreter"
    assert requete.call_args_list[1].args[0] == "https://overpass.kumi.systems/api/interpreter"
    assert requete.call_args.kwargs["timeout"] == 190
    requete_osm = requete.call_args.kwargs["data"]["data"]
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        bornes[0], bornes[2], bornes[1], bornes[3], densify_pts=101)
    cadre = f"({sud},{ouest},{nord},{est})"
    assert requete_osm == ('[out:json][timeout:180];('
                           f'nwr["shop"]{cadre};nwr["office"]{cadre};'
                           'nwr["amenity"~"^(bank|pharmacy|post_office|school|college|university|cinema|'
                           'theatre|townhall|hospital|clinic|doctors|marketplace|library|bar|pub|cafe|'
                           f'fast_food|restaurant)$"]{cadre};node["highway"="bus_stop"]{cadre};'
                           f'node["railway"~"^(tram_stop|station|halt)$"]{cadre};'
                           f'node["public_transport"="stop_position"]{cadre};'
                           f'nwr["tourism"~"^(hotel|museum|attraction)$"]{cadre};);out center tags;')
    for invalide in ({"remark": "incomplet", "elements": []},
                      {"elements": [{"lat": 91, "lon": 7}]}, {}):
        reponse.json.return_value = invalide
        with patch("donnees.requests.post", return_value=reponse) as requete:
            doit_echouer(lambda: telecharger_activite(bornes, destination), ErreurDonnees)
        assert requete.call_count == 2
        assert json.loads(destination.read_text(encoding="utf-8")) == contenu
        assert not destination.with_suffix(".json.part").exists()


def test_chargement_activite(tmp_path) -> None:
    brut, cache = tmp_path / "brut", tmp_path / "cache"
    brut.mkdir()
    cache.mkdir()
    for nom in ("commune_68224.geojson", "osm_68224.json"):
        shutil.copyfile(Path("data/brut") / nom, brut / nom)
    shutil.copyfile("data/cache/population_68224.csv", cache / "population_68224.csv")
    destination = brut / "activite_68224.json"
    contenu = [{"g": "commerce", "lat": 47.75, "lon": 7.32}]

    def telechargement(bornes, chemin):
        assert chemin == destination
        chemin.write_text(json.dumps(contenu), encoding="utf-8")

    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.telecharger_locaux", side_effect=ErreurDonnees("Source optionnelle absente.")), \
            patch("donnees.telecharger_sirene", side_effect=ErreurDonnees("Source optionnelle absente.")), \
            patch("donnees.telecharger_activite", side_effect=telechargement) as charger:
        ville = charger_ville("68224", tmp_path)
        charger.assert_called_once_with(ville.bornes, destination)
        np.testing.assert_allclose(ville.activite["commerce"], [VERS_METRES.transform(7.32, 47.75)])
        assert all(ville.activite[g].shape == (0, 2) for g in GROUPES_ACTIVITE if g != "commerce")
        charger_ville("68224", tmp_path)
        assert charger.call_count == 1
        for invalide in ({}, [{"g": "inconnu", "lat": 47, "lon": 7}],
                          [{"g": "bureau", "lat": math.nan, "lon": 7}],
                          [{"g": "commerce", "lat": 47}], [None]):
            destination.write_text(json.dumps(invalide), encoding="utf-8")
            doit_echouer(lambda: charger_ville("68224", tmp_path), ErreurDonnees)
        destination.unlink()
        charger.side_effect = ErreurDonnees("Activité indisponible.")
        doit_echouer(lambda: charger_ville("68224", tmp_path), ErreurDonnees)


def test_activite_villes_reelles() -> None:
    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.telecharger_locaux", side_effect=ErreurDonnees("Source optionnelle absente.")):
        for code in ("68224", "68066", "67482"):
            ville = charger_ville(code)
            contenu = json.loads(Path(f"data/brut/activite_{code}.json").read_text(encoding="utf-8"))
            for groupe in GROUPES_ACTIVITE:
                assert len(ville.activite[groupe]) == sum(p["g"] == groupe for p in contenu)
            points = points_reference(ville)[:3]
            comptages = activite_autour(ville, points)
            for groupe, positions in ville.activite.items():
                attendu = [sum(math.dist(point, site) <= 300 for site in positions) for point in points]
                assert comptages[groupe].tolist() == attendu


if __name__ == "__main__":
    for test in (test_milieu_et_distances, test_recompte_independant, test_pertes_et_superposition,
                 test_rayon, test_classement, test_degenerescences, test_triangle_et_trou,
                 test_blocs_et_filtrage, test_identifiant_et_projection, test_lectures_et_cache,
                 test_telechargements_simules, test_mulhouse):
        test()
        print(f"OK : {test.__name__}")
