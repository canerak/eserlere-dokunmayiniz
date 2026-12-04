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


class ReadSpill(unittest.TestCase):
    def test_four_numbers_on_the_command_line(self):
        self.assertEqual(make_pack.read_spill('0.5,0,0,1', None), {'left': 0.5, 'top': 0.0, 'right': 0.0, 'bottom': 1.0})

    def test_from_the_settings_file(self):
        self.assertEqual(make_pack.read_spill(None, {'bottom': 1, 'left': 0.25}), {'left': 0.25, 'top': 0.0, 'right': 0.0, 'bottom': 1.0})

    def test_none_when_it_stays_inside(self):
        self.assertIsNone(make_pack.read_spill(None, None))
        self.assertIsNone(make_pack.read_spill('0,0,0,0', None))

    def test_limited_to_three_picture_sizes_and_never_negative(self):
        self.assertEqual(make_pack.read_spill('5,-1,0,0.5', None), {'left': 3.0, 'top': 0.0, 'right': 0.0, 'bottom': 0.5})

    def test_wrong_count_stops_with_a_message(self):
        with self.assertRaises(SystemExit) as stop:
            make_pack.read_spill('0.5,1', None)
        self.assertIn('four numbers', str(stop.exception))

    def test_the_touch_point_moves_into_the_wider_frame(self):
        x, y, r0, r1 = make_pack.onto_canvas([0.5, 0.5, 0.1, 0.2], {'left': 1, 'top': 0, 'right': 0, 'bottom': 1})
        self.assertAlmostEqual(x, 0.75); self.assertAlmostEqual(y, 0.25); self.assertAlmostEqual(r0, 0.05); self.assertAlmostEqual(r1, 0.1)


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


