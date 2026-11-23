"""Chargements concurrents et progression, sans requête vers les sources distantes."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
from threading import Event, Lock
from time import sleep
from unittest.mock import Mock, patch
import zipfile

import pytest
import requests

import donnees
from donnees import ErreurDonnees, charger_ville, telecharger_lieux


@pytest.fixture
def sources(tmp_path):
    brut, cache = tmp_path / "brut", tmp_path / "cache"
    brut.mkdir()
    cache.mkdir()
    for nom in ("commune_68224.geojson", "osm_68224.json", "activite_68224.json"):
        shutil.copyfile(Path("data/brut") / nom, brut / nom)
    shutil.copyfile("data/cache/population_68224.csv", cache / "population_68224.csv")
    (brut / "locaux_68224.json").write_text("[]", encoding="utf-8")
    (brut / "lieux_68224.json").write_text("[]", encoding="utf-8")
    (brut / "sirene").mkdir()
    (brut / "sirene/sirene_68224.json").write_text("[]", encoding="utf-8")
    return tmp_path


def test_telechargements_concurrents_et_progres(sources):
    restaurants, activite, sirene = Event(), Event(), Event()
    evenements, chevauchements = [], []
    verrou = Lock()
    for nom in ("osm_68224.json", "activite_68224.json", "sirene/sirene_68224.json"):
        (sources / "brut" / nom).unlink()

    def telecharger(entree, autre, chemin):
        entree.set()
        assert autre.wait(3), "Les téléchargements doivent se recouvrir"
        assert sirene.wait(3), "SIRENE doit démarrer sans attendre Overpass"
        shutil.copyfile(Path("data/brut") / chemin.name, chemin)

    def telecharger_sirene(code, chemin):
        sirene.set()
        assert restaurants.wait(3) and activite.wait(3)
        chemin.write_text("[]", encoding="utf-8")

    def progres(etape, etat):
        acquis = verrou.acquire(blocking=False)
        if not acquis:
            chevauchements.append(etape)
            return
        try:
            sleep(0.002)
            evenements.append((etape, etat))
        finally:
            verrou.release()

    with patch("donnees.telecharger_concurrents",
               side_effect=lambda bornes, chemin: telecharger(restaurants, activite, chemin)), \
            patch("donnees.telecharger_activite",
                  side_effect=lambda bornes, chemin: telecharger(activite, restaurants, chemin)), \
            patch("donnees.telecharger_sirene", side_effect=telecharger_sirene):
        ville = charger_ville("68224", sources, progres=progres)
    assert ville.code == "68224" and ville.concurrents
    assert not chevauchements
    for etape in ("contour", "restaurants", "activite", "habitants", "locaux", "sirene"):
        assert [etat for cle, etat in evenements if cle == etape] == (
            ["en_cours", "fait"] if etape in ("restaurants", "activite", "sirene") else ["fait"])


def test_limite_overpass_et_repli(tmp_path):
    verrou, deux_appels = Lock(), Event()
    presents = maximum = 0

    def poster(serveur, **kwargs):
        nonlocal presents, maximum
        with verrou:
            presents += 1
            maximum = max(maximum, presents)
            if presents == 2:
                deux_appels.set()
        try:
            assert deux_appels.wait(3), "Deux appels doivent pouvoir démarrer ensemble"
            sleep(0.01)
            if "overpass-api.de" in serveur:
                raise requests.Timeout("Repli simulé")
            reponse = Mock()
            reponse.json.return_value = {"elements": []}
            return reponse
        finally:
            with verrou:
                presents -= 1

    bornes = (4100000, 4101000, 2800000, 2801000)
    fonctions = (donnees.telecharger_concurrents, donnees.telecharger_activite,
                 donnees.telecharger_locaux, telecharger_lieux)
    with patch("donnees.requests.post", side_effect=poster) as requetes, ThreadPoolExecutor(12) as threads:
        taches = [threads.submit(fonctions[i % 4], bornes, tmp_path / f"{i}.json") for i in range(12)]
        for tache in taches:
            tache.result(5)
    assert maximum == 2 and presents == 0 and requetes.call_count == 24
    assert len(list(tmp_path.glob("*.json"))) == 12
    assert not list(tmp_path.glob("*.part"))


@pytest.mark.parametrize("etape,fonction,chemin", [
    ("contour", "telecharger_fichier", "brut/commune_68224.geojson"),
    ("restaurants", "telecharger_concurrents", "brut/osm_68224.json"),
    ("activite", "telecharger_activite", "brut/activite_68224.json"),
    ("habitants", "telecharger_fichier", "cache/population_68224.csv"),
    ("locaux", "telecharger_locaux", "brut/locaux_68224.json"),
    ("sirene", "telecharger_sirene", "brut/sirene/sirene_68224.json"),
])
def test_echecs_obligatoires_et_optionnels(sources, etape, fonction, chemin):
    (sources / chemin).unlink()
    evenements = []
    with patch(f"donnees.{fonction}", side_effect=ErreurDonnees("Échec simulé")):
        if etape in ("locaux", "sirene"):
            ville = charger_ville("68224", sources, progres=lambda *evenement: evenements.append(evenement))
            libelle = "Locaux OSM et épiceries" if etape == "locaux" else "Locaux SIRENE"
            assert ville.concurrents and ville.population.sum() > 0
            assert ville.avertissements == [
                f"{libelle} indisponibles pour cette ville (téléchargement impossible)."]
        else:
            with pytest.raises(ErreurDonnees, match="Échec simulé"):
                charger_ville("68224", sources, progres=lambda *evenement: evenements.append(evenement))
    assert [etat for cle, etat in evenements if cle == etape] == ["en_cours", "erreur"]


def test_callback_defaillant_sans_effet(sources):
    callback = Mock(side_effect=RuntimeError("Observateur défaillant"))
    assert charger_ville("68224", sources, progres=callback).code == "68224"
    assert callback.call_count == 7


def test_archive_locale_sans_telechargement(sources):
    initiale = charger_ville("68224", sources)
    (sources / "cache/population_68224.csv").unlink()
    x, y = int(initiale.population_x[0]), int(initiale.population_y[0])
    with zipfile.ZipFile(sources / "brut/filosofi2021_200m_csv.zip", "w") as archive:
        archive.writestr("carreaux_200m_met.csv",
                         f"idcar_200m,ind\nCRS3035RES200mN{y - 100}E{x - 100},10\n")
    evenements = []
    assert charger_ville("68224", sources, progres=lambda *e: evenements.append(e)).population.sum() == 10
    assert ("habitants", "fait") in evenements and ("habitants", "en_cours") not in evenements
    assert (sources / "cache/france_200m.npy").exists()


def test_grille_distante_ne_bloque_pas_une_ville_en_cache(sources):
    for nom in ("commune_68066.geojson", "osm_68066.json", "activite_68066.json"):
        shutil.copyfile(Path("data/brut") / nom, sources / "brut" / nom)
    (sources / "brut/locaux_68066.json").write_text("[]", encoding="utf-8")
    (sources / "brut/sirene/sirene_68066.json").write_text("[]", encoding="utf-8")
    entree, terminer = Event(), Event()

    def grille(url, chemin):
        assert url == donnees.URL_GRILLE
        entree.set()
        assert terminer.wait(5)
        raise ErreurDonnees("Téléchargement interrompu")

    with patch("donnees.telecharger_fichier", side_effect=grille), ThreadPoolExecutor(2) as threads:
        distante = threads.submit(charger_ville, "68066", sources)
        try:
            assert entree.wait(3)
            locale = threads.submit(charger_ville, "68224", sources)
            assert locale.result(2).code == "68224"
        finally:
            terminer.set()
        with pytest.raises(ErreurDonnees, match="interrompu"):
            distante.result(3)


@pytest.mark.parametrize("etape,chemin", [
    ("contour", "brut/commune_68224.geojson"),
    ("restaurants", "brut/osm_68224.json"),
    ("activite", "brut/activite_68224.json"),
    ("habitants", "cache/population_68224.csv"),
    ("locaux", "brut/locaux_68224.json"),
    ("sirene", "brut/sirene/sirene_68224.json"),
])
def test_progression_source_locale_invalide(sources, etape, chemin):
    (sources / chemin).write_text("invalide", encoding="utf-8")
    evenements = []
    if etape in ("locaux", "sirene"):
        ville = charger_ville("68224", sources, progres=lambda *e: evenements.append(e))
        assert len(ville.avertissements) == 1 and "source invalide" in ville.avertissements[0]
    else:
        with pytest.raises(ErreurDonnees):
            charger_ville("68224", sources, progres=lambda *e: evenements.append(e))
    assert [etat for cle, etat in evenements if cle == etape] == ["erreur"]


def test_rafraichissement_et_repli_optionnel(sources):
    initiale = charger_ville("68224", sources)
    evenements = []

    def copier(parametre, chemin):
        if chemin.suffix == ".geojson":
            shutil.copyfile("data/brut/commune_68224.geojson", chemin)
        elif chemin.name != "filosofi2021_200m_csv.zip":
            shutil.copyfile(Path("data/brut") / chemin.name, chemin)

    with patch("donnees.telecharger_fichier", side_effect=copier), \
            patch("donnees.telecharger_concurrents", side_effect=copier), \
            patch("donnees.telecharger_activite", side_effect=copier), \
            patch("donnees.telecharger_lieux", side_effect=lambda bornes, chemin: chemin.write_text("[]", encoding="utf-8")), \
            patch("donnees.lire_population", return_value=(initiale.population_x, initiale.population_y,
                                                           initiale.population)), \
            patch("donnees.telecharger_locaux", side_effect=ErreurDonnees("Échec simulé")), \
            patch("donnees.telecharger_sirene", side_effect=ErreurDonnees("Échec simulé")):
        ville = charger_ville("68224", sources, rafraichir=True,
                              progres=lambda *evenement: evenements.append(evenement))
    assert ville.avertissements == [
        "Locaux OSM et épiceries : actualisation impossible, données en cache conservées.",
        "Locaux SIRENE : actualisation impossible, données en cache conservées."]
    for etape in ("contour", "restaurants", "activite", "habitants", "locaux", "sirene"):
        assert [etat for cle, etat in evenements if cle == etape] == [
            "en_cours", "erreur" if etape in ("locaux", "sirene") else "fait"]
