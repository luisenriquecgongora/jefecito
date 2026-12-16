"""CLI ticket steps (jefecito step), direct-DB path: python tests/cli_step.test.py"""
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


def run(fmt="json", **kw):
    args = SimpleNamespace(**{"actor": "tester", "harness": "cli", "title": None, "agent": None, "note": None, "format": fmt, **kw})
    out = io.StringIO()
    with redirect_stdout(out):
        cli.cmd_step(args)
    return json.loads(out.getvalue()) if fmt == "json" or kw.get("action") != "list" else out.getvalue()


class Step(unittest.TestCase):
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

    def test_add_progress_and_list(self):
        a = run(action="add", id="JEF-T1", title=" Write the API ")
        b = run(action="add", id="JEF-T1", title="Build the form", agent="claude")
        c = run(action="add", id="JEF-T1", title="Old idea")
        self.assertEqual((a["title"], a["position"], b["position"], b["harness"]), ("Write the API", 0, 1, "claude"))
        self.assertEqual(run(action="add", id="JEF-NOPE", title="x"), {"error": "not_found"})
        self.assertIn("error", run(action="add", id="JEF-T1", title="  "))

        s = run(action="start", id=a["id"])
        self.assertEqual((s["status"], s["doneAt"]), ("doing", None))
        d = run(action="done", id=a["id"], note="merged in #12")
        self.assertEqual((d["status"], d["note"]), ("done", "merged in #12"))
        self.assertTrue(d["doneAt"])
        run(action="skip", id=c["id"])
        r = run(action="reopen", id=c["id"])
        self.assertEqual(r["status"], "todo")
        run(action="skip", id=c["id"])

        text = run(fmt="text", action="list", id="JEF-T1")
        self.assertIn("JEF-T1: 1/2 steps done", text)
        self.assertIn("[x] Write the API", text)
        self.assertIn("[ ] Build the form (claude)", text)
        self.assertIn("[-] Old idea", text)

        self.assertEqual(run(action="rm", id=b["id"]), {"deleted": True})
        self.assertEqual(run(action="rm", id=b["id"]), {"error": "not_found"})
        self.assertEqual([x["title"] for x in run(action="list", id="JEF-T1")], ["Write the API", "Old idea"])

        conn = cli.connect()
        notes = [r[0] for r in conn.execute("SELECT note FROM task_events WHERE task_id='JEF-T1'")]
        self.assertIn("step done: Write the API", notes)


if __name__ == "__main__":
    unittest.main()
