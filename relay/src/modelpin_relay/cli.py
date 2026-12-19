"""The `modelpin-relay` command (BUILD_BRIEF 8.1).

Exit codes: 0 done (or nothing to send), 2 usage error, 5 a send failed. The relay never changes the check's
own exit code; the pipeline exits with that (8.3). Notes go to stderr; stdout carries only `--dry-run` output.
The webhook URL and secret are read from the environment and never printed, logged or written to `--out`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, TextIO

from modelpin_relay import TESTED_MODELPIN_VERSIONS, __version__, insights
from modelpin_relay import decision as gate
from modelpin_relay import git_context as git
from modelpin_relay.ci_env import CI_CHOICES, UnsupportedCI, build_source, resolve_ci
from modelpin_relay.modelpin_files import ModelpinFileError, read_config, read_watch_output
from modelpin_relay.payload import CheckInputs, PayloadError, Source, build_check, build_watch, make_event
from modelpin_relay.transport import send_event
from modelpin_relay.truncate import EventTooLarge, fit

EXIT_OK = 0
EXIT_USAGE = 2
EXIT_SEND_FAILED = 5


def _common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--ci", choices=CI_CHOICES, default="auto", help="which CI to describe (default: detect)")
    parser.add_argument("--url-env", default="MODELPIN_WEBHOOK_URL", help="variable holding the web trigger URL")
    parser.add_argument("--secret-env", default="MODELPIN_WEBHOOK_SECRET", help="variable holding the signing secret")


def _event_flags(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--no-event", action="store_true", help="build the event but do not send it")
    parser.add_argument("--dry-run", action="store_true", help="print the event to stdout and send nothing")
    parser.add_argument("--out", type=Path, help="write event.json into this folder (one folder per event)")
    parser.add_argument("--sample", action="store_true", help='mark the event "sample": true (in-app sample data only)')


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="modelpin-relay", description="Send Modelpin check and watch results from CI to Jira and Bitbucket."
    )
    commands = parser.add_subparsers(dest="command", required=True)

    pending = commands.add_parser("pending", help="post the PENDING Code Insights report (Bitbucket only)")
    pending.add_argument("--config", type=Path, default=Path("modelpin.yaml"))
    _common(pending)

    skip = commands.add_parser("skip", help="post a PASSED report: nothing Modelpin checks changed (Bitbucket only)")
    skip.add_argument("--reason", required=True, help="the sentence the report shows")
    skip.add_argument("--config", type=Path, default=Path("modelpin.yaml"))
    _common(skip)

    publish = commands.add_parser("publish", help="send the check event for this step's modelpin check")
    publish.add_argument("--exit-code", required=True, help="the exit code of modelpin check in this step")
    publish.add_argument("--since", required=True, type=float, help="step start, in Unix seconds (date +%%s)")
    publish.add_argument("--to", required=True, dest="to_model", help="the candidate model passed to --to")
    publish.add_argument("--from", dest="from_model", help="the current model, if --from was passed to modelpin")
    publish.add_argument("--provider", help="the --provider passed to modelpin, if any")
    publish.add_argument("--config", type=Path, default=Path("modelpin.yaml"))
    publish.add_argument("--store-dir", type=Path, default=Path(".modelpin"))
    publish.add_argument("--scenarios-dir", type=Path)
    publish.add_argument("--no-insights", action="store_true", help="do not post a Code Insights report")
    publish.add_argument("--outcome-file", type=Path, help="write the outcome (clean, regression, ...) here")
    _event_flags(publish)
    _common(publish)

    watch = commands.add_parser("publish-watch", help="send the watch event from modelpin watch --json output")
    watch.add_argument("--input", required=True, type=Path, help="file holding modelpin watch --json output")
    _event_flags(watch)
    _common(watch)

    decision = commands.add_parser(
        "decision",
        help="put the decision recorded in Jira on this commit's failed check onto its report (Bitbucket only)",
    )
    _common(decision)

    commands.add_parser("version", help="print the relay version")
    return parser


def _note(err: TextIO, text: str) -> None:
    print(f"modelpin-relay: {text}", file=err)


def _print_utf8(out: TextIO, text: str) -> None:
    """Writes UTF-8 whatever the console code page is (Windows defaults to cp1252, which garbles `’` and
    emoji in model output); falls back to text writes for streams without a byte buffer (tests)."""
    buffer = getattr(out, "buffer", None)
    if buffer is None:
        print(text, file=out)
        return
    out.flush()
    buffer.write((text + "\n").encode("utf-8"))
    buffer.flush()


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2)


def _write(folder: Path, name: str, value: Any) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(_json(value) + "\n", encoding="utf-8", newline="\n")


def _warn_version(version: str | None, err: TextIO) -> None:
    if version is not None and version not in TESTED_MODELPIN_VERSIONS:
        tested = ", ".join(sorted(TESTED_MODELPIN_VERSIONS))
        _note(err, f"warning: Modelpin {version} wrote these files; this relay is tested with {tested}")


def _installed_modelpin_version() -> str | None:
    """5.2: when the files don't say, the installed Modelpin's version, read from package metadata only."""
    from importlib.metadata import PackageNotFoundError, version

    try:
        return version("modelpin")
    except PackageNotFoundError:
        return None


def _relative(path: Path, root: Path) -> str | None:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return None


def _insights_target(source: Source) -> insights.Target | None:
    """Only a Bitbucket Pipelines build with a full commit hash can post a report."""
    if source.ci != "bitbucket" or not source.commit:
        return None
    workspace, _, slug = source.repo_key.removeprefix("bitbucket:").partition("/")
    return insights.Target(workspace, slug, source.commit)


def _deliver(
    event: dict[str, Any], args: argparse.Namespace, env: Mapping[str, str], out: TextIO, err: TextIO
) -> int:
    try:
        body = fit(event)
    except EventTooLarge as exc:
        _note(err, f"event not sent: {exc}")
        return EXIT_SEND_FAILED
    if args.out is not None:
        _write(args.out, "event.json", event)
    if args.dry_run:
        _print_utf8(out, _json(event))
        return EXIT_OK
    if args.no_event:
        return EXIT_OK
    url = env.get(args.url_env, "").strip()
    secret = env.get(args.secret_env, "").strip()
    if not url or not secret:
        missing = args.url_env if not url else args.secret_env
        _note(err, f"{missing} is not set, so the event was not sent")
        return EXIT_OK
    if not url.startswith("https://") or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in url):
        # Only the variable's name is printed: the URL itself is a secret.
        _note(err, f"{args.url_env} must be one https:// URL with no spaces or line breaks; the event was not sent")
        return EXIT_USAGE
    result = send_event(url, secret, body)
    answer = f"HTTP {result.status}" if result.status is not None else (result.error or "no response")
    if result.app_status:
        answer += f" {result.app_status}"
    tries = "" if result.attempts == 1 else f" after {result.attempts} attempts"
    if result.ok:
        _note(err, f"event {event['event_id']} sent: {answer}{tries}")
        return EXIT_OK
    _note(err, f"event {event['event_id']} was not accepted: {answer}{tries}")
    return EXIT_SEND_FAILED


def _post_report(
    target: insights.Target,
    report: dict[str, Any],
    notes: list[dict[str, Any]],
    *,
    replace: bool,
    err: TextIO,
) -> int:
    posted = insights.post(target, report, notes, replace=replace)
    _note(err, "Code Insights: " + "; ".join(posted.steps))
    return EXIT_OK if posted.ok else EXIT_SEND_FAILED


def _pending_or_skip(args: argparse.Namespace, env: Mapping[str, str], cwd: Path, err: TextIO) -> int:
    ci = resolve_ci(args.ci, env)
    if ci != "bitbucket":
        _note(err, "not running in Bitbucket Pipelines, so no Code Insights report was posted")
        return EXIT_OK
    source = build_source(ci, env, cwd)
    target = _insights_target(source)
    if target is None:
        _note(err, "BITBUCKET_COMMIT is not a full commit hash, so no Code Insights report was posted")
        return EXIT_USAGE
    config = read_config(args.config)
    from_model = config.models[0] if config.models else None
    version = _installed_modelpin_version()
    if args.command == "pending":
        report = insights.pending_report(from_model, version, source.build_url)
    else:
        report = insights.skip_report(args.reason, from_model, version, source.build_url)
    return _post_report(target, report, [], replace=True, err=err)


def _webhook(args: argparse.Namespace, env: Mapping[str, str], err: TextIO) -> tuple[str, str] | None:
    """The web trigger URL and secret from the environment, or None after saying which is missing or malformed."""
    url = env.get(args.url_env, "").strip()
    secret = env.get(args.secret_env, "").strip()
    if not url or not secret:
        _note(err, f"{args.url_env if not url else args.secret_env} is not set")
        return None
    if not url.startswith("https://") or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in url):
        # Only the variable's name is printed: the URL itself is a secret.
        _note(err, f"{args.url_env} must be one https:// URL with no spaces or line breaks")
        return None
    return url, secret


def _decision(args: argparse.Namespace, env: Mapping[str, str], cwd: Path, err: TextIO) -> int:
    ci = resolve_ci(args.ci, env)
    if ci != "bitbucket":
        _note(err, "decision runs in Bitbucket Pipelines only: it writes onto the commit's Code Insights report")
        return EXIT_USAGE
    source = build_source(ci, env, cwd)
    target = _insights_target(source)
    if target is None or source.commit is None:
        _note(err, "BITBUCKET_COMMIT is not a full commit hash, so there is no report to read")
        return EXIT_USAGE
    webhook = _webhook(args, env, err)
    if webhook is None:
        return EXIT_USAGE
    status, report = insights.read(target)
    if status == 404:
        _note(err, "no Modelpin report on this commit: run the pipeline's Modelpin check first")
        return EXIT_USAGE
    if status != 200 or report is None:
        _note(err, f"couldn't read this commit's Modelpin report (HTTP {status}); nothing was changed")
        return EXIT_SEND_FAILED
    outcome = gate.data_value(report, "Outcome")
    from_model = gate.data_value(report, "From model")
    to_model = gate.data_value(report, "To model")
    if report.get("result") != "FAILED" or outcome not in gate.DECIDABLE:
        _note(err, f"this commit's check is {outcome or 'unknown'}, so there is no decision to read; nothing was changed")
        return EXIT_OK
    run_key = gate.run_key_of(report)
    if not isinstance(from_model, str) or not isinstance(to_model, str) or not from_model or not to_model or not run_key:
        _note(err, "this commit's report doesn't name its run or both models (relay 0.2.1 writes them); run the check again")
        return EXIT_USAGE
    query = gate.query(source.repo_key, source.commit, run_key, from_model, to_model)
    result = send_event(webhook[0], webhook[1], gate.encode(query))
    answer = gate.ANSWERS.get(result.app_status or "")
    if not result.ok or answer is None:
        said = f"HTTP {result.status}" if result.status is not None else (result.error or "no response")
        if result.app_status:
            said += f" {result.app_status}"
        _note(err, f"Jira didn't answer the decision query ({said}); the report is unchanged")
        return EXIT_SEND_FAILED
    had = gate.data_value(report, gate.DECISION_TITLE)
    if answer == "none" and had is None:
        _note(err, "Jira: no decision recorded on this check yet. Record one on its work item, then run this again.")
        return EXIT_OK
    # The PUT replaces the whole report: if a newer check's report landed while Jira answered, leave it alone.
    status, current = insights.read(target)
    if status != 200 or current is None or gate.run_key_of(current) != run_key:
        _note(err, "a newer check's report arrived on this commit meanwhile, so it was left as it is; run this again")
        return EXIT_SEND_FAILED
    code = insights.put(target, gate.with_decision(current, answer))
    _note(err, f"Code Insights: report PUT {report.get('result')} {code}")
    if code != 200:
        return EXIT_SEND_FAILED
    if answer == "go":
        _note(err, "Jira: a go is recorded on this check, so the report now allows the merge.")
    elif answer == "no-go":
        _note(err, "Jira: a no-go is recorded on this check; the merge stays blocked.")
    else:
        _note(err, "Jira: no decision is recorded on this check's latest run now, so the report's old one was removed.")
    return EXIT_OK


def _publish(args: argparse.Namespace, env: Mapping[str, str], cwd: Path, out: TextIO, err: TextIO) -> int:
    source = build_source(resolve_ci(args.ci, env), env, cwd)
    inputs = CheckInputs(
        exit_code_raw=args.exit_code,
        since=args.since,
        to_model=args.to_model,
        from_model=args.from_model,
        provider=args.provider,
        config_path=args.config,
        store_dir=args.store_dir,
        scenarios_dir=args.scenarios_dir,
        repo_root=cwd,
    )
    built = build_check(inputs, source)
    _warn_version(built.modelpin_version, err)
    for warning in built.warnings:
        _note(err, f"warning: {warning}")
    check = built.payload

    # Git context (8.2): keys in the branch and commit, the files that name either model, their recent history.
    scenarios_dir = args.scenarios_dir or args.config.parent / built.config.scenarios_dir
    excluded = [p for p in (_relative(args.store_dir, cwd), _relative(scenarios_dir, cwd), _relative(args.config, cwd)) if p]
    truncated = list(built.truncated)
    source.jira_keys = git.jira_keys(source.branch, source.commit, cwd)
    source.code_refs = git.code_refs([check["from_model"], check["to_model"]], cwd, excluded=excluded)
    source.history_keys = git.history_keys(source.code_refs, source.jira_keys, cwd)
    if source.code_refs and git.is_shallow(cwd):
        truncated.append("history_keys")

    if args.outcome_file is not None:
        args.outcome_file.write_text(check["outcome"] + "\n", encoding="utf-8")
    version = built.modelpin_version or _installed_modelpin_version()
    event = make_event(
        "check", source, check=check, watch=None, sample=args.sample, modelpin_version=version, truncated=truncated
    )

    insights_code = EXIT_OK
    target = _insights_target(source)
    if target is not None and not args.no_insights:
        runs = insights.runs_per_scenario(check, built.config.runs)
        report = insights.check_report(check, version, runs, source.build_url)
        notes = insights.annotations_for(check)
        if args.out is not None:
            _write(args.out, "insights-report.json", report)
            _write(args.out, "insights-annotations.json", notes)
        if args.dry_run:
            _print_utf8(err, "Code Insights report (not posted):\n" + _json({"report": report, "annotations": notes}))
        else:
            insights_code = _post_report(target, report, notes, replace=False, err=err)
    event_code = _deliver(event, args, env, out, err)
    return event_code if event_code != EXIT_OK else insights_code


def _publish_watch(args: argparse.Namespace, env: Mapping[str, str], cwd: Path, out: TextIO, err: TextIO) -> int:
    source = build_source(resolve_ci(args.ci, env), env, cwd)
    built = build_watch(read_watch_output(args.input))
    _warn_version(built.modelpin_version, err)
    source.jira_keys = git.jira_keys(source.branch, source.commit, cwd)
    excluded = [p for p in (".modelpin", "scenarios", "modelpin.yaml") if p]
    input_rel = _relative(args.input, cwd)
    if input_rel:
        excluded.append(input_rel)
    shallow = git.is_shallow(cwd)
    any_refs = False
    for model in built.payload["models"]:
        model["code_refs"] = git.code_refs([model["id"]], cwd, excluded=excluded)
        model["history_keys"] = git.history_keys(model["code_refs"], source.jira_keys, cwd)
        any_refs = any_refs or bool(model["code_refs"])
    event = make_event(
        "watch",
        source,
        check=None,
        watch=built.payload,
        sample=args.sample,
        modelpin_version=built.modelpin_version or _installed_modelpin_version(),
        truncated=["history_keys"] if shallow and any_refs else [],
    )
    return _deliver(event, args, env, out, err)


def main(
    argv: Sequence[str] | None = None,
    *,
    env: Mapping[str, str] | None = None,
    cwd: Path | None = None,
    out: TextIO | None = None,
    err: TextIO | None = None,
) -> int:
    stdout = out or sys.stdout
    stderr = err or sys.stderr
    try:
        args = build_parser().parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else EXIT_USAGE
    environment = os.environ if env is None else env
    folder = cwd or Path.cwd()
    # Relative paths are taken from the working folder, so `main(cwd=...)` behaves like running there.
    for name in ("config", "store_dir", "scenarios_dir", "out", "outcome_file", "input"):
        value = getattr(args, name, None)
        if isinstance(value, Path) and not value.is_absolute():
            setattr(args, name, folder / value)
    try:
        if args.command == "version":
            print(f"modelpin-relay {__version__}", file=stdout)
            return EXIT_OK
        if args.command in ("pending", "skip"):
            return _pending_or_skip(args, environment, folder, stderr)
        if args.command == "publish":
            return _publish(args, environment, folder, stdout, stderr)
        if args.command == "decision":
            return _decision(args, environment, folder, stderr)
        return _publish_watch(args, environment, folder, stdout, stderr)
    except (PayloadError, ModelpinFileError, UnsupportedCI, OSError) as exc:
        _note(stderr, f"error: {exc}")
        return EXIT_USAGE
