"""CLI Underground boards (jefecito project hide/unhide), direct-DB path: python tests/cli_underground.test.py"""
import argparse
import importlib.util
import io
import json
import os
import pathlib
import tempfile
import unittest
from contextlib import redirect_stdout

_spec = importlib.util.spec_from_file_location("jefecito_cli", pathlib.Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")
cli = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cli)


def run(cmd, pid):
    out = io.StringIO()
    with redirect_stdout(out):
        cli.cmd_project(argparse.Namespace(project_cmd=cmd, id=pid))
    return json.loads(out.getvalue())


class Underground(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        self.pid = cli.ensure_default_project(cli.connect())

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def hidden(self):
        return cli.connect().execute("SELECT hidden FROM projects WHERE id=?", (self.pid,)).fetchone()[0]

    def test_hide_and_unhide(self):
        self.assertEqual(run("hide", self.pid), {"ok": True, "project_id": self.pid, "hidden": True})
        self.assertEqual(self.hidden(), 1)
        self.assertFalse(run("unhide", self.pid)["hidden"])
        self.assertEqual(self.hidden(), 0)

    def test_unknown_board(self):
        self.assertEqual(run("hide", "PRJ-NOPE"), {"error": "not_found"})


if __name__ == "__main__":
    unittest.main()
