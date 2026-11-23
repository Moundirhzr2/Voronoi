"""Contrats de production HTTP, caches et notes cartographiques hors réseau."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import gzip
from hashlib import sha256
import json
import os
from threading import Event
from time import perf_counter
from unittest.mock import patch
from xml.etree import ElementTree

from fastapi import FastAPI
from fastapi.testclient import TestClient
import numpy as np
import pytest
from starlette.exceptions import HTTPException

import api
from donnees import ErreurDonnees, VERS_WGS84, charger_ville
import score


@pytest.fixture
def serveur(monkeypatch):
    for nom in ("villes", "chargements", "verrous_communes"):
        monkeypatch.setattr(api, nom, {})
    for nom in ("recommandations", "distributions", "notes"):
        monkeypatch.setattr(api, nom, OrderedDict())
    return TestClient(api.app)


@pytest.fixture
def interface(tmp_path):
    for nom in ("script.js", "style.css", "image.svg", "image.png", "image.webp", "image.jpg",
                "favicon.ico", "configuration.json", "manifest.webmanifest"):
        (tmp_path / nom).write_bytes(nom.encode())
    html = '''<html><link href="style.css?v=ancien"><script src="script.js"></script>
    <img src='image.svg'><img src="image.png"><img src="image.webp"><img src="image.jpg">
    <link href="favicon.ico"><link href="configuration.json"><link href="manifest.webmanifest">
    <script src="https://exemple.fr/script.js?v=ancien"></script>
    <script src="http://exemple.fr/script.js"></script><script src="//exemple.fr/script.js"></script>
    <img src="data:image/png;base64,eA=="><img src="absent.svg"><a href="app.html">Application</a>
    <img data-src="image.svg"><img src="http://[invalide"><script src="///script.js"></script>
    <link href="/style.css"><script src="script.js?autre=oui&amp;v=ancien#debut"></script>
    <a href="__ORIGINE__/">Origine</a></html>'''
    for nom in ("index.html", "app.html", "autre.html", "404.html"):
        (tmp_path / nom).write_text(html, encoding="utf-8")
    (tmp_path / "pages").mkdir()
    (tmp_path / "pages/index.html").write_text('<script src="../script.js"></script>', encoding="utf-8")
    petite = FastAPI()
    petite.add_exception_handler(HTTPException, api.erreur_http)
    petite.add_middleware(api.EntetesSecurite)
    petite.mount("/", api.Interface(directory=tmp_path, html=True))
    return TestClient(petite, base_url="http://terroir.test:8080"), tmp_path


def test_verrous_par_commune_et_progression(serveur):
    ville = charger_ville("68224")
    entree, terminer = Event(), Event()

    def charger(code, dossier, *, progres):
        if code == "00070":
            progres("contour", "fait")
            progres("restaurants", "en_cours")
            entree.set()
            assert terminer.wait(5), "Le chargement doit être libéré"
        return replace(ville, code=code)

    absent = serveur.get("/api/villes/00070/chargement").json()
    assert absent["etat"] == "absent" and all(e["etat"] == "attente" for e in absent["etapes"])
    assert [(e["cle"], e["libelle"]) for e in absent["etapes"]] == list(api.ETAPES)
    with patch("api.charger_ville", side_effect=charger) as chargeur, ThreadPoolExecutor(3) as threads:
        premiere = threads.submit(serveur.get, "/api/villes/00070")
        try:
            assert entree.wait(3)
            seconde = threads.submit(serveur.get, "/api/villes/00070")
            autre = threads.submit(serveur.get, "/api/villes/68224")
            assert autre.result(2).status_code == 200
            debut = perf_counter()
            progression = serveur.get("/api/villes/00070/chargement").json()
            assert perf_counter() - debut < 1
            assert progression["etat"] == "en_cours"
            assert [e["etat"] for e in progression["etapes"]][:2] == ["fait", "en_cours"]
            assert not premiere.done() and not seconde.done()
        finally:
            terminer.set()
        assert premiere.result(3).status_code == seconde.result(3).status_code == 200
        assert chargeur.call_count == 2
    pret = serveur.get("/api/villes/00070/chargement").json()
    assert pret["etat"] == "pret" and all(e["etat"] == "fait" for e in pret["etapes"])


def test_progression_validation_et_echec(serveur):
    for code in ("1234", "123456", "2C123", "0A123", "abcde"):
        reponse = serveur.get(f"/api/villes/{code}/chargement")
        assert reponse.status_code == 400 and reponse.json() == {"erreur": api.MESSAGES["ville"]}
    for code in ("2a004", "2B033"):
        assert serveur.get(f"/api/villes/{code}/chargement").json()["etat"] == "absent"

    def echouer(code, dossier, *, progres):
        progres("contour", "erreur")
        raise ErreurDonnees("Source indisponible.")

    with patch("api.charger_ville", side_effect=echouer):
        assert serveur.get("/api/villes/00071").status_code == 400
    apres = serveur.get("/api/villes/00071/chargement").json()
    assert apres["etat"] == "absent" and all(e["etat"] == "attente" for e in apres["etapes"])


def test_compression_et_reutilisation_du_cache(serveur):
    route = "/api/villes/68224"
    originale = serveur.get(route, headers={"Accept-Encoding": "identity"})
    for _ in range(2):
        with serveur.stream("GET", route, headers={"Accept-Encoding": "gzip"}) as reponse:
            assert reponse.headers["Content-Encoding"] == "gzip"
            assert json.loads(gzip.decompress(b"".join(reponse.iter_raw()))) == originale.json()
    assert serveur.get(route, headers={"Accept-Encoding": "identity"}).content == originale.content
    assert "content-encoding" not in serveur.get("/api/sante").headers
    volumineuse = serveur.post("/api/projets", content=b"x" * (256 * 1024 + 1),
                              headers={"Accept-Encoding": "gzip"})
    assert volumineuse.status_code == 413
    assert volumineuse.json() == {"erreur": "Recherche trop volumineuse."}


@pytest.mark.parametrize("route", ["/", "/index.html", "/app.html", "/autre.html", "/404.html"])
def test_html_versionne_et_liens_externes(interface, route):
    connexion, dossier = interface
    reponse = connexion.get(route, headers={"If-Modified-Since": "Sun, 15 Nov 2099 12:00:00 GMT"})
    assert reponse.status_code == 200 and reponse.headers["Cache-Control"] == "no-cache"
    for nom in ("script.js", "style.css", "image.svg", "image.png", "image.webp", "image.jpg",
                "favicon.ico", "configuration.json", "manifest.webmanifest"):
        version = sha256((dossier / nom).read_bytes()).hexdigest()[:10]
        assert f"{nom}?v={version}" in reponse.text
    for lien in ('https://exemple.fr/script.js?v=ancien', 'http://exemple.fr/script.js',
                 '//exemple.fr/script.js', 'data:image/png;base64,eA==', 'absent.svg', 'href="app.html"',
                 'data-src="image.svg"', 'src="http://[invalide"', 'src="///script.js"'):
        assert lien in reponse.text
    version = sha256((dossier / "script.js").read_bytes()).hexdigest()[:10]
    assert f"script.js?autre=oui&amp;v={version}#debut" in reponse.text
    assert f'../script.js?v={version}' in connexion.get("/pages/").text
    assert connexion.head(route).content == b""
    assert connexion.head(route).headers["content-length"] == reponse.headers["content-length"]


def test_hash_actualise_et_cache_immuable(interface):
    connexion, dossier = interface
    chemin = dossier / "script.js"
    ancienne = sha256(chemin.read_bytes()).hexdigest()[:10]
    with patch("api.sha256", wraps=sha256) as hacher:
        premiere = connexion.get(f"/script.js?v={ancienne}")
        connexion.get(f"/script.js?v={ancienne}")
        assert hacher.call_count == 1
        assert premiere.headers["Cache-Control"] == "public, max-age=31536000, immutable"
        non_modifiee = connexion.get(f"/script.js?v={ancienne}", headers={"If-None-Match": premiere.headers["etag"]})
        assert non_modifiee.status_code == 304
        assert non_modifiee.headers["Cache-Control"] == premiere.headers["Cache-Control"]
        stat = chemin.stat()
        chemin.write_bytes(b"autre.js!")
        os.utime(chemin, ns=(stat.st_atime_ns, stat.st_mtime_ns + 10_000_000))
        nouvelle = sha256(chemin.read_bytes()).hexdigest()[:10]
        assert nouvelle != ancienne
        assert connexion.get(f"/script.js?v={ancienne}").headers["Cache-Control"] == "no-cache"
        assert hacher.call_count == 2
    assert f"script.js?v={nouvelle}" in connexion.get("/").text
    assert connexion.get(f"/script.js?v={nouvelle}").headers["Cache-Control"].endswith("immutable")
    for route in ("/script.js", "/script.js?v=incorrect", f"/app.html?v={nouvelle}", f"/absent?v={nouvelle}"):
        assert connexion.get(route).headers["Cache-Control"] == "no-cache"


@pytest.mark.parametrize("entetes,origine", [
    ({}, "http://terroir.test:8080"),
    ({"X-Forwarded-Proto": "https", "X-Forwarded-Host": "public.test:8443"}, "https://public.test:8443"),
    ({"X-Forwarded-Proto": "https"}, "https://terroir.test:8080"),
    ({"X-Forwarded-Host": "public.test"}, "http://public.test"),
])
def test_origine_html_et_routes_indexation(interface, serveur, entetes, origine):
    connexion, _ = interface
    reponse = connexion.get("/", headers=entetes)
    assert "__ORIGINE__" not in reponse.text and f'href="{origine}/"' in reponse.text
    with TestClient(api.app, base_url="http://terroir.test:8080") as public:
        robots = public.get("/robots.txt", headers=entetes)
        assert robots.headers["content-type"].startswith("text/plain")
        assert robots.text == f"User-agent: *\nDisallow: /api/\nSitemap: {origine}/sitemap.xml\n"
        sitemap = public.get("/sitemap.xml", headers=entetes)
        assert sitemap.headers["content-type"] == "application/xml"
        racine = ElementTree.fromstring(sitemap.content)
        urls = racine.findall("{*}url")
        assert len(urls) == 1 and urls[0].find("{*}loc").text == f"{origine}/"


def test_page_introuvable_et_api_json(interface, serveur):
    connexion, _ = interface
    reponse = connexion.get("/introuvable")
    assert reponse.status_code == 404 and "<html>" in reponse.text
    assert "__ORIGINE__" not in reponse.text and "script.js?v=" in reponse.text
    for public in (connexion, serveur):
        reponse = public.get("/api/introuvable")
        assert reponse.status_code == 404 and reponse.json() == {"erreur": "Ressource introuvable."}


def test_entetes_securite(interface, serveur):
    connexion, _ = interface
    reponses = [connexion.get("/"), connexion.get("/script.js"), connexion.get("/introuvable"),
                serveur.get("/api/sante"), serveur.get("/api/introuvable"),
                serveur.get("/api/villes/code_invalide"), serveur.get("/robots.txt"),
                serveur.get("/sitemap.xml"), serveur.post("/api/projets", content=b"x" * 262145)]
    with patch("api.charger_ville", side_effect=RuntimeError("Détail privé")):
        reponses.append(TestClient(api.app, raise_server_exceptions=False).get("/api/villes/00072"))
    assert reponses[-1].status_code == 500
    for reponse in reponses:
        for entete, valeur in api.ENTETES_SECURITE.items():
            assert reponse.headers[entete] == valeur
        assert "content-security-policy" not in reponse.headers


def test_notes_mulhouse_et_meilleur_site(serveur):
    ville = api.obtenir_ville("68224")[0]
    reponse = serveur.get("/api/villes/68224/notes")
    assert reponse.status_code == 200 and reponse.json()["concept"] == "passage"
    carreaux = reponse.json()["carreaux"]
    assert carreaux["type"] == "FeatureCollection"
    features = carreaux["features"]
    centres = score.candidats_grille(ville)
    assert len(features) == len(centres)
    valeurs = [f["properties"]["note"] for f in features]
    assert all(0 <= note <= 100 for note in valeurs) and max(valeurs) >= 99
    coins = np.array([[-100, -100], [100, -100], [100, 100], [-100, 100], [-100, -100]])
    for feature, centre in zip(features, centres):
        assert feature["type"] == "Feature" and feature["geometry"] == {
            "type": "Polygon", "coordinates": [api.anneau_wgs84(centre + coins)]}
    meilleur = serveur.get("/api/villes/68224/recommandations?n=1").json()["sites"][0]
    indice = np.flatnonzero(np.all(np.abs(centres - [meilleur["x"], meilleur["y"]]) <= 100, axis=1))
    assert len(indice) == 1 and valeurs[indice[0]] >= 90


@pytest.mark.parametrize("concept", ["passage", "quartier"])
def test_notes_correspondent_aux_evaluations(serveur, concept):
    ville = api.obtenir_ville("68224")[0]
    features = serveur.get(f"/api/villes/68224/notes?concept={concept}").json()["carreaux"]["features"]
    indices = [0, len(features) // 2, len(features) - 1,
               max(range(len(features)), key=lambda i: features[i]["properties"]["note"])]
    points = score.points_reference(ville)[indices]
    lon, lat = VERS_WGS84.transform(points[:, 0], points[:, 1])
    reponse = serveur.post("/api/villes/68224/evaluer", json={
        "concept": concept, "points": [{"lat": y, "lon": x} for x, y in zip(lon, lat)]})
    assert reponse.status_code == 200
    assert [s["percentile"] for s in reponse.json()["points"]] == [
        features[i]["properties"]["note"] for i in indices]


def test_notes_reseau_et_cache_distribution(serveur):
    route = "/api/villes/68224/notes"
    with patch("api.score.evaluer", wraps=score.evaluer) as calcul:
        passage = serveur.get(route)
        assert serveur.get(route).content == passage.content and calcul.call_count == 1
        quartier = serveur.get(f"{route}?concept=quartier")
        assert calcul.call_count == 1
        api.notes.clear()
        assert serveur.get(route).content == passage.content and calcul.call_count == 1
        reseau = serveur.get(f"{route}?concept=quartier&reseau=47.7526,7.3255")
        assert reseau.status_code == 200 and reseau.json() != quartier.json()
        assert calcul.call_count == 2
    api.notes.clear()
    with patch("api.score.evaluer", wraps=score.evaluer) as calcul:
        parametres = [("type", "restaurant"), ("type", "cafe"), ("cuisine", "pizza"),
                      ("cuisine", "italian"), ("rayon", "aucun")]
        premiere = serveur.get(route, params=parametres)
        normalisee = [("type", "CAFE"), ("type", "restaurant"), ("type", "cafe"),
                      ("cuisine", "italian"), ("cuisine", "pizza"), ("rayon", "aucun")]
        assert serveur.get(route, params=normalisee).content == premiere.content and calcul.call_count == 1
    assert len(api.distributions) == 3


def test_notes_validation_partagee(serveur):
    for parametres in ({"concept": "autre"}, {"rayon": "nan"}, {"rayon": "x"},
                       {"rayon": "99"}, {"rayon": "5001"}, {"reseau": "invalide"},
                       {"reseau": "0,0"}, [("reseau", "47.75,7.32")] * 101):
        notes = serveur.get("/api/villes/68224/notes", params=parametres)
        recommandations = serveur.get("/api/villes/68224/recommandations", params=parametres)
        assert notes.status_code == recommandations.status_code == 400
        assert notes.json() == recommandations.json()
    assert serveur.get("/api/villes/68224/notes?concept=autre").json() == {"erreur": api.MESSAGES["concept"]}


def test_notes_cache_lru_et_reference_vide(serveur):
    api.obtenir_ville("68224")
    vide = {cle: np.array([]) for cle in ("passage", "quartier", "valeurs_passage", "valeurs_quartier")}
    with patch("api.obtenir_distribution", return_value=vide) as distribution, \
            patch("api.score.candidats_grille", return_value=np.empty((0, 2))):
        for rayon in range(100, 165):
            assert serveur.get(f"/api/villes/68224/notes?rayon={rayon}").json()["carreaux"]["features"] == []
        assert len(api.notes) == 64 and distribution.call_count == 65
        serveur.get("/api/villes/68224/notes?rayon=101")
        serveur.get("/api/villes/68224/notes?rayon=165")
        serveur.get("/api/villes/68224/notes?rayon=101")
        assert distribution.call_count == 66
        serveur.get("/api/villes/68224/notes?rayon=100")
        assert distribution.call_count == 67 and len(api.notes) == 64