def make_wide_clip(folder):
    """A picture with half its width of wall on the left and half its height below. 6 s: a circle swells in the picture until 2 s
    while a ball drops out of the picture onto the wall below; then everything rests as it began."""
    pic = picture()
    h, w = pic.shape[:2]
    start = np.full((h + h // 2, w + w // 2, 3), (180, 185, 190), np.uint8)
    start[:h, w // 2:] = pic
    frames = []
    for i in range(6 * FPS):
        t = i / FPS
        f = start.copy()
        if t < 2:
            cv2.circle(f, (w // 2 + int(0.3 * w), int(0.46 * h)), int(10 + 60 * t), (220, 220, 235), -1)
            cv2.circle(f, (w // 2 + int(0.7 * w), int(0.5 * h + t * 0.45 * h)), 30, (30, 60, 200), -1)
        frames.append(f)
    H, W = start.shape[:2]
    path = os.path.join(folder, 'raw.mp4')
    p = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path], stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write(f.tobytes())
    p.stdin.close()
    assert p.wait() == 0
    cv2.imwrite(os.path.join(folder, 'photo.jpg'), pic)
    cv2.imwrite(os.path.join(folder, 'photo.start.jpg'), start)
    with open(os.path.join(folder, 'photo.json'), 'w') as f:
        json.dump({'hotspot': {'x': 0.3, 'y': 0.46, 'r0': 0.1, 'r1': 0.2, 'reach': 0.6}, 'spill': {'left': 0.5, 'top': 0, 'right': 0, 'bottom': 0.5},
                   'voice': 'bell', 'hits': 4}, f)
    return path


def size_of(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path],
                         capture_output=True, text=True, check=True)
    return tuple(int(v) for v in out.stdout.strip().split(','))


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class WideClip(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.folder, ignore_errors=True)

    def run_wide(self, *extra):
        make_wide_clip(self.folder)
        j = lambda n: os.path.join(self.folder, n)
        return subprocess.run([sys.executable, TOOL, '--photo', j('photo.jpg'), '--clip', j('raw.mp4'), '--name', 'test', '--out', j('pack'),
                               '--settings', j('photo.json'), *extra], capture_output=True, text=True)

    def test_a_clip_that_reaches_onto_the_wall_keeps_its_reach_and_carries_a_matte_not_a_mask(self):
        out = self.run_wide('--start', os.path.join(self.folder, 'photo.start.jpg'))
        self.assertEqual(out.returncode, 0, out.stderr)
        base = os.path.join(self.folder, 'pack', 'test')
        with open(base + '.json') as f:
            settings = json.load(f)
        self.assertEqual(settings['spill'], {'left': 0.5, 'top': 0, 'right': 0, 'bottom': 0.5})
        self.assertNotIn('mask', settings)
        self.assertEqual((settings['voice'], settings['hits']), ('bell', 4), 'what the settings file set is kept')
        self.assertAlmostEqual(settings['popAt'], 2.0, delta=0.15)
        w, h = size_of(base + '.mp4')
        self.assertEqual(w, 864, 'the picture keeps its usual share of the clip, so the whole is wider')
        m = settings['matte']
        self.assertAlmostEqual(w / (h * m['clip']), 576 / 768, delta=0.01, msg='the clip fills the top of the video')
        self.assertAlmostEqual(m['height'] / m['clip'], 0.5, delta=0.01, msg='its matte is half as tall, below it')
        self.assertGreater(m['top'], m['clip'])
        self.assertEqual(cv2.imread(base + '.jpg').shape[:2], (1024, 768), 'the pack picture is the picture alone')

    def matte_at(self, base, second):
        with open(base + '.json') as f:
            m = json.load(f)['matte']
        cap = cv2.VideoCapture(base + '.mp4')
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(second * FPS))
        ok, frame = cap.read()
        self.assertTrue(ok)
        H, W = frame.shape[:2]
        top, mh = int(round(H * m['top'])), int(round(H * m['height']))
        return cv2.resize(frame[top:top + mh, :, 0], (W, int(round(H * m['clip'])))).astype(np.float32) / 255

    def test_the_matte_holds_the_whole_picture_and_on_the_wall_only_what_the_clip_puts_there(self):
        out = self.run_wide('--start', os.path.join(self.folder, 'photo.start.jpg'))
        self.assertEqual(out.returncode, 0, out.stderr)
        base = os.path.join(self.folder, 'pack', 'test')
        rest, falling = self.matte_at(base, 0.2), self.matte_at(base, 1.6)
        h, w = rest.shape
        # the picture: the right two thirds of the width, the top two thirds of the height
        self.assertGreater(rest[int(h * 0.1):int(h * 0.6), int(w * 0.4):int(w * 0.95)].min(), 0.9, 'the picture is drawn whole')
        self.assertLess(rest[:, :int(w * 0.3)].max(), 0.1, 'the wall at rest is left alone')
        self.assertLess(rest[int(h * 0.72):, :].max(), 0.1)
        # the ball, half a picture height below its start, is over the wall below the picture at 1.6 s
        ball_y = int((0.5 * 1024 + 1.6 * 0.45 * 1024) / 1536 * h)
        ball_x = int((384 + 0.7 * 768) / 1152 * w)
        self.assertGreater(falling[ball_y, ball_x], 0.9, 'the ball on the wall is drawn')
        self.assertLess(falling[:, :int(w * 0.3)].max(), 0.1, 'the wall it does not reach stays real')
        # no band of the clip's own wall around the ball: the matte ends within a few pixels of the ball's own edge
        cap = cv2.VideoCapture(base + '.mp4')
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(1.6 * FPS))
        frame = cap.read()[1][:h]
        ball = (frame[..., 2] > 150) & (frame[..., 0] < 110)
        ball[:int(h * 0.7)] = False
        lit = falling > 0.35
        lit[:int(h * 0.7)] = False
        rows, cols = np.nonzero(ball)
        lrows, lcols = np.nonzero(lit)
        for got, want in ((lrows.min(), rows.min()), (lcols.min(), cols.min())):
            self.assertGreater(got, want - 6)
        for got, want in ((lrows.max(), rows.max()), (lcols.max(), cols.max())):
            self.assertLess(got, want + 6)

    def test_an_older_pack_gets_a_matte_and_keeps_its_frames(self):
        out = self.run_wide('--start', os.path.join(self.folder, 'photo.start.jpg'))
        self.assertEqual(out.returncode, 0, out.stderr)
        base = os.path.join(self.folder, 'pack', 'test')
        with open(base + '.json') as f:
            settings = json.load(f)
        # take the matte off, as a pack from before mattes would be
        cap = cv2.VideoCapture(base + '.mp4')
        frames = []
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            frames.append(fr[:int(round(fr.shape[0] * settings['matte']['clip']))])
        make_pack.encode(frames, FPS, base + '.mp4', frames[0].shape[1])
        del settings['matte']
        with open(base + '.json', 'w') as f:
            json.dump(settings, f)
        out = subprocess.run([sys.executable, TOOL, '--add-matte', base + '.mp4'], capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        with open(base + '.json') as f:
            again = json.load(f)
        self.assertIn('matte', again)
        self.assertEqual({k: v for k, v in again.items() if k != 'matte'}, settings, 'nothing else in the settings changes')
        w, h = size_of(base + '.mp4')
        self.assertEqual((w, int(round(h * again['matte']['clip']))), (frames[0].shape[1], frames[0].shape[0]), 'the frames keep their size')
        self.assertGreater(self.matte_at(base, 1.6).max(), 0.9)

    def test_a_pack_inside_its_picture_needs_no_matte(self):
        folder = self.folder
        with open(os.path.join(folder, 'inside.json'), 'w') as f:
            json.dump({'popAt': 1}, f)
        out = subprocess.run([sys.executable, TOOL, '--add-matte', os.path.join(folder, 'inside.mp4')], capture_output=True, text=True)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn('no matte', out.stderr)

    def test_a_reach_without_its_start_frame_stops_with_a_message(self):
        out = self.run_wide()
        self.assertNotEqual(out.returncode, 0)
        self.assertIn('--start', out.stderr)
