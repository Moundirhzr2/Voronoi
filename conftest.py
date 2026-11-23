"""Interdire tout accès réseau réel, même lorsqu'une source manque au cache."""

from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def sans_reseau():
    with patch("requests.get", side_effect=AssertionError("Réseau interdit")), \
            patch("requests.post", side_effect=AssertionError("Réseau interdit")):
        yield
