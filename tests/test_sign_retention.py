import importlib.util
from pathlib import Path
import sqlite3
import os
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("retention", Path(__file__).resolve().parents[1] / "scripts/sign-retention.py")
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)


class ReleaseTest(unittest.TestCase):
    @unittest.skipUnless(os.name=="posix","requires Linux modes")
    def test_chain(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            tags = ["a"*16, "b"*16, "c"*16]
            for tag, prev in zip(tags, tags[1:]):
                d = root / ("release-" + tag)
                d.mkdir(mode=0o700)
                for name, data in {"previous.env":"PASCAL_VERSION="+prev, "previous.key":"x"*32, "ready":"2", "started":"1"}.items():
                    (d / name).write_text(data)
                db = sqlite3.connect(d / "intake.v19.sqlite")
                db.execute("pragma user_version=19")
                db.close()
                for f in d.iterdir():
                    f.chmod(0o600)
            with patch.object(policy, "ROOT", root):
                chain = policy.releases(root, tags[0], [])
                policy.verify(chain)
                self.assertEqual(len(chain), 2)
                with self.assertRaises(SystemExit):
                    policy.releases(root, tags[0], [d / "previous.key"])
                (d / "extra").touch()
                with self.assertRaises(SystemExit):
                    policy.releases(root, tags[0], [])
                (d / "extra").unlink()
                (root / "outside").hardlink_to(d / "previous.key")
                with self.assertRaises(SystemExit):
                    policy.releases(root, tags[0], [])
                (root / "outside").unlink()
                (root / ".env").write_text("PASCAL_VERSION="+tags[0])
                roll = root / ("release-"+tags[0])
                with patch.object(Path,"cwd",return_value=root), patch.object(policy,"run",return_value="") as run, patch.object(policy,"inspect",side_effect=[(tags[0],tags[1],chain[1:],tags[2:]),(tags[0],tags[1],[],[])]), patch("sys.argv",["script","--apply",tags[0]]):
                    policy.main()
                    run.assert_called_once_with("docker","image","rm","--no-prune",policy.IMAGE+tags[2])
                self.assertTrue(roll.is_dir())
                self.assertFalse(d.exists())


if __name__ == "__main__":
    unittest.main()
