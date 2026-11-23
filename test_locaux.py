"""Vérifier les indices de vacance sans confondre fermeture et disponibilité locative."""

from datetime import date, timedelta
import json
import math
from pathlib import Path
import shutil
from unittest.mock import Mock, patch

import pytest
import requests

from donnees import (ErreurDonnees, VERS_METRES, VERS_WGS84, charger_ville,
                     fusionner_locaux, lire_locaux, lire_sirene,
                     telecharger_locaux, telecharger_sirene)
from score import recommander


REFERENCE = date(2026, 11, 11)
ORIGINE = VERS_METRES.transform(7.3255, 47.7526)
BORNES = (ORIGINE[0] - 1000, ORIGINE[0] + 1000, ORIGINE[1] - 1000, ORIGINE[1] + 1000)


def etablissement(siret="1", distance=0, jours=30, **champs):
    lon, lat = VERS_WGS84.transform(ORIGINE[0] + distance, ORIGINE[1])
    return {"siret": siret, "activite_principale": "56.10A", "date_creation": "2020-01-01",
            "date_fermeture": (REFERENCE - timedelta(days=jours)).isoformat(),
            "etat_administratif": "F", "latitude": str(lat), "longitude": str(lon),
            "adresse": "12 RUE DU TEST", **champs}


@pytest.mark.parametrize("jours,retenu", [(0, True), (730, True), (731, False), (-1, False)])
def test_fermeture_recente(jours, retenu):
    locaux = lire_sirene([etablissement(jours=jours)], BORNES, REFERENCE)
    assert bool(locaux) == retenu
    if retenu:
        assert locaux[0] == {"id": "sirene/1", "source": "sirene", "lat": float(etablissement()["latitude"]),
                             "lon": float(etablissement()["longitude"]), "nom": "", "ancien": "restaurant",
                             "adresse": "12 Rue Du Test",
                             "depuis": (REFERENCE - timedelta(days=jours)).isoformat()}


@pytest.mark.parametrize("adresse", ["BP 12 MULHOUSE", "12 RUE X CHEZ DUPONT", "CS 12345",
                                    "Domiciliation 4 rue X"])
def test_adresse_sans_local(adresse):
    assert lire_sirene([etablissement(adresse=adresse)], BORNES, REFERENCE) == []


@pytest.mark.parametrize("distance,naf,retenu", [(19.9, "56.10C", False), (20.1, "56.10A", True),
                                               (0, "47.11B", True)])
def test_successeur_actif(distance, naf, retenu):
    ferme = etablissement()
    actif = etablissement("2", distance, etat_administratif="A", activite_principale=naf,
                          date_creation="2010-01-01", date_fermeture=None)
    assert bool(lire_sirene([ferme, actif], BORNES, REFERENCE)) == retenu
    assert bool(lire_sirene([actif, ferme], BORNES, REFERENCE)) == retenu


def test_fusion_sirene_et_coordonnees_invalides():
    anciens = [etablissement("ancien", jours=200),
               etablissement("recent", 9, 5, activite_principale="56.10C"),
               etablissement("distinct", 20, 10)]
    invalides = [etablissement(str(i), latitude=valeur) for i, valeur in enumerate(
        (None, "[NON-DIFFUSIBLE]", "nan", "inf", "91"))]
    invalides += [etablissement("longitude", longitude="[NON-DIFFUSIBLE]"),
                  etablissement("sans_date", date_fermeture=None),
                  etablissement("date_invalide", date_fermeture="inconnue"),
                  etablissement("hors_cadre", 2000)]
    attendu = lire_sirene(anciens + invalides, BORNES, REFERENCE)
    assert [p["id"] for p in attendu] == ["sirene/recent", "sirene/distinct"]
    assert attendu[0]["ancien"] == "restauration rapide"
    assert lire_sirene(list(reversed(anciens)), BORNES, REFERENCE) == attendu


