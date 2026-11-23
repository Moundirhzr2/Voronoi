"""Projets validés et persistés dans SQLite, sans connexion partagée entre threads."""

from __future__ import annotations

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import secrets
import sqlite3
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

import activites


CHEMIN_BDD = Path(__file__).resolve().parent / "data" / "projets.db"


class Position(BaseModel):
    """Coordonnées limitées au périmètre des données métropolitaines."""

    model_config = ConfigDict(extra="forbid")
    lat: float = Field(ge=41, le=51.6)
    lon: float = Field(ge=-5.6, le=10)


class SiteReseau(Position):
    """Établissement du client conservé dans le projet."""

    id: str = Field(max_length=40)
    nom: str = Field(max_length=120)


class Adresse(Position):
    """Adresse à suivre au fil des visites et de la sélection."""

    id: str = Field(max_length=40)
    libelle: str = Field(max_length=200)
    note: str = Field(default="", max_length=2000)
    statut: Literal["a_etudier", "visite", "retenu", "ecarte"] = "a_etudier"


class Projet(BaseModel):
    """État complet remplaçable d'une étude d'implantation."""

    model_config = ConfigDict(extra="forbid")
    nom: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    ville: str = Field(pattern=r"^[0-9][0-9AB][0-9]{3}$")
    concept: Literal["passage", "quartier"] = "passage"
    types: list[Annotated[str, Field(max_length=40)]] = Field(default_factory=list, max_length=10)
    cuisine: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=500)
    activite: str | None = None
    clientele: list[str] = Field(default_factory=list, max_length=5)
    gamme: Literal["", "haut", "bas"] = ""
    lieu: Literal["", "passage", "quartier"] = ""
    rayon: int | None = Field(default=1000, ge=300, le=3000)
    ecart: int = Field(default=800, ge=0, le=3000)
    rayon_concurrence: int = Field(default=500, ge=100, le=3000)
    n: int = Field(default=5, ge=1, le=20)
    reseau: list[SiteReseau] = Field(default_factory=list, max_length=100)
    adresses: list[Adresse] = Field(default_factory=list, max_length=200)

    @field_validator("activite")
    @classmethod
    def activite_connue(cls, valeur):
        if valeur is not None:
            activites.valider(valeur)
        return valeur

    @field_validator("clientele")
    @classmethod
    def clienteles_connues(cls, valeur):
        activites.valider("restaurant", valeur)
        return valeur


@contextmanager
def connexion():
    """Fermer aussi la connexion : le contexte SQLite seul gère la transaction."""
    with closing(sqlite3.connect(CHEMIN_BDD)) as base, base:
        base.execute("CREATE TABLE IF NOT EXISTS projets "
                     "(id TEXT PRIMARY KEY, donnees TEXT NOT NULL, cree TEXT NOT NULL, modifie TEXT NOT NULL)")
        yield base


def creer(projet: Projet) -> dict:
    """Attribuer un identifiant imprévisible et dater la création en UTC."""
    identifiant = secrets.token_urlsafe(9)
    maintenant = datetime.now(timezone.utc).isoformat()
    with connexion() as base:
        base.execute("INSERT INTO projets VALUES (?, ?, ?, ?)",
                     (identifiant, projet.model_dump_json(), maintenant, maintenant))
    return {"id": identifiant, "cree": maintenant, "modifie": maintenant, **projet.model_dump()}


def obtenir(identifiant: str) -> dict | None:
    """Relire le projet depuis le disque à chaque appel."""
    with connexion() as base:
        ligne = base.execute("SELECT donnees, cree, modifie FROM projets WHERE id = ?",
                             (identifiant,)).fetchone()
    return ({"id": identifiant, "cree": ligne[1], "modifie": ligne[2],
             "concept": "passage", "description": "", "activite": None,
             "clientele": [], "gamme": "", "lieu": "", **json.loads(ligne[0])}
            if ligne else None)


def remplacer(identifiant: str, projet: Projet) -> dict | None:
    """Remplacer atomiquement les données en conservant la date de création."""
    maintenant = datetime.now(timezone.utc).isoformat()
    with connexion() as base:
        ligne = base.execute("UPDATE projets SET donnees = ?, modifie = ? WHERE id = ? RETURNING cree",
                             (projet.model_dump_json(), maintenant, identifiant)).fetchone()
    return ({"id": identifiant, "cree": ligne[0], "modifie": maintenant, **projet.model_dump()}
            if ligne else None)


def supprimer(identifiant: str) -> bool:
    """Signaler une absence sans créer ni modifier d'autre projet."""
    with connexion() as base:
        return base.execute("DELETE FROM projets WHERE id = ?", (identifiant,)).rowcount > 0
