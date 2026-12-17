"""Program calendar from the CLI: jefecito period list/current, direct-DB fallback. python tests/cli_period.test.py"""
import argparse
import importlib.util
import io
import json
import os
import pathlib
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, timedelta

_spec = importlib.util.spec_from_file_location("jefecito_cli", pathlib.Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")
cli = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cli)


class Periods(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        self.conn = cli.connect()

    def tearDown(self):
        self.conn.close()
        for k, v in self.saved.items():
            if v is None: os.environ.pop(k, None)
            else: os.environ[k] = v
        self.tmp.cleanup()

    def run_cmd(self, which, fmt="json"):
        out = io.StringIO()
        with redirect_stdout(out):
            cli.cmd_period(argparse.Namespace(period_cmd=which, format=fmt))
        return out.getvalue()

    def test_without_the_app_tables_it_says_there_are_none(self):
        self.assertEqual(json.loads(self.run_cmd("list")), [])
        self.assertIn("No periods today", self.run_cmd("current", "text"))

    def test_current_keeps_only_todays_periods_with_their_tickets(self):
        c = self.conn
        c.executescript("""CREATE TABLE plan_periods (id TEXT PRIMARY KEY, title TEXT, start_date TEXT, end_date TEXT, color TEXT, note TEXT, created_at TEXT, updated_at TEXT);
                           CREATE TABLE plan_period_goals (period_id TEXT, goal_id TEXT);
                           CREATE TABLE plan_period_tasks (period_id TEXT, task_id TEXT, position INTEGER);""")
        d = lambda n: (date.today() + timedelta(days=n)).isoformat()
        c.execute("INSERT INTO plan_periods VALUES('PER-NOW','Sprint',?,?,'#000','','','')", (d(-2), d(5)))
        c.execute("INSERT INTO plan_periods VALUES('PER-OLD','Old',?,?,'#000','','','')", (d(-30), d(-10)))
        c.executemany("INSERT INTO plan_period_tasks VALUES('PER-NOW',?,?)", [("JEF-2", 1), ("JEF-1", 0)])
        c.execute("INSERT INTO plan_period_goals VALUES('PER-NOW','GOL-1')")
        c.commit()
        self.assertEqual([p["id"] for p in json.loads(self.run_cmd("list"))], ["PER-OLD", "PER-NOW"])
        now = json.loads(self.run_cmd("current"))
        self.assertEqual([(p["id"], p["taskIds"], p["goalIds"]) for p in now], [("PER-NOW", ["JEF-1", "JEF-2"], ["GOL-1"])])
        self.assertIn("tickets: JEF-1 JEF-2", self.run_cmd("current", "text"))


if __name__ == "__main__":
    unittest.main()
