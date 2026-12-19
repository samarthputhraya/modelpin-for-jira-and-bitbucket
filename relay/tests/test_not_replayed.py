"""Why a check compared nothing: Modelpin's "COULD NOT REPLAY" section becomes a coverage note, and the Code
Insights sentence names it (run 6 on 10 Nov 2026 said only "couldn't compare any scenario")."""

from __future__ import annotations

from pathlib import Path

import pytest

from modelpin_relay.insights import details_sentence
from modelpin_relay.modelpin_files import not_replayed_notes_from_report, unescape_md_inline

REPORT = Path(__file__).parent / "fixtures" / "report-provider-refused.md"

#: (what a person wrote, what the relay gives back, Modelpin 0.5.3's `_md_inline` of it, 0.5.8's). Both columns
#: of Modelpin output were written by each version's real `_md_inline` (modelpin/report/__init__.py), run once on
#: 6 Dec 2026 under `python -I` with provider keys unset (0.5.3 in relay/.venv, 0.5.8 in a scratch venv), and
#: pasted here unchanged. 0.5.8 escapes differently (docs/ENGINE_058_TEST.md row 13); the relay must give back the
#: same text from either.
ESCAPED_REASONS = [
    (
        "Anthropic call for model 'x' failed: <html> & $5 @team #1 [link](u) snake_case_id",
        "Anthropic call for model 'x' failed: <html> & $5 @team #1 [link](u) snake_case_id",
        "Anthropic call for model 'x' failed: \\<html\\> \\& $5 \\@team \\#1 \\[link\\](u) snake_case_id",
        "Anthropic call for model 'x' failed: &lt;html&gt; &amp; <span>$</span>5 \\@\u2060team \\#\u20601 \\[link\\](u) snake_case_id",
    ),
    (
        "OpenAI call failed [RateLimitError]: see https://status.example/x or www.example.com | `code` *bold* _em_ ~s~ !b a\\b",
        "OpenAI call failed [RateLimitError]: see https://status.example/x or www.example.com | `code` *bold* _em_ ~s~ !b a\\b",
        "OpenAI call failed \\[RateLimitError\\]: see https\\://status.example/x or www\\.example.com \\| \\`code\\` \\*bold\\* \\_em\\_ \\~s\\~ \\!b a\\\\b",
        "OpenAI call failed \\[RateLimitError\\]: see https\\://status.example/x or www\\.example.com \\| \\`code\\` \\*bold\\* \\_em\\_ \\~s\\~ \\!b a\\\\b",
    ),
    # Text that already looks escaped is given back as written, never unescaped twice.
    (
        "Literal escapes stay: \\[x\\] &lt;b&gt; &amp; <span>$</span> \\@ \\#",
        "Literal escapes stay: \\[x\\] &lt;b&gt; &amp; <span>$</span> \\@ \\#",
        "Literal escapes stay: \\\\\\[x\\\\\\] \\&lt;b\\&gt; \\&amp; \\<span\\>$\\</span\\> \\\\\\@ \\\\\\#",
        "Literal escapes stay: \\\\\\[x\\\\\\] &amp;lt;b&amp;gt; &amp;amp; &lt;span&gt;<span>$</span>&lt;/span&gt; \\\\\\@\u2060 \\\\\\#\u2060",
    ),
    # A right-to-left override or zero-width character stays written out, as 0.5.8 shows it, from either version.
    (
        "Hidden \u202e and \u2060 joiner at @x",
        "Hidden \\u202e and \\u2060 joiner at @x",
        "Hidden \u202e and \u2060 joiner at \\@x",
        "Hidden \\\\u202e and \\\\u2060 joiner at \\@\u2060x",
    ),
]


@pytest.mark.parametrize(("written", "relayed", "md053", "md058"), ESCAPED_REASONS)
def test_the_relay_gives_back_the_reason_from_either_versions_escaping(
    written: str, relayed: str, md053: str, md058: str
) -> None:
    assert unescape_md_inline(md053) == relayed
    assert unescape_md_inline(md058) == relayed


def test_a_058_line_becomes_the_plain_reason_in_the_note() -> None:
    written, _, _, md058 = ESCAPED_REASONS[0]
    text = f"**COULD NOT REPLAY (1)** - excluded from every number below\n❗ `s1` — {md058}\n\n"
    assert not_replayed_notes_from_report(text) == [f"1 scenario couldn't be replayed (s1): {written}"]


def test_a_refused_key_becomes_one_note_naming_the_scenarios_and_the_reason() -> None:
    notes = not_replayed_notes_from_report(REPORT.read_text(encoding="utf-8"))
    assert notes == [
        (
            "8 scenarios couldn't be replayed (address_change, escalate_or_ticket, order_summary_json and 5 more): "
            "OpenAI call for model 'gpt-5.5-2026-04-23' failed: your API key was rejected (invalid or revoked) "
            "[AuthenticationError]. Modelpin read your key from OPENAI_API_KEY — check that variable holds a current "
            "OpenAI key."
        )
    ]


def test_each_reason_gets_its_own_note_and_the_section_ends_at_the_first_other_line() -> None:
    text = (
        "**COULD NOT REPLAY (3)** - excluded from every number below\n"
        "❗ `a` — OpenAI call failed [RateLimitError].\n"
        "❗ `b` — OpenAI call failed \\[PermissionDeniedError\\].\n"
        "❗ `c` — OpenAI call failed [RateLimitError].\n"
        "\n"
        "❗ `d` — not part of the section\n"
    )
    assert not_replayed_notes_from_report(text) == [
        "2 scenarios couldn't be replayed (a, c): OpenAI call failed [RateLimitError].",
        "1 scenario couldn't be replayed (b): OpenAI call failed [PermissionDeniedError].",
    ]


def test_a_report_without_the_section_has_no_note() -> None:
    assert not_replayed_notes_from_report("**REGRESSIONS (1)**\n❗ `a` — changed\n") == []


def test_the_report_sentence_says_why_nothing_was_compared() -> None:
    note = not_replayed_notes_from_report(REPORT.read_text(encoding="utf-8"))[0]
    check = {
        "to_model": "gpt-5.5-2026-04-23",
        "from_model": "gpt-5.1-2025-11-13",
        "outcome": "unmeasurable",
        "counts": {"unchanged": 0, "changed_minor": 0, "regression": 0, "insufficient_evidence": 0},
        "results": [],
        "not_compared": [],
        "coverage_notes": [note],
    }
    assert details_sentence(check, 5) == (
        "Modelpin couldn't compare any scenario moving to gpt-5.5-2026-04-23, so it can't say whether it behaves "
        f"the same. {note}"
    )
    assert details_sentence({**check, "coverage_notes": []}, 5).endswith("whether it behaves the same.")