def test_fusion_osm_sirene():
    epicerie = {"id": "node/1", "genre": "epicerie", "nom": "Marché", "lat": 47.7526,
                "lon": 7.3255, "detail": "grocery", "rue": "12 rue X"}
    vacants = [{**epicerie, "id": f"node/{i}", "genre": "vacant", "detail": detail,
                "lon": 7.3255 + i / 1000} for i, detail in enumerate(
                    ("vacant", "cafe", "fast_food", "pub", "hairdresser", "yes"), 2)]
    vacants[0]["lon"] = 7.3255
    epiceries, osm = lire_locaux([epicerie, *vacants], BORNES)
    assert epiceries == [{"id": "node/1", "nom": "Marché", "lat": 47.7526,
                          "lon": 7.3255, "type": "grocery"}]
    sirene = lire_sirene([etablissement("proche", 14.9), etablissement("eloigne", -15.1)],
                         BORNES, REFERENCE)
    locaux = fusionner_locaux(osm, sirene)
    assert len(locaux) == len(osm) + 1
    assert locaux[0] == {**osm[0], "ancien": "restaurant", "depuis": sirene[0]["depuis"]}
    assert locaux[0]["source"] == "osm" and locaux[-1]["source"] == "sirene"
    assert [p["ancien"] for p in locaux[1:-1]] == ["café", "restauration rapide", "bar", "hairdresser", "commerce"]
    assert osm[0]["depuis"] is None and osm[0]["ancien"] == ""
    cafe = [{**osm[0], "ancien": "café"}]
    assert fusionner_locaux(cafe, sirene)[0]["ancien"] == "café"
    assert lire_locaux([{**epicerie, "lat": 0, "lon": 0}], BORNES) == ([], [])
    with pytest.raises(ErreurDonnees):
        lire_locaux([{**epicerie, "lat": math.nan}], BORNES)


