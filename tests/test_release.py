"""Exercise the harness release lifecycle with a bare Git remote and a fixture Mac ZIP."""
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import release


class ReleaseTests(unittest.TestCase):
    def test_tag_selection_and_recovery(self):
        old, new = "v2026.12.9", "v2026.12.10"
        tags = {old: "a", new: "b"}
        published = {old: True, new: True}
        choose = release.choose_tag
        self.assertEqual(choose("b", tags, published, (2027, 1), None), new)
        self.assertEqual(choose("c", tags, {old: True}, (2027, 1), None), new)
        self.assertEqual(choose("c", tags, published, (2027, 1), None), "v2027.1.1")
        self.assertEqual(choose("c", tags, {**published, "v2026.12.11": False}, (2026, 12), None), "v2026.12.12")
        self.assertEqual(choose("c", tags, published, (2026, 12), old), old)
        with self.assertRaises(ValueError):
            choose("c", tags, published, (2026, 12), "v2026.12.99")

    def test_concurrent_tag_on_a_different_commit_is_preserved(self):
        tag = "v2026.12.3"
        with patch.object(release, "command", side_effect=["", subprocess.CalledProcessError(1, "push")]) as run:
            with patch.object(release, "remote_refs", return_value=("main", {tag: "other"})):
                with self.assertRaisesRegex(RuntimeError, "was taken by other"):
                    release.push_tag(tag, "main")
        self.assertEqual(run.call_count, 2)

    def test_workflow_retry_waits_for_next_attempt(self):
        tag, sha = "v2026.12.3", "abcd"
        base = dict(id=7, head_branch=tag, head_sha=sha, event="push", html_url="run-url")
        for conclusion in ("success", "failure"):
            states = iter([(1, "failure"), (1, "failure"), (2, conclusion)])
            reruns = []

            def command(*args):
                if args[1] == "run":
                    reruns.append(args)
                    return ""
                attempt, result = next(states)
                return json.dumps({"workflow_runs": [
                    dict(base, status="completed", conclusion=result, run_attempt=attempt)
                ]})

            with patch.object(release, "command", command), patch.object(release.time, "sleep"):
                if conclusion == "success":
                    self.assertEqual(release.follow_run("owner/repo", tag, sha), "run-url")
                else:
                    with self.assertRaisesRegex(RuntimeError, "run ended with failure"):
                        release.follow_run("owner/repo", tag, sha)
            self.assertEqual(len(reruns), 1)

    def test_publish_remote_main_and_verify_actual_zip(self):
        repo = "test/project"
        real_command = release.command
        public = {}
        inventory = []
        pushed = []
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            work = root / "work"
            remote = root / "remote.git"
            work.mkdir()

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=work, text=True).strip()

            git("init", "-q", "--bare", str(remote))
            git("init", "-qb", "main")
            git("remote", "add", "origin", str(remote))
            git("-c", "user.name=Fixture", "-c", "user.email=a@example.invalid",
                "commit", "-qm", "release", "--allow-empty")
            sha = git("rev-parse", "HEAD")
            git("push", "-q", "origin", "main")
            git("switch", "-qc", "feature")
            git("-c", "user.name=Fixture", "-c", "user.email=a@example.invalid",
                "commit", "-qm", "unreleased", "--allow-empty")
            archive = root / "fixture.zip"

            def prepare_zip(tag, version):
                with zipfile.ZipFile(archive, "w") as z:
                    z.writestr("Continuum.app/Contents/Info.plist", plistlib.dumps(
                        {"CFBundleShortVersionString": version}, fmt=plistlib.FMT_BINARY))
                name = release.asset_name(tag)
                url = f"https://github.com/{repo}/releases/download/{tag}/{name}"
                return dict(name=name, state="uploaded", browser_download_url=url,
                            size=archive.stat().st_size, digest="sha256:" + hashlib.sha256(archive.read_bytes()).hexdigest())

            def command(*args, **kwargs):
                if args[0] == "git":
                    result = real_command(*args, **kwargs)
                    if args[1] == "push":
                        pushed.append(args[-1].split("/")[-1])
                        # The write reached Git, but the client lost its acknowledgement.
                        raise subprocess.CalledProcessError(1, args)
                    return result
                if args[0] == "curl":
                    self.assertEqual(args[-1], public["assets"][0]["browser_download_url"])
                    shutil.copyfile(archive, args[args.index("--output") + 1])
                    return ""
                self.assertEqual(args[:2], ("gh", "api"))
                if "--paginate" in args:
                    return "\n".join(map(json.dumps, inventory))
                if "/actions/workflows/" in args[-1]:
                    tag = pushed[-1]
                    self.assertIn("branch=" + tag + "&head_sha=" + sha, args[-1])
                    asset = prepare_zip(tag, tag[1:])
                    public.update(tag_name=tag, html_url="release-url", draft=False, assets=[asset])
                    inventory.append(public)
                    return json.dumps({"workflow_runs": [dict(head_branch=tag, head_sha=sha, event="push",
                        run_attempt=1, status="completed", conclusion="success", html_url="run-url")]})
                return json.dumps(public)

            cwd = os.getcwd()
            os.chdir(work)
            try:
                with patch.object(release, "command", command):
                    result = release.publish(repo)
                    tag = result["tag"]
                    self.assertEqual(pushed, [tag])
                    self.assertEqual(git("ls-remote", "origin", "refs/tags/" + tag).split()[0], sha)
                    self.assertEqual((result["outcome"], result["sha"], result["version"]), ("verified", sha, tag[1:]))
                    self.assertFalse(result["alreadyPublished"])
                    repeated = release.publish(repo)
                    self.assertTrue(repeated["alreadyPublished"])
                    self.assertEqual(repeated["download"], result["download"])
                    self.assertEqual(pushed, [tag])
                    public["assets"][0] = prepare_zip(tag, "0.1.0")
                    with self.assertRaisesRegex(RuntimeError, "reports 0.1.0"):
                        release.publish(repo, tag)
                    public["assets"][0]["digest"] = "sha256:" + "0" * 64
                    with self.assertRaisesRegex(RuntimeError, "SHA-256 differs"):
                        release.publish(repo, tag)
                    self.assertEqual(pushed, [tag])
            finally:
                os.chdir(cwd)


if __name__ == "__main__":
    unittest.main()
