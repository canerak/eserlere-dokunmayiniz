#!/usr/bin/env python3
"""Turn a straight-on photo of a picture and a clip that starts on that picture into a pack.

    python3 tools/make_pack.py --photo cici.jpg --clip raw.mp4 --name cici --out pack/ --hotspot 0.30,0.46,0.11,0.19

Writes <name>.jpg, <name>.mp4 and <name>.json into --out, and <name>.m4a when the clip has sound.
Needs opencv-python, numpy and ffmpeg.

A clip that reaches past the picture onto the wall is made from the start frame the preparation page saves
(<name>.start.jpg: the picture with wall around it), and the settings file says how far it reaches:

    python3 tools/make_pack.py --photo cici.jpg --start cici.start.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json

Such a clip is lined up, coloured and cut against the start frame. For every frame the tool also works out what the clip
puts on the wall (whatever differs from its first frame there) and stores that matte below the frame in the same video,
so the app draws the whole picture and, on the wall, only the figures, drops or smoke the clip adds.

What it does to the clip, so it sits on the real picture without a seam:
  1. lines the clip's first frame up with the photo (clips come back slightly shifted and scaled),
  2. matches its colours to the photo,
  3. cuts it at the frame, in its second half, that looks most like the photo, and fades the last frames into it,
  4. marks where the clip actually moves, so only that part is drawn over the wall,
  5. encodes every frame as a key frame, so a finger can drag the clip back and forth,
  6. keeps the clip's sound beside it, cut and faded to match, so the finger can drag the sound along too.
"""
import argparse, base64, json, os, subprocess, sys

import cv2
import numpy as np

WIDTH = 768          # working size of the picture
CLIP_WIDTH = 576     # size of the clip in the pack (the picture's share of it, for a clip that reaches past it)
WIDE_MAX = 1280      # a clip that reaches past its picture is kept at most this wide
SIDES = ('left', 'top', 'right', 'bottom')
MASK_W = 30          # cells across in the motion mask
FADE_FRAMES = 8


def read_clip(path, size):
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 24
    frames = []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        frames.append(cv2.resize(f, size, interpolation=cv2.INTER_AREA))
    if len(frames) < 12:
        sys.exit(f'{path}: too short or unreadable ({len(frames)} frames)')
    return frames, fps


def align_to(photo, frames):
    """One affine transform, found on the first frame, applied to all."""
    soft = lambda x: cv2.GaussianBlur(cv2.cvtColor(x, cv2.COLOR_BGR2GRAY), (0, 0), 1.5).astype(np.float32)
    warp = np.eye(2, 3, dtype=np.float32)
    try:
        _, warp = cv2.findTransformECC(soft(photo), soft(frames[0]), warp, cv2.MOTION_AFFINE,
                                       (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6), None, 5)
    except cv2.error:
        print('warning: could not line the clip up with the photo; using it as it is')
        return frames
    h, w = photo.shape[:2]
    return [cv2.warpAffine(f, warp, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE) for f in frames]


def match_colour(photo, frames):
    # in double precision: over a large frame a single-precision fit loses its way and the colours come out wrong
    a, b = frames[0].reshape(-1, 3).astype(np.float64), photo.reshape(-1, 3).astype(np.float64)
    fits = [np.polyfit(a[:, c], b[:, c], 1) for c in range(3)]

    def apply(f):
        x = f.astype(np.float32)
        for c in range(3):
            x[..., c] = x[..., c] * fits[c][0] + fits[c][1]
        return np.clip(x, 0, 255).astype(np.uint8)
    return [apply(f) for f in frames]


def luma_soft(x):
    return cv2.GaussianBlur(cv2.cvtColor(x, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32), (0, 0), 3)


def trim_to_photo(photo, frames):
    """Cut where the second half comes closest to the photo, then fade the tail into it."""
    target = luma_soft(photo)
    diff = [float(np.abs(luma_soft(f) - target).mean()) for f in frames]
    half = len(frames) // 2
    end = half + int(np.argmin(diff[half:]))
    out = frames[:end + 1]
    n = min(FADE_FRAMES, len(out) - 1)
    for i in range(n):
        k = len(out) - n + i
        t = (i + 1) / n
        out[k] = cv2.addWeighted(out[k], 1 - t, photo, t, 0)
    return out, diff[0], diff[end]


