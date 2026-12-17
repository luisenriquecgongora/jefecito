"""CLI Trash (jefecito trash), direct-DB path: python tests/cli_trash.test.py"""
import importlib.util
import io
import json
import os
import pathlib
import tempfile
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace

_spec = importlib.util.spec_from_file_location("jefecito_cli", pathlib.Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")
cli = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cli)


def run(**kw):
    args = SimpleNamespace(**{"actor": "tester", "harness": "cli", "id": None, "project": None, "format": "json", **kw})
    out = io.StringIO()
    with redirect_stdout(out):
        cli.cmd_trash(args)
    return out.getvalue()


class Trash(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        cli.connect()

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def test_list_works_before_the_app_created_the_table(self):
        self.assertEqual(json.loads(run(action="list")), [])
        self.assertEqual(run(action="list", format="text").strip(), "The Trash is empty.")

    def test_list_reads_the_app_table_and_filters_by_board(self):
        conn = cli.connect()
        conn.execute("CREATE TABLE task_trash (task_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, status TEXT, deleted_at TEXT, deleted_by TEXT, snapshot TEXT)")
        conn.execute("INSERT INTO task_trash VALUES('JEF-A','P1','Old','ready','2026-12-16T10:00:00Z','user','{}')")
        conn.execute("INSERT INTO task_trash VALUES('JEF-B','P2','Newer','done','2026-12-17T10:00:00Z','user','{}')")
        conn.commit()
        self.assertEqual([t["taskId"] for t in json.loads(run(action="list"))], ["JEF-B", "JEF-A"], "newest first")
        self.assertEqual([t["taskId"] for t in json.loads(run(action="list", project="P1"))], ["JEF-A"])

    def test_restore_needs_the_app(self):
        self.assertEqual(json.loads(run(action="restore", id="JEF-A"))["error"], "needs_running_app")
        self.assertIn("required", json.loads(run(action="restore"))["error"])


if __name__ == "__main__":
    unittest.main()
