"""Demande de Huff, références communes, sources facultatives et cas locaux."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import csv
import io
import json
from pathlib import Path
from unittest.mock import Mock, patch
import zipfile

import numpy as np
import pytest
import requests

import activites
import donnees
from donnees import Ville, VERS_METRES, VERS_WGS84, ErreurDonnees, charger_ville, lire_lieux, lire_profil, telecharger_lieux
import opportunite
import score


@pytest.fixture
def ville():
    origine = np.array(VERS_METRES.transform(7.32,47.75))
    points = origine + np.array([[x,y] for x in range(-2000,2200,200) for y in range(-600,800,200)])
    contour = origine + np.array([[-2200,-800],[2200,-800],[2200,800],[-2200,800],[-2200,-800]])
    profil = {c:np.zeros(len(points)) for c in donnees.COLONNES_PROFIL}
    profil.update(ind_snv=np.full(len(points),20000*100),ind_18_24=np.full(len(points),20),
                  ind_0_3=np.full(len(points),5),ind_65p=np.full(len(points),15))
    return Ville("Test", "00000", (contour,), (), points[:,0],points[:,1],np.full(len(points),100), profil=profil)


def lieu(ville, dx, tag="shop=bakery", nom="Concurrent", cuisine=()):
    x,y = np.mean(ville.contours[0][:-1],axis=0)+[dx,0]
    lon,lat = VERS_WGS84.transform(x,y)
    return {"x":x,"y":y,"lat":lat,"lon":lon,"t":tag,"n":nom,"c":list(cuisine)}


def test_proximite_et_pole(ville):
    concurrents = [lieu(ville,x) for x in (-1500,-1400,-1300)]
    ville = replace(ville, lieux=concurrents)
    points = np.array([[concurrents[1]["x"],concurrents[1]["y"]],
                       [concurrents[1]["x"]+2800,concurrents[1]["y"]]])
    etat = opportunite.distribution(ville,"boulangerie")
    sites = opportunite.evaluer(etat,points)
    assert sites[1]["demande"] > sites[0]["demande"]
    assert sites[1]["note"] > sites[0]["note"]
    assert sites[0]["concurrents_zone"] == 3 and sites[1]["concurrents_zone"] == 0
    activite = {g:np.empty((0,2)) for g in donnees.GROUPES_ACTIVITE}
    activite["commerce"] = points[0]+np.array([[i,0] for i in range(25)])
    activite["transport"] = points[0]+np.array([[0,10],[10,10],[20,10]])
    ville = replace(ville,activite=activite,lieux=[{**p,"t":"amenity=restaurant"} for p in concurrents])
    sites = opportunite.evaluer(opportunite.distribution(ville,"restaurant"),points)
    assert sites[0]["note"] > sites[1]["note"]
    assert sites[0]["passage_note"] > sites[1]["passage_note"]


def test_huff_limite_et_calcul_independant(ville):
    ville = replace(ville,lieux=[lieu(ville,0)])
    profil = activites.profil("boulangerie")
    point = np.array([[ville.lieux[0]["x"]+650,ville.lieux[0]["y"]+50]])
    etat = opportunite.preparer(ville,profil)
    mesure = opportunite.mesurer(etat,point)
    distances = np.linalg.norm(etat["population"]-point[0],axis=1)
    concurrence = np.linalg.norm(etat["population"]-etat["positions"][0],axis=1)
    attraction = np.maximum(distances,75)**-2
    somme = np.where(concurrence<=1500,np.maximum(concurrence,75)**-2,0)
    attendu = np.sum(ville.population*(distances<=1000)*attraction/(attraction+somme))
    assert mesure["demande"][0] == pytest.approx(attendu)
    profil["beta"] = 10000
    mesure = opportunite.mesurer(opportunite.preparer(ville,profil),point)
    assert mesure["demande"][0] == pytest.approx(mesure["voronoi"][0])


def test_espacement_local_et_notes(ville):
    local = lieu(ville,-960)
    local = {k:v for k,v in local.items() if k not in ("t","c")}
    local.update(source="osm",adresse="12 rue du Test",ancien="commerce",depuis=None)
    ville = replace(ville,locaux=[local])
    etat = opportunite.distribution(ville,"boulangerie")
    resultat = opportunite.recommander(etat,20)
    sites = resultat["sites"]
    assert any(s["local"]==local for s in sites)
    for i,site in enumerate(sites):
        assert all(np.hypot(site["x"]-s["x"],site["y"]-s["y"])>=500 for s in sites[:i])
    reevalues = opportunite.evaluer(etat,[[s["x"],s["y"]] for s in sites])
    assert [s["note"] for s in sites] == [s["note"] for s in reevalues]
    assert all(0<=s["note"]<=100 for s in sites)


def test_cuisine_repli_et_absence_profil(ville):
    places = [lieu(ville,x,"amenity=restaurant",cuisine=("pizza",)) for x in (-500,0,500)]
    ville = replace(ville,lieux=places+[lieu(ville,1000,"amenity=restaurant",cuisine=("japanese",))])
    japonais = opportunite.distribution(ville,"restaurant",["japanese"])
    assert japonais["repli"] and len(japonais["concurrents"])==4
    assert not opportunite.distribution(ville,"restaurant",["pizza"])["repli"]
    sans = opportunite.distribution(replace(ville,profil=None),"pharmacie")
    assert "revenu" not in sans["poids"]
    site = opportunite.evaluer(sans,[[places[0]["x"],places[0]["y"]]])[0]
    assert site["revenu_moyen"] is None and site["part_segment"] is None
    assert any(r["titre"]=="Profil des habitants absent" for r in site["raisons"])


def test_profils_segments_revenus_complements(ville):
    ville = replace(ville,lieux=[lieu(ville,0,"healthcare=doctor"),lieu(ville,10,"amenity=doctors")])
    etat = opportunite.distribution(ville,"pharmacie")
    point = [[ville.lieux[0]["x"],ville.lieux[0]["y"]]]
    site = opportunite.evaluer(etat,point)[0]
    assert site["complements"]==2
    assert site["part_segment"]==pytest.approx(.15)
    assert site["revenu_moyen"]==20000
    revenu = opportunite.distribution(ville,"bijouterie")
    assert revenu["poids"]["revenu"] == .125 and sum(revenu["poids"].values())==pytest.approx(1)
    creche = opportunite.distribution(ville,"creche")
    assert np.all(creche["poids_population"]==15)


def test_cache_lru_et_verrou(ville):
    opportunite.cache.clear()
    with patch("opportunite.preparer",wraps=opportunite.preparer) as calcul, ThreadPoolExecutor(3) as threads:
        resultats = list(threads.map(lambda _:opportunite.distribution(ville,"restaurant"),range(3)))
        assert resultats[0] is resultats[1] is resultats[2] and calcul.call_count==1
    for cle in list(activites.CATALOGUE)[:17]:
        opportunite.distribution(ville,cle)
    assert len(opportunite.cache)==16
    assert opportunite.distribution(ville,"restaurant",clientele=["actifs","etudiants"]) is opportunite.distribution(ville,"restaurant",clientele=["etudiants","actifs"])


def test_profil_national_synthetique_et_alignement(tmp_path):
    archive = tmp_path/"profil.zip"
    colonnes = ["ind_snv","ind_0_3","ind_4_5","ind_6_10","ind_11_17","ind_18_24","ind_25_39","ind_40_54","ind_55_64","ind_65_79","ind_80p","men","men_pauv","men_1ind"]
    source = io.StringIO()
    auteur = csv.writer(source)
    auteur.writerow(["idcar_200m","ind",*colonnes])
    for i in range(3):
        auteur.writerow([f"CRS3035RES200mN2000E{1000+i*200}",100,*[j+1+i for j in range(14)]])
    with zipfile.ZipFile(archive,"w") as zippe:
        zippe.writestr("carreaux_200m_met.csv",source.getvalue())
    cache = tmp_path/"cache"
    resultat = lire_profil(archive,cache,np.array([1500,1100]),np.array([2100,2100]))
    assert resultat["ind_snv"].tolist()==[3,1]
    assert resultat["ind_4_10"].tolist()==[11,7]
    assert resultat["ind_40_64"].tolist()==[21,17]
    assert resultat["ind_65p"].tolist()==[25,21]
    assert np.load(cache/"france_200m_profil.npy").dtype==np.float32
    archive.unlink()
    assert np.array_equal(lire_profil(archive,cache,np.array([1100]),np.array([2100]))["men"],[12])
    assert lire_profil(archive,tmp_path/"absent",np.array([0]),np.array([0])) is None


def test_lieux_telechargement_validation_et_atomicite(tmp_path):
    origine = VERS_METRES.transform(7.32,47.75)
    bornes = (origine[0]-500,origine[0]+500,origine[1]-500,origine[1]+500)
    elements = [{"type":"node","id":1,"lat":47.75,"lon":7.32,
                 "tags":{"shop":"bakery","amenity":"cafe","name":"Pain","cuisine":"Pizza; italian"}},
                {"type":"way","id":2,"center":{"lat":47.75,"lon":7.32},"tags":{"healthcare":"nurse"}},
                {"type":"way","id":3,"tags":{"shop":"bakery"}}]
    reponse = Mock()
    reponse.json.return_value = {"elements":elements}
    destination = tmp_path/"lieux.json"
    with patch("donnees.requests.post",side_effect=[requests.Timeout("repli"),reponse]) as poster:
        telecharger_lieux(bornes,destination)
    assert poster.call_count==2 and 'nwr["shop"]' in poster.call_args.kwargs["data"]["data"]
    contenu = json.loads(destination.read_text(encoding="utf-8"))
    assert contenu[0]["t"]=="shop=bakery" and contenu[0]["c"]==["pizza","italian"]
    assert contenu[1]["t"]=="healthcare=nurse"
    assert len(lire_lieux(contenu,bornes))==2
    for invalide in ({"elements":None},{"elements":[],"remark":"incomplet"}, {"elements":[{**elements[0],"lat":91}]}):
        reponse.json.return_value=invalide
        with patch("donnees.requests.post",return_value=reponse), pytest.raises(ErreurDonnees):
            telecharger_lieux(bornes,destination)
        assert json.loads(destination.read_text(encoding="utf-8"))==contenu
        assert not destination.with_suffix(".json.part").exists()
    with pytest.raises(ErreurDonnees):
        lire_lieux([{**contenu[0],"c":"pizza"}],bornes)


@pytest.mark.parametrize("cle",["boulangerie","pharmacie"])
def test_mulhouse_lieux_reels(cle):
    if not Path("data/brut/lieux_68224.json").exists():
        pytest.skip("Cache des lieux typés de Mulhouse absent ; téléchargement interdit.")
    etat = opportunite.distribution(charger_ville("68224"),cle)
    assert opportunite.recommander(etat)["sites"]


def test_mulhouse_restaurants_locaux():
    ville = charger_ville("68224")
    lieux = [{"t":"amenity="+c.amenity,"n":c.nom,"c":list(c.cuisines),"lat":c.lat,"lon":c.lon,"x":c.x,"y":c.y} for c in ville.concurrents]
    etat = opportunite.distribution(replace(ville,lieux=lieux),"restaurant")
    assert etat["concurrents"] and etat["references"]["profil_disponible"]
    assert opportunite.recommander(etat)["sites"][0]["note"]>80


def test_lieux_et_profil_facultatifs_au_chargement(tmp_path):
    import shutil
    brut, cache = tmp_path/"brut", tmp_path/"cache"
    brut.mkdir()
    cache.mkdir()
    for nom in ("commune_68224.geojson","osm_68224.json","activite_68224.json"):
        shutil.copyfile(Path("data/brut")/nom,brut/nom)
    shutil.copyfile("data/cache/population_68224.csv",cache/"population_68224.csv")
    (brut/"locaux_68224.json").write_text("[]",encoding="utf-8")
    (brut/"sirene").mkdir()
    (brut/"sirene/sirene_68224.json").write_text("[]",encoding="utf-8")
    progres = []
    initiale = charger_ville("68224",tmp_path,progres=lambda *e:progres.append(e))
    assert initiale.lieux == [] and initiale.profil is None
    assert ("lieux","erreur") in progres
    assert any("Commerces et services par type indisponibles" in m for m in initiale.avertissements)
    (brut/"lieux_68224.json").write_text(json.dumps([{"t":"shop=bakery","n":"Pain","c":[],"lat":47.75,"lon":7.32}]),encoding="utf-8")
    grille = np.column_stack((initiale.population_x,initiale.population_y,initiale.population))
    np.save(cache/"france_200m.npy",grille.astype(np.float32))
    np.save(cache/"france_200m_profil.npy",np.full((len(grille),11),np.nan,dtype=np.float32))
    progres.clear()
    ville = charger_ville("68224",tmp_path,progres=lambda *e:progres.append(e))
    assert len(ville.lieux)==1 and "x" in ville.lieux[0] and ville.profil is None
    assert ("lieux","fait") in progres and np.array_equal(ville.population,initiale.population)
    assert any("Profil des habitants indisponible" in m for m in ville.avertissements)
    (brut/"lieux_68224.json").write_text("{}",encoding="utf-8")
    assert charger_ville("68224",tmp_path).lieux == []


def test_voronoi_exclut_les_sites_confondus(ville):
    concurrent = lieu(ville,0)
    ville = replace(ville,lieux=[concurrent])
    etat = opportunite.distribution(ville,"boulangerie")
    resultat = opportunite.evaluer(etat,[[concurrent["x"],concurrent["y"]]])[0]
    assert resultat["voronoi"] == 0
    assert resultat["plus_proche"] == 0
