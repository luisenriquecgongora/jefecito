"""CLI screenshots (jefecito shot), direct-DB path: python tests/cli_shot.test.py"""
import base64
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

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def run(fn, **kw):
    args = SimpleNamespace(actor="tester", harness="cli", **kw)
    out = io.StringIO()
    with redirect_stdout(out):
        fn(args)
    return json.loads(out.getvalue())


class Shot(unittest.TestCase):
    def setUp(self):
        # The CLI leaves its SQLite connections to process exit; Windows keeps the files locked until then.
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.saved = {k: os.environ.pop(k, None) for k in ("JEFECITO_DB", "JEFECITO_API_URL", "JEFECITO_API_TOKEN")}
        os.environ["JEFECITO_DB"] = os.path.join(self.tmp.name, "j.db")  # no api.json beside it: direct DB only
        conn = cli.connect()
        pid = cli.ensure_default_project(conn)
        conn.execute("INSERT INTO tasks(id,project_id,title,status,created_at,updated_at) VALUES('JEF-T1',?,'t','ready','x','x')", (pid,))
        conn.commit()
        self.png = pathlib.Path(self.tmp.name) / "shot.png"
        self.png.write_bytes(PNG)

    def tearDown(self):
        for k, v in self.saved.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v
        self.tmp.cleanup()

    def test_sniff_and_kind(self):
        self.assertEqual(cli.sniff_image(PNG), ("png", "image/png"))
        self.assertIsNone(cli.sniff_image(b"plain text"))
        self.assertEqual(cli.screen_kind("Before"), "before")
        self.assertEqual(cli.screen_kind(""), "after")

    def test_add_list_rm(self):
        added = run(cli.cmd_shot, action="add", id="JEF-T1", file=str(self.png), before=True, after=False, other=False, caption="old")
        self.assertEqual((added["kind"], added["caption"], added["mime"]), ("before", "old", "image/png"))
        self.assertTrue(pathlib.Path(added["path"]).is_file())
        listed = run(cli.cmd_shot, action="list", id="JEF-T1", file=None, before=False, after=False, other=False, caption=None)
        self.assertEqual([s["id"] for s in listed], [added["id"]])
        self.assertEqual(run(cli.cmd_shot, action="rm", id=added["id"], file=None, before=False, after=False, other=False, caption=None), {"deleted": True})
        self.assertFalse(pathlib.Path(added["path"]).exists())

    def test_rejects_non_images(self):
        bad = pathlib.Path(self.tmp.name) / "notes.png"
        bad.write_text("not really a png")
        with self.assertRaises(SystemExit):
            with redirect_stdout(io.StringIO()):
                run(cli.cmd_shot, action="add", id="JEF-T1", file=str(bad), before=False, after=True, other=False, caption=None)


if __name__ == "__main__":
    unittest.main()
