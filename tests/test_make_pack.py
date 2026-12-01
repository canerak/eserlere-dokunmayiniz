"""Checks for the parts of tools/make_pack.py that need no clip. Run: python3 -m unittest tests/test_make_pack.py"""
import importlib.util, json, os, tempfile, unittest

spec = importlib.util.spec_from_file_location('make_pack', os.path.join(os.path.dirname(__file__), '..', 'tools', 'make_pack.py'))
make_pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_pack)


def settings_file(data):
    f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
    json.dump(data, f)
    f.close()
    return f.name


class ReadHotspot(unittest.TestCase):
    def test_numbers_on_the_command_line(self):
        self.assertEqual(make_pack.read_hotspot('0.30,0.46,0.11,0.19', 0.5, None), {'x': 0.3, 'y': 0.46, 'r0': 0.11, 'r1': 0.19, 'reach': 0.5})

    def test_the_file_saved_by_the_preparation_page(self):
        path = settings_file({'hotspot': {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7}})
        self.assertEqual(make_pack.read_hotspot(None, 0.55, path), {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7})

    def test_the_command_line_wins_over_the_file(self):
        path = settings_file({'hotspot': {'x': 0.31, 'y': 0.66, 'r0': 0.08, 'r1': 0.21, 'reach': 0.7}})
        self.assertEqual(make_pack.read_hotspot('0.5,0.5,0.1,0.2', 0.55, path)['x'], 0.5)

    def test_nothing_given(self):
        self.assertIsNone(make_pack.read_hotspot(None, 0.55, None))

    def test_a_file_without_a_touch_point(self):
        self.assertIsNone(make_pack.read_hotspot(None, 0.55, settings_file({'scale': [440]})))

    def test_wrong_count_of_numbers_stops_with_a_message(self):
        with self.assertRaises(SystemExit) as stop:
            make_pack.read_hotspot('0.3,0.4', 0.55, None)
        self.assertIn('four numbers', str(stop.exception))

    def test_a_file_that_is_not_settings_stops_with_a_message(self):
        f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
        f.write('not json')
        f.close()
        with self.assertRaises(SystemExit) as stop:
            make_pack.read_hotspot(None, 0.55, f.name)
        self.assertIn(f.name, str(stop.exception))


if __name__ == '__main__':
    unittest.main()


# ---- a whole run on a made-up picture and clip, with and without sound ----
import shutil, subprocess, sys

import numpy as np
import cv2

SR = 48000
FPS = 24
TOOL = os.path.join(os.path.dirname(__file__), '..', 'tools', 'make_pack.py')


def picture(w=384, h=512):
    """A picture with enough detail for the clip to be lined up with it."""
    rng = np.random.default_rng(7)
    img = np.zeros((h, w, 3), np.uint8)
    img[:] = (40, 90, 60)
    for _ in range(60):
        x, y = int(rng.integers(0, w - 40)), int(rng.integers(0, h - 40))
        cv2.rectangle(img, (x, y), (x + int(rng.integers(8, 40)), y + int(rng.integers(8, 40))), tuple(int(c) for c in rng.integers(0, 255, 3)), -1)
    return img


def make_clip(folder, sound):
    """6 s: a circle swells at (0.3, 0.46) until it pops at 2 s, then the picture rests. The sound rises, bursts at 2 s, then hushes."""
    pic = picture()
    h, w = pic.shape[:2]
    frames = []
    for i in range(6 * FPS):
        t = i / FPS
        f = pic.copy()
        if t < 2:
            cv2.circle(f, (int(0.3 * w), int(0.46 * h)), int(10 + 60 * t), (220, 220, 235), -1)
        frames.append(f)
    path = os.path.join(folder, 'raw.mp4')
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{w}x{h}', '-r', str(FPS), '-i', '-']
    if sound:
        t = np.arange(6 * SR) / SR
        a = np.where(t < 2, 0.3 * np.sin(2 * np.pi * (300 * t + 150 * t * t)), 0.0)
        burst = (t >= 2) & (t < 2.05)
        a[burst] = 0.9 * np.random.default_rng(3).uniform(-1, 1, burst.sum())
        a[t >= 2.05] = 0.02 * np.random.default_rng(4).uniform(-1, 1, (t >= 2.05).sum())
        wav = os.path.join(folder, 'raw.wav')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', wav], input=a.astype(np.float32).tobytes(), check=True)
        cmd += ['-i', wav, '-c:a', 'aac', '-shortest']
    cmd += ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write(f.tobytes())
    p.stdin.close()
    assert p.wait() == 0
    cv2.imwrite(os.path.join(folder, 'photo.jpg'), pic)
    return path


def run_tool(folder):
    subprocess.run([sys.executable, TOOL, '--photo', os.path.join(folder, 'photo.jpg'), '--clip', os.path.join(folder, 'raw.mp4'),
                    '--name', 'test', '--out', os.path.join(folder, 'pack'), '--hotspot', '0.3,0.46,0.1,0.2'], check=True, capture_output=True)
    return os.path.join(folder, 'pack', 'test')


def length(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], capture_output=True, text=True, check=True)
    return float(out.stdout)


def samples(path):
    out = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True)
    return np.frombuffer(out.stdout, np.float32)


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class WholeRun(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.folder, ignore_errors=True)

    def test_the_clips_sound_is_kept_beside_it_and_lines_up(self):
        make_clip(self.folder, sound=True)
        base = run_tool(self.folder)
        self.assertTrue(os.path.exists(base + '.m4a'), 'no sound file written')
        self.assertAlmostEqual(length(base + '.m4a'), length(base + '.mp4'), delta=0.08)
        a = samples(base + '.m4a')
        win = int(SR * 0.01)
        loud = np.array([np.sqrt(np.mean(a[i:i + win] ** 2)) for i in range(0, len(a) - win, win)])
        self.assertAlmostEqual(int(np.argmax(loud)) * 0.01, 2.0, delta=0.1)

    def test_the_sound_fades_out_with_the_clip(self):
        make_clip(self.folder, sound=True)
        a = samples(run_tool(self.folder) + '.m4a')
        tail = a[-int(SR * 0.04):]
        self.assertLess(float(np.sqrt(np.mean(tail ** 2))), 0.005)

    def test_the_sound_file_carries_no_tags(self):
        make_clip(self.folder, sound=True)
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', run_tool(self.folder) + '.m4a'],
                             capture_output=True, text=True, check=True)
        tags = json.loads(out.stdout)
        found = {k for s in tags.get('streams', []) for k in s.get('tags', {})} | set(tags.get('format', {}).get('tags', {}))
        self.assertFalse(found & {'encoder', 'comment', 'title', 'artist'}, found)

    def test_a_clip_without_sound_gives_no_sound_file(self):
        make_clip(self.folder, sound=False)
        base = run_tool(self.folder)
        self.assertTrue(os.path.exists(base + '.mp4'))
        self.assertFalse(os.path.exists(base + '.m4a'))

    def test_the_settings_no_longer_carry_a_scale(self):
        make_clip(self.folder, sound=False)
        with open(run_tool(self.folder) + '.json') as f:
            self.assertNotIn('scale', json.load(f))
