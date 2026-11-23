"""Reconnaissance des projets et paramètres explicables du catalogue."""

import pytest

from activites import CATALOGUE, analyser, profil


@pytest.mark.parametrize("texte,cle", [
    ("Je veux ouvrir une boulangerie artisanale", "boulangerie"),
    ("une boulengerie", "boulangerie"), ("des boulangeries", "boulangerie"),
    ("boulangerie pâtisserie", "boulangerie"), ("une pharmacie", "pharmacie"),
    ("salon de thé", "cafe"), ("un cafe", "cafe"), ("pizza à emporter", "restauration_rapide"),
    ("restaurant en livraison", "restauration_rapide"), ("une salle de sport", "salle_sport"),
    ("des epiceries", "superette"), ("épicerie bio", "epicerie_bio"), ("une boucherie", "boucherie"),
    ("primeur", "primeur"), ("cave à vin", "caviste"), ("une fromagerie", "fromagerie"),
    ("un opticien", "opticien"), ("audioprothésiste", "audioprothesiste"), ("un médecin", "medecin"),
    ("dentiste", "dentiste"), ("un kine", "kine"), ("une infirmière", "infirmier"),
    ("salon de coiffure", "coiffeur"), ("barbier", "barbier"), ("onglerie", "beaute"),
    ("une laverie", "laverie"), ("pressing", "pressing"), ("bureau de tabac", "tabac_presse"),
    ("des vêtements", "vetements"), ("des chaussures", "chaussures"), ("bijouterie", "bijouterie"),
    ("téléphonie", "telephonie"), ("une librairie", "librairie"), ("des vélos", "velo"),
    ("bricolage", "bricolage"), ("animalerie", "animalerie"), ("vétérinaire", "veterinaire"),
    ("garage", "garage"), ("des jouets", "jouets"), ("une crèche", "creche"),
    ("auto école", "auto_ecole"), ("agence immobilière", "agence_immobiliere"), ("un glacier", "glacier"),
    ("un fleuriste", "fleuriste"), ("un bar", "bar"),
])
def test_phrases(texte, cle):
    assert analyser(texte)["activite"] == cle


def test_options_et_ville():
    resultat = analyser("resto japonais pas cher pour étudiants à Strasbourg")
    assert resultat["activite"] == "restaurant"
    assert resultat["cuisine"] == ["japanese", "sushi"]
    assert resultat["clientele"] == ["etudiants"]
    assert resultat["gamme"] == "bas" and resultat["ville"] == "Strasbourg"
    assert resultat["reconnu"] == ["resto", "japonais", "pas cher", "étudiants"]
    assert analyser("boulangerie artisanale")["gamme"] == ""
    assert analyser("pizza à emporter")["cuisine"] == ["italian", "pizza"]
    assert analyser("pizza à emporter")["ville"] is None
    assert analyser("pizza à emporter à Paris")["ville"] == "Paris"
    assert analyser("cave à vin")["ville"] is None
    assert analyser("bar à bière")["ville"] is None
    assert analyser("restaurant asiatique haut de gamme au centre-ville")["lieu"] == "passage"
    assert analyser("restaurant pour retraités dans Saint-Louis")["ville"] == "Saint-Louis"
    assert analyser("restaurant à Aix-en-Provence pour familles")["ville"] == "Aix-en-Provence"
    assert analyser("boulangerie de quartier")["lieu"] == "quartier"
    assert analyser("restaurant premium végétarien")["gamme"] == "haut"
    assert analyser("restaurant vegan")["cuisine"] == ["vegetarian", "vegan"]


def test_inconnu_et_ambigu():
    inconnu = analyser("Projet encore indéfini")
    assert inconnu["activite"] is None and len(inconnu["alternatives"]) == 4
    assert len(analyser("un restaurant ou une boulangerie")["alternatives"]) == 4
    assert not analyser("boulangerie pâtisserie")["alternatives"]


def test_catalogue_et_options_sans_mutation():
    assert 40 <= len(CATALOGUE) <= 50
    for entree in CATALOGUE.values():
        assert sum(entree["poids"].values()) == pytest.approx(1)
        assert entree["rayon"] > 0 and entree["beta"] > 0
        assert -1 <= entree["revenu"] <= 1
    base = profil("restaurant")
    cible = profil("restaurant", ["etudiants", "actifs", "familles", "seniors", "touristes"], "haut", "quartier")
    assert sum(cible["poids"].values()) == pytest.approx(1)
    assert cible["segments"]["ind_18_24"] == 2
    assert cible["segments"]["ind_0_3"] == 1.5
    assert cible["segments"]["ind_65p"] == 2
    assert cible["revenu"] == .4 and "tourism=*" in cible["complements"]
    assert base == profil("restaurant")
    assert profil("bijouterie", gamme="haut")["revenu"] == .9
    assert profil("laverie", gamme="bas")["revenu"] == -.7
    assert profil("creche")["segments"] == {"ind_0_3": 3}