def test_telechargement_locaux(tmp_path):
    tags = [{"shop": "grocery", "name": "Marché", "addr:housenumber": "12", "addr:street": "rue X"},
            {"shop": "vacant", "old_name": "Ancien"}, {"vacant": "yes", "shop": "general"},
            {"disused:shop": "", "shop": "convenience"}, {"disused:amenity": "cafe"},
            {"disused:shop": "bakery", "disused:amenity": "restaurant", "shop": "vacant"}]
    elements = [{"type": "node", "id": i, "lat": 47.7526, "lon": 7.3255, "tags": t}
                for i, t in enumerate(tags)]
    elements += [{"type": "way", "id": 8, "center": {"lat": 47.7526, "lon": 7.3255},
                  "tags": {"shop": "supermarket", "addr:street": "rue Y"}},
                 {"type": "relation", "id": 9, "center": None}]
    reponse = Mock()
    reponse.json.return_value = {"elements": elements}
    destination = tmp_path / "locaux.json"
    with patch("donnees.requests.post", side_effect=[requests.Timeout("essai"), reponse]) as requete:
        telecharger_locaux(BORNES, destination)
    contenu = json.loads(destination.read_text(encoding="utf-8"))
    assert [p["genre"] for p in contenu] == ["epicerie", *(["vacant"] * 5), "epicerie"]
    assert [p["detail"] for p in contenu] == ["grocery", "vacant", "general", "convenience", "cafe", "bakery", "supermarket"]
    assert contenu[0]["rue"] == "12 rue X" and contenu[-1]["rue"] == "rue Y"
    assert contenu[1]["nom"] == "Ancien" and contenu[-1]["id"] == "way/8"
    assert [appel.args[0] for appel in requete.call_args_list] == [
        "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
    ouest, sud, est, nord = VERS_WGS84.transform_bounds(
        BORNES[0], BORNES[2], BORNES[1], BORNES[3], densify_pts=101)
    cadre = f"({sud},{ouest},{nord},{est})"
    assert requete.call_args.kwargs["data"]["data"] == (
        '[out:json][timeout:180];('
        f'nwr["shop"~"^(convenience|supermarket|greengrocer|deli|grocery|general)$"]{cadre};'
        f'nwr["shop"="vacant"]{cadre};nwr["vacant"="yes"]{cadre};nwr["disused:shop"]{cadre};'
        f'nwr["disused:amenity"~"^(restaurant|fast_food|cafe|bar|pub)$"]{cadre};);out center tags;')
    assert requete.call_args.kwargs["timeout"] == 190
    for invalide in ({"elements": [], "remark": "incomplet"}, {}, {"elements": None},
                     {"elements": ["invalide"]}, {"elements": [{"center": [1, 2]}]},
                     {"elements": [{**elements[0], "tags": None}]},
                     {"elements": [{**elements[0], "lat": 91}]}):
        reponse.json.return_value = invalide
        with patch("donnees.requests.post", return_value=reponse):
            with pytest.raises(ErreurDonnees):
                telecharger_locaux(BORNES, destination)
        assert json.loads(destination.read_text(encoding="utf-8")) == contenu
        assert not destination.with_suffix(".json.part").exists()


def test_telechargement_sirene(tmp_path):
    premier = {**etablissement(), "commune": "68224"}
    second = {**etablissement("2", 100), "commune": "68224", "activite_principale": "56.10C"}
    reponses = [Mock(), Mock(), Mock()]
    for reponse, pages, etabs in zip(reponses, (2, 2, 1), (
            [premier, {**premier, "siret": "ailleurs", "commune": "68066"}],
            [premier, {**premier, "siret": "autre_naf", "activite_principale": "47.11B"}], [second])):
        reponse.json.return_value = {"total_pages": pages, "results": [{"matching_etablissements": etabs}]}
    destination = tmp_path / "sirene" / "sirene_68224.json"
    with patch("donnees.requests.get", side_effect=[requests.Timeout("essai"), *reponses]) as requete, \
            patch("donnees.sleep") as pause:
        telecharger_sirene("68224", destination)
    contenu = json.loads(destination.read_text(encoding="utf-8"))
    assert contenu == [{k: v for k, v in p.items() if k != "commune"} for p in (premier, second)]
    urls = [appel.args[0] for appel in requete.call_args_list]
    assert urls[0] == urls[1]
    assert urls[2].endswith("activite_principale=56.10A&code_commune=68224&per_page=25&page=2")
    assert urls[3].endswith("activite_principale=56.10C&code_commune=68224&per_page=25&page=1")
    assert pause.call_count == 4 and pause.call_args_list[0].args == (2,)
    assert requete.call_args.kwargs["timeout"] == 30
    with patch("donnees.requests.get", side_effect=[reponses[2], *([requests.Timeout("échec")] * 5)]), \
            patch("donnees.sleep"):
        with pytest.raises(ErreurDonnees):
            telecharger_sirene("68224", destination)
    assert json.loads(destination.read_text(encoding="utf-8")) == contenu
    assert not destination.with_suffix(".json.part").exists()
    for invalide in ({}, {"total_pages": 1, "results": [None]},
                     {"total_pages": 1, "results": [{"matching_etablissements": [None]}]}):
        reponse = Mock()
        reponse.json.return_value = invalide
        with patch("donnees.requests.get", return_value=reponse), patch("donnees.sleep"):
            with pytest.raises(ErreurDonnees):
                telecharger_sirene("68224", destination)
        assert json.loads(destination.read_text(encoding="utf-8")) == contenu
        assert not destination.with_suffix(".json.part").exists()


def test_sources_optionnelles(tmp_path):
    brut, cache = tmp_path / "brut", tmp_path / "cache"
    brut.mkdir()
    cache.mkdir()
    for nom in ("commune_68224.geojson", "osm_68224.json", "activite_68224.json"):
        shutil.copyfile(Path("data/brut") / nom, brut / nom)
    shutil.copyfile("data/cache/population_68224.csv", cache / "population_68224.csv")
    (brut / "lieux_68224.json").write_text("[]", encoding="utf-8")
    with patch("donnees.requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.requests.post", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.telecharger_locaux", side_effect=ErreurDonnees("Échec simulé")) as osm, \
            patch("donnees.telecharger_sirene", side_effect=ErreurDonnees("Échec simulé")) as sirene:
        ville = charger_ville("68224", tmp_path, date_reference=REFERENCE)
        assert ville.epiceries == ville.locaux == []
        assert len(ville.avertissements) == 2
        assert all("téléchargement impossible" in message for message in ville.avertissements)
        osm.assert_called_once_with(ville.bornes, brut / "locaux_68224.json")
        sirene.assert_called_once_with("68224", brut / "sirene" / "sirene_68224.json")
        shutil.copyfile("data/brut/locaux_68224.json", brut / "locaux_68224.json")
        avec_osm = charger_ville("68224", tmp_path, date_reference=REFERENCE)
        assert avec_osm.epiceries and avec_osm.locaux
        assert all(p["source"] == "osm" for p in avec_osm.locaux)
        assert osm.call_count == 1
        assert recommander(ville, n=1) == recommander(avec_osm, n=1)
        (brut / "locaux_68224.json").write_text("{}", encoding="utf-8")
        invalide = charger_ville("68224", tmp_path, date_reference=REFERENCE)
        assert invalide.epiceries == invalide.locaux == []
        assert any("source invalide" in message for message in invalide.avertissements)
        (brut / "sirene").mkdir()
        (brut / "sirene" / "sirene_68224.json").write_text(json.dumps([etablissement()]), encoding="utf-8")
        avec_sirene = charger_ville("68224", tmp_path, date_reference=REFERENCE)
        assert avec_sirene.epiceries == [] and len(avec_sirene.locaux) == 1
        assert avec_sirene.locaux[0]["source"] == "sirene"
        (brut / "locaux_68224.json").unlink()
        osm.side_effect = lambda bornes, chemin: shutil.copyfile("data/brut/locaux_68224.json", chemin)
        telechargee = charger_ville("68224", tmp_path, date_reference=REFERENCE)
        assert telechargee.epiceries and {p["source"] for p in telechargee.locaux} == {"osm", "sirene"}
        appels = osm.call_count, sirene.call_count
        assert charger_ville("68224", tmp_path, date_reference=REFERENCE).locaux == telechargee.locaux
        assert (osm.call_count, sirene.call_count) == appels
