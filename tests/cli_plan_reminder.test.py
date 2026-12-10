"""CLI plan reminder on review/done, direct-DB path: python tests/cli_plan_reminder.test.py"""
import importlib.util
import io
import os
import pathlib
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from types import SimpleNamespace

_spec = importlib.util.spec_from_file_location("jefecito_cli", pathlib.Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")
cli = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cli)


def set_status(status):
    args = SimpleNamespace(id="JEF-T1", note=None, actor="tester", harness="cli", session=None)
    err = io.StringIO()
    with redirect_stdout(io.StringIO()), redirect_stderr(err):
        cli.cmd_set_status(args, status)
    return err.getvalue()


class PlanReminder(unittest.TestCase):
    def setUp(self):
        # The CLI leaves its SQLite connections to process exit; Windows keeps the files locked until then.
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        conn = cli.connect()
        pid = cli.ensure_default_project(conn)
        conn.execute("INSERT INTO tasks(id,project_id,title,status,created_at,updated_at) VALUES('JEF-T1',?,'t','ready','x','x')", (pid,))
        conn.commit()

    def tearDown(self):
        for k, v in self.saved.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v
        self.tmp.cleanup()

    def test_done_without_plan_reminds(self):
        self.assertIn("jefecito plan JEF-T1 --file", set_status("done"))

    def test_custom_review_status_reminds(self):
        self.assertIn("jefecito plan JEF-T1 --file", set_status("review_in_branch"))

    def test_start_does_not_remind(self):
        self.assertEqual(set_status("in_progress"), "")

    def test_done_with_plan_is_quiet(self):
        args = SimpleNamespace(id="JEF-T1", set="# Plan", file=None, clear=False, raw=False, actor="tester", harness="cli", session=None)
        with redirect_stdout(io.StringIO()):
            cli.cmd_plan(args)
        self.assertEqual(set_status("review"), "")


if __name__ == "__main__":
    unittest.main()
