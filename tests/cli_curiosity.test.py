"""CLI tickets that are not work (proposals, column tickets) and jefecito propose, direct-DB path: python tests/cli_curiosity.test.py"""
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


def capture(fn, **kw):
    out = io.StringIO()
    code = 0
    with redirect_stdout(out):
        try:
            fn(argparse.Namespace(**kw))
        except SystemExit as e:
            code = e.code
    return out.getvalue().strip(), code


class Curiosity(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        self.conn = cli.connect()
        self.pid = cli.ensure_default_project(self.conn)

    def tearDown(self):
        self.conn.close()
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def add(self, tid, kind):
        ts = cli.now()
        self.conn.execute("INSERT INTO tasks(id, project_id, title, status, kind, created_at, updated_at) VALUES(?,?,?,?,?,?,?)", (tid, self.pid, tid, "ready", kind, ts, ts))
        self.conn.commit()

    def test_next_skips_proposals_until_accepted(self):
        self.add("TSK-PROPOSAL1", "proposal")
        out, _ = capture(cli.cmd_next, project=self.pid, repo=None, epic=None, format="text")
        self.assertEqual(out, "NO_TASK")
        self.conn.execute("UPDATE tasks SET kind='task' WHERE id='TSK-PROPOSAL1'"); self.conn.commit()
        out, _ = capture(cli.cmd_next, project=self.pid, repo=None, epic=None, format="text")
        self.assertTrue(out.startswith("TSK-PROPOSAL1"), out)

    def test_next_and_list_skip_column_tickets(self):
        self.add("TSK-COLUMN01", "column")
        out, _ = capture(cli.cmd_next, project=self.pid, repo=None, epic=None, format="text")
        self.assertEqual(out, "NO_TASK")
        out, _ = capture(cli.cmd_list, parent=None, status=None, repo=None, q=None, project=self.pid, format="json")
        self.assertEqual(json.loads(out), [])

    def test_propose_needs_the_app_and_status_reads_off(self):
        out, code = capture(cli.cmd_propose, title="Try a faster index", description=None, project=self.pid, actor="agent", harness="cli")
        self.assertEqual((json.loads(out)["error"], code), ("needs_running_app", 2))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0], 0, "nothing is filed without the app")
        out, _ = capture(cli.cmd_propose, title=None, description=None, project=self.pid, actor="agent", harness="cli")
        self.assertFalse(json.loads(out)["enabled"], "the switch reads off before the app added its columns")


if __name__ == "__main__":
    unittest.main()
