"""Makes tests/helpers.py importable as `helpers` from every test module, and gives the `version` fixture."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

from helpers import MODELPIN_VERSIONS


@pytest.fixture(params=MODELPIN_VERSIONS, ids=[f"modelpin-{v}" for v in MODELPIN_VERSIONS])
def version(request: pytest.FixtureRequest) -> str:
    """The Modelpin version whose fixture set the test reads: a test that asks for it runs once per set."""
    value: str = request.param
    return value