def motion_mask(frames):
    """Where the clip ever differs from its first frame, at low detail. Returns (grid uint8 h×w, coverage 0..1)."""
    h, w = frames[0].shape[:2]
    gw, gh = MASK_W, int(round(MASK_W * h / w))
    small = lambda f: cv2.resize(f, (gw * 2, gh * 2), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    first = small(frames[0])
    acc = np.zeros((gh * 2, gw * 2), np.float32)
    for f in frames[::2]:
        acc = np.maximum(acc, np.linalg.norm(small(f) - first, axis=2))
    acc[:3] = 0; acc[-3:] = 0; acc[:, :3] = 0; acc[:, -3:] = 0        # the very edge always stays real
    solid = cv2.morphologyEx((acc > 0.10).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    solid = cv2.dilate(solid, np.ones((5, 5), np.uint8))
    grid = cv2.resize(solid.astype(np.float32), (gw, gh), interpolation=cv2.INTER_AREA)
    grid = np.clip(cv2.GaussianBlur(grid, (0, 0), 0.8) * 1.6, 0, 1)
    return (grid * 255).astype(np.uint8), float(grid.mean())


def picture_box(shape, spill):
    """Where the picture sits in a clip that reaches past it: x0, y0, x1, y1 in pixels."""
    h, w = shape[:2]
    sx, sy = 1 + spill['left'] + spill['right'], 1 + spill['top'] + spill['bottom']
    return (int(round(w * spill['left'] / sx)), int(round(h * spill['top'] / sy)),
            int(round(w * (spill['left'] + 1) / sx)), int(round(h * (spill['top'] + 1) / sy)))


def wall_matte(frames, spill):
    """For a clip that reaches past its picture: in every frame, how much of each pixel is to be drawn over the real scene (0..255).
    Inside the picture the whole clip is drawn, as for a clip that stays inside. On the wall only what the clip puts there:
    whatever differs from the clip's first and last frames, found sharply at full size. A figure is drawn whole, with no
    band of the clip's own wall around it; a soft shadow or a glow it casts on the wall is drawn only as strongly as it
    changes the wall."""
    h, w = frames[0].shape[:2]
    k = w / 1280
    soft = lambda f: cv2.GaussianBlur(f.astype(np.float32) / 255, (0, 0), 1.2 * max(1.0, k))
    # the clip begins on its first frame and fades into its start frame at the end; what it puts on the wall differs from both
    near = cv2.getStructuringElement(cv2.MORPH_RECT, (2 * max(2, round(2 * k)) + 1,) * 2)
    ends = [soft(frames[0]), soft(frames[-1])]
    tint = lambda x: x - x.mean(axis=2, keepdims=True)
    end_tints = [tint(r) for r in ends]
    spans = [(cv2.erode(r, near), cv2.dilate(r, near)) for r in ends]
    x0, y0, x1, y1 = picture_box(frames[0].shape, spill)
    min_area, min_clear, min_bit = max(30, int(150 * k * k)), max(10, int(25 * k * k)), max(4, int(9 * k * k))
    max_hole, tiny_hole = 0.01 * w * h, 0.0003 * w * h
    grow = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    out = []
    for f in frames:
        g = soft(f)
        d = np.minimum(*(np.abs(g - r).max(axis=2) for r in ends))
        # what is clearly new leaves even the range its neighbourhood had at rest: an edge of the room that the clip draws
        # a pixel or two off (a frame's side, a shelf) does not, so on its own it does not count
        new = np.minimum(*(np.maximum(lo - g, g - hi).max(axis=2) for lo, hi in spans))
        n, labels, stats, _ = cv2.connectedComponentsWithStats((d > 0.05).astype(np.uint8), connectivity=8)
        clear, area = np.bincount(labels[new > 0.12], minlength=n), stats[:, cv2.CC_STAT_AREA]
        # a faint change counts only around a clear one; grain, specks and thin seams of the video do not count at all,
        # but a small thing does when it is mostly a clear change (a flying chip, a star)
        keep = ((clear >= min_clear) & (area >= min_area)) | ((clear >= min_bit) & (clear * 2 >= area))
        # a thin strip along the clip's edge is the room beyond it (another frame, a shelf) that the clip got a little
        # wrong, not something it adds: effects stay clear of the edge
        x, y, bw, bh = (stats[:, i] for i in (cv2.CC_STAT_LEFT, cv2.CC_STAT_TOP, cv2.CC_STAT_WIDTH, cv2.CC_STAT_HEIGHT))
        keep &= ~((((y <= 1) | (y + bh >= h - 1)) & (bh < 0.06 * h)) | (((x <= 1) | (x + bw >= w - 1)) & (bw < 0.06 * w)))
        keep[0] = False
        kept = keep[labels]
        # the figure itself: its clear change, closed, with holes filled where they are a part of it as pale as the wall
        # behind it (they still differ a little from the wall, or are tiny), not where branches or arms close round the wall
        core = cv2.morphologyEx((kept & (d > 0.16)).astype(np.uint8), cv2.MORPH_CLOSE, grow)
        n2, holes, hstats, _ = cv2.connectedComponentsWithStats(1 - core, connectivity=4)
        hole_area = hstats[:, cv2.CC_STAT_AREA]
        hole_change = np.bincount(holes.ravel(), weights=d.ravel(), minlength=n2) / np.maximum(hole_area, 1)
        small = (hole_area < tiny_hole) | ((hole_area < max_hole) & (hole_change > 0.03))
        small[np.unique(np.concatenate([holes[0], holes[-1], holes[:, 0], holes[:, -1]]))] = False
        core = np.maximum(core, small[holes].astype(np.uint8))
        a = cv2.GaussianBlur(cv2.dilate(core, grow).astype(np.float32), (0, 0), 1.3 * max(1.0, k))
        # around it, what it casts on the wall (a shadow, a glow, smoke): as strong as the change; but where the colour itself
        # changes, not only how light it is, it is the figure, drawn whole even where it is about as light as what it covers
        hue = np.minimum(*(np.abs(tint(g) - r).max(axis=2) for r in end_tints))
        glow = np.maximum(np.clip((d - 0.06) / 0.12, 0, 1), np.clip((hue - 0.035) / 0.035, 0, 1))
        glow *= cv2.dilate(kept.astype(np.uint8), grow)
        a = np.maximum(a, cv2.GaussianBlur(glow.astype(np.float32), (0, 0), 1.0 * max(1.0, k)))
        a[y0:y1, x0:x1] = 1.0
        out.append((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    # the last frames fade into the start frame: what the clip still has on the wall then stays where it was as the fade
    # began; a seam the fade itself makes (a frame's edge drawn twice, half here, half there) is not drawn
    tail = min(FADE_FRAMES, len(out) - 1)
    for i in range(len(out) - tail, len(out)):
        out[i] = np.minimum(out[i], out[len(out) - tail - 1])
    return out


MATTE_GAP = 16       # rows between the clip and its matte in the encoded video, so neither bleeds into the other when drawn small


def find_pop(frames, fps, hotspot):
    """The moment of the biggest sudden change, inside the hotspot when one is given, in the first 70% of the clip."""
    h, w = frames[0].shape[:2]
    region = np.ones((h, w), bool)
    if hotspot:
        x, y, _, r1 = hotspot
        yy, xx = np.mgrid[0:h, 0:w]
        region = (xx / w - x) ** 2 + ((yy / h - y) * h / w) ** 2 < (r1 * 1.3) ** 2
    luma = [float(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)[region].mean()) for f in frames]
    jumps = np.abs(np.diff(luma))
    limit = max(2, int(len(jumps) * 0.7))
    return (int(np.argmax(jumps[:limit])) + 1) / fps


def encode(frames, fps, path, cw=CLIP_WIDTH, mattes=None):
    """Every frame as a key frame. With mattes, each frame carries its matte below it, at half height, in grey,
    with a few rows between the two; returns where they sit as shares of the encoded height."""
    h, w = frames[0].shape[:2]
    ch = int(round(cw * h / w / 2)) * 2
    mh = int(round(ch / 4)) * 2
    gap = MATTE_GAP if mattes else 0
    total = ch + (gap + mh if mattes else 0)
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{cw}x{total}', '-r', str(fps), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-g', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
                           '-map_metadata', '-1', '-an', path], stdin=subprocess.PIPE)
    for i, f in enumerate(frames):
        pic = cv2.resize(f, (cw, ch), interpolation=cv2.INTER_AREA)
        if mattes:
            m = cv2.cvtColor(cv2.resize(mattes[i], (cw, mh), interpolation=cv2.INTER_AREA), cv2.COLOR_GRAY2BGR)
            half = gap // 2
            pic = np.concatenate([pic, np.repeat(pic[-1:], half, 0), np.repeat(m[:1], gap - half, 0), m])
        ff.stdin.write(pic.tobytes())
    ff.stdin.close()
    if ff.wait() != 0:
        sys.exit('ffmpeg failed')
    if mattes:
        return {'clip': round(ch / total, 6), 'top': round((ch + gap) / total, 6), 'height': round(mh / total, 6)}
    return None


def has_sound(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', path],
                         capture_output=True, text=True)
    return out.returncode == 0 and out.stdout.strip() != ''


def encode_sound(clip, duration, fade, path):
    """The clip's sound from its start, cut where the picture was cut and faded out over the same last frames."""
    ff = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', clip, '-vn', '-t', f'{duration:.3f}',
                         '-af', f'afade=t=out:st={max(0.0, duration - fade):.3f}:d={fade:.3f}', '-ac', '1', '-ar', '48000',
                         '-c:a', 'aac', '-b:a', '128k', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', path])
    if ff.returncode != 0:
        sys.exit('ffmpeg failed on the sound')


def read_hotspot(numbers, reach, settings_path):
    """The touch point as the settings file stores it: from --hotspot when given, else from a settings file, else None."""
    if numbers:
        try:
            x, y, r0, r1 = (float(v) for v in numbers.split(','))
        except ValueError:
            sys.exit('--hotspot wants four numbers: x,y,r0,r1')
        return {'x': x, 'y': y, 'r0': r0, 'r1': r1, 'reach': reach}
    if settings_path:
        try:
            with open(settings_path) as f:
                saved = json.load(f).get('hotspot')
            return {k: float(saved[k]) for k in ('x', 'y', 'r0', 'r1', 'reach')} if saved else None
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            sys.exit(f'{settings_path}: not a settings file with a touch point')
    return None


def read_settings(path):
    """Everything a settings file from the preparation page carries, or an empty dict."""
    if not path:
        return {}
    try:
        with open(path) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        sys.exit(f'{path}: not a settings file')


def read_spill(text, saved):
    """How far the clip reaches past the picture, {left, top, right, bottom} in picture sizes, or None: from --spill when given
    (four numbers: left,top,right,bottom), else from the settings file."""
    if text:
        try:
            values = [float(v) for v in text.split(',')]
            assert len(values) == 4
        except (ValueError, AssertionError):
            sys.exit('--spill wants four numbers: left,top,right,bottom (in picture sizes, e.g. 0,0,0,1 for a picture height below)')
        spill = dict(zip(SIDES, values))
    elif isinstance(saved, dict):
        spill = {k: float(saved.get(k, 0) or 0) for k in SIDES}
    else:
        return None
    spill = {k: min(3.0, max(0.0, v)) for k, v in spill.items()}
    return spill if any(spill.values()) else None


def onto_canvas(hotspot, spill):
    """The touch point moved from picture coordinates into those of the wider start frame (for finding the reaction)."""
    if not hotspot or not spill:
        return hotspot
    sx, sy = 1 + spill['left'] + spill['right'], 1 + spill['top'] + spill['bottom']
    return [(spill['left'] + hotspot[0]) / sx, (spill['top'] + hotspot[1]) / sy, hotspot[2] / sx, hotspot[3] / sx]


def add_matte(path):
    """Give a pack made before mattes existed, one whose clip reaches past its picture, a matte: its frames stay as they are."""
    base = os.path.splitext(path)[0]
    settings = read_settings(base + '.json')
    spill = read_spill(None, settings.get('spill'))
    if not spill:
        sys.exit(f'{base}.json: this clip stays inside its picture, so it needs no matte')
    cap = cv2.VideoCapture(base + '.mp4')
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()
    old = settings.get('matte')
    ch = int(round(h * old['clip'])) if isinstance(old, dict) and old.get('clip') else h
    frames, fps = read_clip(base + '.mp4', (w, h))
    frames = [f[:ch] for f in frames]
    tmp = base + '.matte.mp4'
    settings['matte'] = encode(frames, fps, tmp, w, wall_matte(frames, spill))
    os.replace(tmp, base + '.mp4')
    with open(base + '.json', 'w') as f:
        json.dump(settings, f)
    print(f'{os.path.basename(base)}: matte added to {len(frames)} frames ({w}x{ch})')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--add-matte', metavar='PACK', help='give an existing pack whose clip reaches past its picture a matte '
                    '(cici.mp4 or cici.json, with the other beside it); nothing else is needed')
    ap.add_argument('--photo', help='straight-on photo of the picture, cropped to it')
    ap.add_argument('--clip', help='clip whose first frame is that picture')
    ap.add_argument('--name', help='pack name, used for the three file names')
    ap.add_argument('--out', default='pack', help='folder to write into')
    ap.add_argument('--hotspot', help='x,y,r0,r1 on the picture (0..1): where to touch, and how big the spot is before and after inflating')
    ap.add_argument('--reach', type=float, default=0.55, help='how far from the hotspot a finger starts to act')
    ap.add_argument('--settings', help='settings file saved by editor.html; its touch point is used when --hotspot is left out')
    ap.add_argument('--pop-at', type=float, help='second at which the reaction happens; found automatically when left out')
    ap.add_argument('--start', help='start frame of a clip that reaches past the picture (<name>.start.jpg from the preparation page)')
    ap.add_argument('--spill', help='left,top,right,bottom: how far that clip reaches, in picture sizes; read from --settings when left out')
    args = ap.parse_args()
    if args.add_matte:
        return add_matte(args.add_matte)
    missing = [k for k in ('photo', 'clip', 'name') if not getattr(args, k)]
    if missing:
        ap.error('these are needed: ' + ', '.join('--' + k for k in missing))

    photo = cv2.imread(args.photo)
    if photo is None:
        sys.exit(f'{args.photo}: not an image')
    height = int(round(WIDTH * photo.shape[0] / photo.shape[1] / 2)) * 2
    photo = cv2.resize(photo, (WIDTH, height), interpolation=cv2.INTER_AREA)

    saved = read_settings(args.settings)
    spill = read_spill(args.spill, saved.get('spill'))
    if args.start and not spill:
        sys.exit('--start is for a clip that reaches past the picture: give --spill, or a settings file that has one')
    if spill and not args.start:
        sys.exit('a clip that reaches past the picture is made from its start frame: give --start <name>.start.jpg')
    # the clip is matched against what it starts on: the picture, or the picture with the wall around it
    ref = photo
    clip_width = CLIP_WIDTH
    if spill:
        start = cv2.imread(args.start)
        if start is None:
            sys.exit(f'{args.start}: not an image')
        wide = 1 + spill['left'] + spill['right']
        sw = min(WIDE_MAX, int(round(WIDTH * wide / 2)) * 2)
        ref = cv2.resize(start, (sw, int(round(sw * start.shape[0] / start.shape[1] / 2)) * 2), interpolation=cv2.INTER_AREA)
        clip_width = min(WIDE_MAX, int(round(CLIP_WIDTH * wide / 2)) * 2)
    frames, fps = read_clip(args.clip, (ref.shape[1], ref.shape[0]))
    frames = match_colour(ref, align_to(ref, frames))
    frames, start_diff, end_diff = trim_to_photo(ref, frames)

    hotspot = read_hotspot(args.hotspot, args.reach, args.settings)
    spot = hotspot and [hotspot['x'], hotspot['y'], hotspot['r0'], hotspot['r1']]
    pop_at = args.pop_at if args.pop_at is not None else find_pop(frames, fps, onto_canvas(spot, spill))
    duration = len(frames) / fps
    pop_at = round(min(pop_at, duration - 0.2), 2)
    settings = {'inflateEnd': round(max(0.1, pop_at - 0.06), 2), 'popAt': pop_at}
    if hotspot:
        settings['hotspot'] = hotspot
    # what the preparation page or an earlier run set and this tool does not decide is kept
    for key in ('voice', 'hits'):
        if key in saved:
            settings[key] = saved[key]
    coverage = None
    if spill:
        settings['spill'] = {k: round(v, 3) for k, v in spill.items()}
    else:
        grid, coverage = motion_mask(frames)
        if coverage < 0.8:
            settings['mask'] = {'w': int(grid.shape[1]), 'h': int(grid.shape[0]), 'data': base64.b64encode(grid.tobytes()).decode()}

    os.makedirs(args.out, exist_ok=True)
    base = os.path.join(args.out, args.name)
    cv2.imwrite(base + '.jpg', photo, [cv2.IMWRITE_JPEG_QUALITY, 93])
    matte = encode(frames, fps, base + '.mp4', clip_width, wall_matte(frames, spill) if spill else None)
    if matte:
        settings['matte'] = matte
    sound = has_sound(args.clip)
    if sound:
        encode_sound(args.clip, duration, FADE_FRAMES / fps, base + '.m4a')
    elif os.path.exists(base + '.m4a'):
        os.remove(base + '.m4a')   # left over from an earlier run with a clip that had sound
    with open(base + '.json', 'w') as f:
        json.dump(settings, f)

    print(f'{args.name}: {duration:.2f} s, reaction at {pop_at:.2f} s, ' + ('sound kept' if sound else 'no sound in the clip'))
    print(f'  first frame vs photo {start_diff:.1f}, last frame vs photo {end_diff:.1f} (lower is closer; above 8 the seam may show)')
    if spill:
        print('  the clip reaches past the picture (' + ', '.join(f'{k} {v:g}' for k, v in spill.items() if v) + '); on the wall it is drawn only where it adds something')
    elif 'mask' in settings:
        print(f'  the clip moves over {coverage * 100:.0f}% of the picture; the rest stays real')
    else:
        print(f'  the clip changes almost everywhere ({coverage * 100:.0f}%), so no motion mask was written: it will cover the whole picture')


if __name__ == '__main__':
    main()
