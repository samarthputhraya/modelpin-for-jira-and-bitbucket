"""modelpin-relay: sends Modelpin results from CI to Jira and Bitbucket (BUILD_BRIEF section 8)."""

__version__ = "0.2.1"

#: Modelpin versions whose output files the relay is tested against (BUILD_BRIEF 8): one fixture set each, under
#: tests/fixtures/modelpin-<version>, captured by scripts/capture_fixtures.sh.
TESTED_MODELPIN_VERSIONS = frozenset({"0.5.3", "0.5.8"})
