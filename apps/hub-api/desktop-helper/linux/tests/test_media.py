import os
import shutil
import subprocess
import tempfile
import unittest

try:
    from desktop_helper.media import check_media
except Exception:  # GStreamer or its Python bindings are missing here.
    check_media = None


@unittest.skipIf(check_media is None or shutil.which("gst-launch-1.0") is None, "needs GStreamer")
class CheckMediaTests(unittest.TestCase):
    def test_a_saved_recording_gives_its_last_frame_when_asked_so_the_agent_sees_how_it_ends(self):
        folder = tempfile.mkdtemp()
        try:
            clip = os.path.join(folder, "clip.webm")
            subprocess.run(
                ["gst-launch-1.0", "-q", "videotestsrc", "num-buffers=45", "pattern=ball", "!", "video/x-raw,width=320,height=200,framerate=30/1", "!", "vp8enc", "!", "webmmux", "!", "filesink", f"location={clip}"],
                check=True,
                timeout=60,
            )
            last = os.path.join(folder, "last.jpg")
            out = check_media(clip, os.path.join(folder, "poster.jpg"), None, 30.0, lambda _m: None, last)
            self.assertEqual(out["frames"], 45)
            self.assertEqual(out["last"], {"path": last, "width": 320, "height": 200})
            with open(last, "rb") as handle:
                self.assertEqual(handle.read(3), b"\xff\xd8\xff")
            # Without the path, no last frame is written.
            self.assertNotIn("last", check_media(clip, None, None, 30.0, lambda _m: None))
        finally:
            shutil.rmtree(folder, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
