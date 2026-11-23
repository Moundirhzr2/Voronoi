"""Interdire tout accès réseau réel, même lorsqu'une source manque au cache."""

from unittest.mock import patch

import pytest

from donnees import ErreurDonnees


@pytest.fixture(autouse=True)
def sans_reseau():
    with patch("requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("requests.post", side_effect=AssertionError("Réseau interdit")), \
            patch("donnees.telecharger_lieux", side_effect=ErreurDonnees("Source facultative non téléchargée en test")):
        yield
