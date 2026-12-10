import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CLI = str(Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")


def run_cli(db_path: str, *args: str):
    env = os.environ.copy()
    env["JEFECITO_DB"] = db_path
    # Ensure tests never hit a running desktop app API
    env["JEFECITO_API_URL"] = ""
    env["JEFECITO_API_TOKEN"] = ""
    return subprocess.run(
        [sys.executable, CLI, *args],
        capture_output=True,
        text=True,
        env=env,
    )


class TestCliStatusGuard(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, "jefecito.db")
        # Create a project and seed PlaatoOS-like multi-stage columns
        res = run_cli(self.db, "project", "add", "MultiStage", "--prefix", "TST")
        self.assertEqual(res.returncode, 0, res.stderr)
        parsed = json.loads(res.stdout)
        self.project_id = parsed["id"] if isinstance(parsed, dict) else next(p["id"] for p in parsed if p["name"] == "MultiStage")

        import sqlite3
        conn = sqlite3.connect(self.db)
        conn.execute("DELETE FROM project_statuses WHERE project_id=?", (self.project_id,))
        cols = [
            ("backlog", "Backlog", "#9AA3AD", 0, 0, 0),
            ("ready", "To Do", "#2F5DA9", 1, 0, 0),
            ("in_progress", "In Progress", "#C2410C", 2, 0, 0),
            ("blocked", "Blocked", "#B42318", 3, 0, 0),
            ("review_in_branch", "Review in Branch", "#805AD5", 4, 0, 0),
            ("review_in_local_dev", "Review in Local Dev", "#805AD5", 5, 0, 0),
            ("ready_to_prod_master_local", "Ready to Prod in Master Local", "#D97706", 6, 0, 0),
            ("review_in_production", "Review in Production", "#0284C7", 7, 0, 0),
            ("done", "Done", "#2F7A4F", 8, 1, 0),
        ]
        for key, label, color, pos, is_done, is_cancelled in cols:
            conn.execute(
                "INSERT INTO project_statuses(project_id,key,label,color,position,is_done,is_cancelled) VALUES(?,?,?,?,?,?,?)",
                (self.project_id, key, label, color, pos, is_done, is_cancelled),
            )
        conn.commit()
        conn.close()

        add_res = run_cli(self.db, "add", "Test multi-stage ticket", "--project", self.project_id, "--status", "in_progress")
        self.assertEqual(add_res.returncode, 0, add_res.stderr)
        self.task_id = json.loads(add_res.stdout)["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def test_blocks_jumping_from_in_progress_directly_to_done(self):
        res = run_cli(self.db, "done", self.task_id, "--direct-db", "--note", "premature")
        self.assertEqual(res.returncode, 2)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["error"], "skipped_review_stages")
        self.assertEqual(payload["requiredPriorStage"], "review_in_production")

    def test_status_moves_to_custom_column_and_rejects_unknown_column(self):
        bad = run_cli(self.db, "status", self.task_id, "nonexistent_col", "--direct-db")
        self.assertEqual(bad.returncode, 2)
        self.assertEqual(json.loads(bad.stdout)["error"], "invalid_status")

        ok = run_cli(self.db, "status", self.task_id, "review_in_local_dev", "--direct-db", "--note", "on dev")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertEqual(json.loads(ok.stdout)["status"], "review_in_local_dev")

    def test_review_shortcut_resolves_to_first_custom_review_column(self):
        res = run_cli(self.db, "review", self.task_id, "--direct-db")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["status"], "review_in_branch")

    def test_done_succeeds_from_final_review_stage_or_with_force(self):
        r1 = run_cli(self.db, "status", self.task_id, "review_in_production", "--direct-db")
        self.assertEqual(r1.returncode, 0)
        r2 = run_cli(self.db, "done", self.task_id, "--direct-db", "--note", "verified in prod")
        self.assertEqual(r2.returncode, 0, r2.stderr)
        self.assertEqual(json.loads(r2.stdout)["status"], "done")

    def test_done_with_force_allows_override(self):
        res = run_cli(self.db, "done", self.task_id, "--direct-db", "--force")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["status"], "done")

    def test_statuses_and_stats_commands_work(self):
        st = run_cli(self.db, "statuses", "--project", self.project_id, "--format", "json")
        self.assertEqual(st.returncode, 0, st.stderr)
        keys = [row["key"] for row in json.loads(st.stdout)]
        self.assertIn("review_in_local_dev", keys)

        stats = run_cli(self.db, "stats", "--project", self.project_id)
        self.assertEqual(stats.returncode, 0, stats.stderr)
        self.assertEqual(json.loads(stats.stdout)["in_progress"], 1)


if __name__ == "__main__":
    unittest.main()
