"""CLI plan versions (jefecito plan --amend/--new-version/--reason/--versions), direct-DB path:
python tests/cli_plan_versions.test.py"""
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


def plan(text=None, versions=False, fmt="json", **kw):
    base = {"id": "JEF-T1", "actor": "tester", "harness": "cli", "file": None, "set": text, "clear": False, "raw": False,
            "reason": None, "mode": None, "versions": versions, "format": fmt}
    base.update(kw)
    out = io.StringIO()
    with redirect_stdout(out):
        cli.cmd_plan(SimpleNamespace(**base))
    return out.getvalue()


class PlanVersions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        conn = cli.connect()
        pid = cli.ensure_default_project(conn)
        conn.execute("INSERT INTO tasks(id,project_id,title,status,created_at,updated_at) VALUES('JEF-T1',?,'t','ready','x','x')", (pid,))
        conn.commit()

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def labels(self):
        return [cli.plan_version_label(v["major"], v["minor"]) for v in json.loads(plan(versions=True))]

    def test_versions_amendments_and_reasons(self):
        plan("# Plan\n- a\n- b\n- c\n- d", reason="first draft")
        plan("# Plan\n- a\n- b\n- c\n- d2", reason="fix d")          # small change: amendment
        plan("# Plan\n- a\n- b\n- c\n- d2")                           # unchanged: nothing
        plan("# Rewrite\n- x", mode="amend")                           # forced amendment
        plan("# Rewrite\n- y", mode="new", reason="new approach")      # forced new plan
        plan("# Totally\n- different\n- text")                         # big change: new plan
        self.assertEqual(self.labels(), ["Plan 1", "Amend 1.1", "Amend 1.2", "Plan 2", "Plan 3"])
        rows = json.loads(plan(versions=True))
        self.assertEqual((rows[1]["reason"], rows[1]["author"]), ("fix d", "tester"))
        text = plan(versions=True, fmt="text")
        self.assertIn("Amend 1.1", text)
        self.assertIn("- fix d", text)
        note = cli.connect().execute("SELECT note FROM task_events WHERE task_id='JEF-T1' AND event_type='plan' ORDER BY id DESC LIMIT 1").fetchone()[0]
        self.assertTrue(note.startswith("plan updated, Plan 3"), note)

    def test_old_plans_become_plan_1(self):
        conn = cli.connect()
        conn.execute("INSERT INTO task_plans(task_id,content,updated_by,updated_harness,updated_at) VALUES('JEF-T1','# Old','agent','cli','2026-01-01')")
        conn.commit()
        cli.connect()  # schema setup runs again on connect
        self.assertEqual(self.labels(), ["Plan 1"])
        self.assertEqual(len(json.loads(plan(versions=True))), 1, "not duplicated on the next connect")

    def test_share_matches_the_backend_rule(self):
        self.assertEqual(cli.plan_change_share("a\nb", "a\nb"), 0.0)
        self.assertEqual(cli.plan_change_share("a\nb", "c\nd"), 1.0)
        self.assertAlmostEqual(cli.plan_change_share("a\nb\nc\nd\ne", "a\nb\nc\nd\nE"), 0.2)


if __name__ == "__main__":
    unittest.main()
