"""modelpin-relay: sends Modelpin results from CI to Jira and Bitbucket."""

__version__ = "0.2.1"

#: Modelpin versions whose output files the relay is tested against: one fixture set each, under
#: tests/fixtures/modelpin-<version>, captured by scripts/capture_fixtures.sh.
TESTED_MODELPIN_VERSIONS = frozenset({"0.5.3", "0.5.8"})
