"""Publish a tagged Mac build for the repository harness."""

import hashlib
import json
import plistlib
import re
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


TAG = re.compile(r"v([1-9][0-9]{3})\.([1-9]|1[0-2])\.([1-9][0-9]*)")
WORKFLOW = "release-macos.yml"


def command(*args, timeout=120):
    result = subprocess.run(args, stdout=subprocess.PIPE, text=True, check=True, timeout=timeout)
    return result.stdout.strip()


def remote_refs():
    refs = {}
    for line in command("git", "ls-remote", "origin", "refs/heads/main", "refs/tags/v*").splitlines():
        sha, ref = line.split("\t")
        refs[ref] = sha
    tags = {}
    for ref, sha in refs.items():
        name = ref.removeprefix("refs/tags/")
        if TAG.fullmatch(name):
            tags[name] = refs.get(ref + "^{}", sha)
    return refs["refs/heads/main"], tags


def asset_name(tag):
    return f"Continuum-{tag[1:]}-macOS-arm64.zip"


def release_inventory(repo):
    rows = command("gh", "api", "--paginate", f"repos/{repo}/releases?per_page=100",
                   "--jq", ".[] | {tag_name, draft, assets: [.assets[] | {name, state}]} | @json")
    releases = {}
    for line in rows.splitlines():
        row = json.loads(line)
        tag = row["tag_name"]
        releases[tag] = not row["draft"] and any(
            a["name"] == asset_name(tag) and a["state"] == "uploaded" for a in row["assets"]
        )
    return releases


def version_key(tag):
    return tuple(map(int, TAG.fullmatch(tag).groups()))


def choose_tag(main, tags, releases, month, resume):
    if resume is not None:
        if resume not in tags:
            raise ValueError(f"No existing remote release tag {resume!r}.")
        return resume
    ordered = sorted(tags, key=version_key, reverse=True)
    if ordered and not releases.get(ordered[0]):
        return ordered[0]
    for tag in ordered:
        if tags[tag] == main:
            return tag
    reserved = (version_key(tag) for tag in tags.keys() | releases.keys() if TAG.fullmatch(tag))
    sequence = max((n for year, m, n in reserved if (year, m) == month), default=0) + 1
    return f"v{month[0]}.{month[1]}.{sequence}"


def push_tag(tag, sha):
    command("git", "fetch", "--no-tags", "origin", "refs/heads/main")
    try:
        command("git", "push", "--no-follow-tags", "--recurse-submodules=no", "origin", f"{sha}:refs/tags/{tag}")
    except (subprocess.SubprocessError, OSError):
        # Git can lose the acknowledgement after a successful push, or another caller can win.
        actual = remote_refs()[1].get(tag)
        if actual and actual != sha:
            raise RuntimeError(f"{tag} was taken by {actual}. Run pnpm harness release to reassess main.")
        if not actual:
            raise
        print(f"Confirmed {tag} already points to {sha}.", file=sys.stderr)


def follow_run(repo, tag, sha):
    path = (f"repos/{repo}/actions/workflows/{WORKFLOW}/runs"
            f"?event=push&branch={tag}&head_sha={sha}&per_page=1")
    started = time.monotonic()
    previous = None
    retried_attempt = None
    while time.monotonic() - started < 3600:
        runs = json.loads(command("gh", "api", path))["workflow_runs"]
        if not runs and time.monotonic() - started > 180:
            raise RuntimeError(f"GitHub has not registered a tag-push run for {tag} at {sha}.")
        if runs:
            run = runs[0]
            if (run["head_branch"], run["head_sha"], run["event"]) != (tag, sha, "push"):
                raise RuntimeError("The workflow run does not match the requested tag and commit.")
            status = (run["run_attempt"], run["status"], run["conclusion"])
            if status != previous:
                print(f"{tag}: {status[2] or status[1]} — {run['html_url']}", file=sys.stderr)
                previous = status
            if run["status"] == "completed":
                if run["conclusion"] == "success":
                    return run["html_url"]
                if retried_attempt is None and run["conclusion"] in ("failure", "cancelled", "timed_out"):
                    retried_attempt = run["run_attempt"]
                    command("gh", "run", "rerun", str(run["id"]), "--repo", repo)
                elif retried_attempt != run["run_attempt"]:
                    raise RuntimeError(f"Release run ended with {run['conclusion']}: {run['html_url']}")
        time.sleep(15)
    raise RuntimeError(f"Timed out waiting for {tag}. Check its GitHub Actions run.")


def verify_download(repo, tag):
    release = json.loads(command("gh", "api", f"repos/{repo}/releases/tags/{tag}"))
    name = asset_name(tag)
    url = f"https://github.com/{repo}/releases/download/{tag}/{name}"
    asset = next((a for a in release["assets"] if a["name"] == name), None)
    if release["draft"] or release["tag_name"] != tag or not asset or asset["state"] != "uploaded":
        raise RuntimeError(f"The public release does not contain a completed {name}.")
    if asset["browser_download_url"] != url or not re.fullmatch(r"sha256:[0-9a-f]{64}", asset["digest"] or ""):
        raise RuntimeError(f"Invalid public URL or missing SHA-256 for {name}.")
    print(f"Verifying public download {url}", file=sys.stderr)
    with tempfile.TemporaryDirectory(prefix="continuum-release-") as directory:
        archive = Path(directory) / name
        command("curl", "--disable", "--fail", "--silent", "--show-error", "--location",
                "--proto", "=https", "--proto-redir", "=https", "--retry", "2",
                "--max-time", "300", "--output", str(archive), url, timeout=950)
        digest = hashlib.sha256()
        with archive.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        if archive.stat().st_size != asset["size"] or "sha256:" + digest.hexdigest() != asset["digest"]:
            raise RuntimeError(f"Downloaded size or SHA-256 differs from GitHub for {name}.")
        with zipfile.ZipFile(archive) as zipped:
            info = plistlib.loads(zipped.read("Continuum.app/Contents/Info.plist"))
        version = info["CFBundleShortVersionString"]
        if version != tag[1:]:
            raise RuntimeError(f"The downloaded app reports {version}, expected {tag[1:]}.")
    return {"url": release["html_url"], "download": url, "version": version,
            "bytes": asset["size"], "sha256": digest.hexdigest()}


def publish(repo, resume=None):
    releases = release_inventory(repo)
    # Read refs last so a concurrent release already seen in the inventory has its tag here.
    main, tags = remote_refs()
    today = datetime.now(ZoneInfo("Asia/Shanghai"))
    tag = choose_tag(main, tags, releases, (today.year, today.month), resume)
    sha = tags.get(tag, main)
    print(f"Release {tag} at {sha}. Resume with pnpm harness release --resume {tag}", file=sys.stderr)
    if tag not in tags:
        push_tag(tag, sha)
    workflow = None
    if not releases.get(tag):
        workflow = follow_run(repo, tag, sha)
    receipt = verify_download(repo, tag)
    if remote_refs()[1].get(tag) != sha:
        raise RuntimeError(f"The remote tag {tag} changed during verification.")
    return {"outcome": "verified", "tag": tag, "sha": sha, "main": main,
            "alreadyPublished": bool(releases.get(tag)), "workflow": workflow, **receipt}


if __name__ == "__main__":
    try:
        print(json.dumps(publish(*sys.argv[1:]), indent=2))
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError, zipfile.BadZipFile) as err:
        sys.exit(str(err))
