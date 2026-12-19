"""The relay copies a few Modelpin facts instead of importing Modelpin (D3). These tests, run with the dev extra's
pinned modelpin==0.5.3, fail if the installed Modelpin disagrees."""

from __future__ import annotations

from modelpin_relay import TESTED_MODELPIN_VERSIONS
from modelpin_relay.modelpin_files import CONFIRMED_NOTE, MAX_CONFIG_BYTES, safe_model_id


def test_confirmed_note_matches_modelpin() -> None:
    from modelpin.diff.confirm import CONFIRMED_NOTE as modelpin_note

    assert CONFIRMED_NOTE == modelpin_note


def test_config_cap_matches_modelpin() -> None:
    from modelpin.config import MAX_CONFIG_BYTES as modelpin_cap

    assert MAX_CONFIG_BYTES == modelpin_cap


def test_the_installed_modelpin_is_a_tested_version() -> None:
    from importlib.metadata import version

    assert version("modelpin") in TESTED_MODELPIN_VERSIONS


def test_safe_model_id() -> None:
    assert safe_model_id("gpt-5.4-nano-2026-03-17") == "gpt-5.4-nano-2026-03-17"
    assert safe_model_id("models/gemini:pro latest") == "models_gemini_pro_latest"
