"""CLI priority words: python -m unittest tests/cli_priority.test.py"""
import importlib.util
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location("jefecito_cli", pathlib.Path(__file__).resolve().parent.parent / "cli" / "jefecito.py")
cli = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cli)


class PriorityWords(unittest.TestCase):
    def test_aliases_map_to_words(self):
        self.assertEqual(cli.normalize_priority("P0"), "urgent")
        self.assertEqual(cli.normalize_priority("High"), "high")
        self.assertEqual(cli.normalize_priority("medium"), "normal")
        self.assertEqual(cli.normalize_priority("P3"), "low")
        self.assertIsNone(cli.normalize_priority("whenever"))

    def test_order_sql_ranks_words_and_old_codes(self):
        import sqlite3
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE TABLE tasks(id TEXT, priority TEXT)")
        conn.executemany("INSERT INTO tasks VALUES(?,?)", [("a", "low"), ("b", "P0"), ("c", "normal"), ("d", "high")])
        ids = [r[0] for r in conn.execute("SELECT id FROM tasks ORDER BY " + cli.PRIORITY_ORDER_SQL)]
        self.assertEqual(ids, ["b", "d", "c", "a"])


if __name__ == "__main__":
    unittest.main()
