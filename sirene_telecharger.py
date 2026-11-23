"""Télécharge les établissements de restauration (56.10A/C) d'une commune via recherche-entreprises.api.gouv.fr.

Usage : python sirene_telecharger.py 68224 data/brut/sirene/sirene_68224.json
"""
from pathlib import Path
import sys

from donnees import ErreurDonnees, telecharger_sirene


if __name__ == "__main__":
    try:
        telecharger_sirene(sys.argv[1], Path(sys.argv[2]))
    except ErreurDonnees as erreur:
        raise SystemExit(str(erreur)) from erreur
