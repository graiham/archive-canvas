import unittest
from unittest.mock import patch
import cloud_inventory as c
class InventoryTests(unittest.TestCase):
    def test_normalize(self):
        rows=c.normalize([{"Path":"work/design.psd","ID":"1","Size":40,"ModTime":"2020-01-01T00:00:00Z"},{"Path":"alias.psd","ID":"1","Size":40},{"Path":"native.gdoc","Size":-1,"ModTime":"unknown"},{"Path":"folder","IsDir":True}])
        self.assertEqual(len(rows),3)
        self.assertEqual(rows[0]["sizeBytes"],40)
        self.assertTrue(rows[1]["duplicateId"])
        self.assertIsNone(rows[2]["sizeBytes"])
        self.assertIsNone(rows[2]["modified"])
    def test_only_read_commands(self):
        with patch.object(c,"command_json",side_effect=[[{"Path":"a","Size":7}],{"used":100,"total":200}]) as mock:
            x=c.build_snapshot("Dropbox","dropbox","")
        self.assertEqual(x["quota"]["used"],100)
        self.assertEqual(mock.call_args_list[0].args[0],["lsjson","dropbox:","--recursive","--files-only"])
        self.assertEqual(mock.call_args_list[1].args[0],["about","dropbox:","--json"])
if __name__=='__main__':unittest.main()
