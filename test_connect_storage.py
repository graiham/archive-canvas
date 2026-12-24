import tempfile
import unittest
from pathlib import Path
from connect_storage import local_snapshot, save

class ConnectStorageTests(unittest.TestCase):
    def test_blank_path_rejected(self):
        for path in ("", "   "):
            with self.assertRaises(ValueError): local_snapshot(path)

    def test_local_snapshot_sizes_and_symlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'hello.txt').write_bytes(b'abc')
            (root/'folder').mkdir()
            (root/'folder'/'a.bin').write_bytes(b'12345')
            (root/'link').symlink_to(root/'hello.txt')
            result=local_snapshot(root)
            self.assertEqual({f['path']:f['sizeBytes'] for f in result['files']},{'hello.txt':3,'folder/a.bin':5})
            self.assertFalse(any('accessed' in f for f in result['files']))
            self.assertGreater(result['quota']['total'],0)
            save(result,root/'inventory.json')
            with self.assertRaises(FileExistsError):save(result,root/'inventory.json')
