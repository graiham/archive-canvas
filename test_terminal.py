"""Interactive updates overwrite a single line; pipes keep normal logs."""
import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch
import archive_canvas as m

class TTY(io.StringIO):
    def isatty(self): return True

class TerminalTests(unittest.TestCase):
    def test_tty_redraw_and_log(self):
        out=TTY()
        term=m.TerminalOutput()
        with redirect_stdout(out),patch.dict("os.environ",{"TERM":"xterm-256color"}):
            term.live("First")
            term.live("Second")
            self.assertNotIn("\n",out.getvalue())
            term.log("Completed selection #8")
            self.assertEqual(out.getvalue().count("\n"),1)
            self.assertIn("\r\x1b[2KCompleted selection #8\n",out.getvalue())
            term.live("Third")
            term.clear()
            self.assertIsNone(term.live_stream)
    def test_piped_progress_no_escape(self):
        out=io.StringIO()
        term=m.TerminalOutput()
        with redirect_stdout(out):
            term.live("First")
            term.live("Second")
        self.assertEqual(out.getvalue(),"First\nSecond\n")
    def test_width_and_final_status(self):
        p=m.SessionProgress([{"Asset ID":"a","Bytes":100*m.GB}])
        p.prepare({})
        p.begin("a",1)
        p.position(2*m.GB)
        for width in (40,80,120,160):
            line=m.live_progress_line(p.snapshot(),width)
            self.assertLess(len(line),width)
            self.assertIn("100",line)
        out=TTY()
        with redirect_stdout(out),patch.dict("os.environ",{"TERM":"xterm-256color"}):
            p.report()
            p.status="Stopped"
            p.report()
        self.assertIn("iCloud unchanged",out.getvalue())
        self.assertIsNone(m.terminal.live_stream)
if __name__=="__main__":
    unittest.main()
