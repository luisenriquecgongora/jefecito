"""Gate decisions are app-only: jefecito gate approve/reject refuse and change nothing. python tests/cli_gate_decide.test.py"""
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


class GateDecisions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        self.conn = cli.connect()
        pid = cli.ensure_default_project(self.conn)
        ts = cli.now()
        self.conn.execute("INSERT INTO tasks(id, project_id, title, status, created_at, updated_at) VALUES('TSK-AAAAAAAA',?,?,?,?,?)", (pid, "t", "review", ts, ts))
        self.conn.execute("""INSERT INTO task_approvals(id,task_id,project_id,gate_key,target_branch,commit_sha,status,summary,diff_stat,requested_by,requested_harness,decided_by,decision_note,created_at,decided_at)
                             VALUES('APR-1','TSK-AAAAAAAA',?,'merge_prod','master','','pending','','','agent','cli','','',?,NULL)""", (pid, ts))
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def test_approve_and_reject_refuse_and_leave_the_gate_pending(self):
        for cmd in ("approve", "reject"):
            out = io.StringIO()
            with redirect_stdout(out), self.assertRaises(SystemExit) as ex:
                cli.cmd_gate(argparse.Namespace(gate_cmd=cmd, approval_id="APR-1", note="lgtm", actor="agent", harness="cli", session=""))
            self.assertEqual(ex.exception.code, 2)
            self.assertEqual(json.loads(out.getvalue())["error"], "gate_decisions_in_app")
        status = self.conn.execute("SELECT status FROM task_approvals WHERE id='APR-1'").fetchone()[0]
        self.assertEqual(status, "pending")


if __name__ == "__main__":
    unittest.main()
