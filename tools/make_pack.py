#!/usr/bin/env python3
"""Turn a straight-on photo of a picture and a clip that starts on that picture into a pack.

    python3 tools/make_pack.py --photo cici.jpg --clip raw.mp4 --name cici --out pack/ --hotspot 0.30,0.46,0.11,0.19

Writes <name>.jpg, <name>.mp4 and <name>.json into --out, and <name>.m4a when the clip has sound.
Needs opencv-python, numpy and ffmpeg.

A clip that reaches past the picture onto the wall is made from the start frame the preparation page saves
(<name>.start.jpg: the picture with wall around it), and the settings file says how far it reaches:

    python3 tools/make_pack.py --photo cici.jpg --start cici.start.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json

Such a clip is lined up, coloured and cut against the start frame, and the app draws it only where it differs from its
own first frame, so it needs no motion mask.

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


def encode(frames, fps, path, cw=CLIP_WIDTH):
    h, w = frames[0].shape[:2]
    ch = int(round(cw * h / w / 2)) * 2
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', f'{cw}x{ch}', '-r', str(fps), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-g', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
                           '-map_metadata', '-1', '-an', path], stdin=subprocess.PIPE)
    for f in frames:
        ff.stdin.write(cv2.resize(f, (cw, ch), interpolation=cv2.INTER_AREA).tobytes())
    ff.stdin.close()
    if ff.wait() != 0:
        sys.exit('ffmpeg failed')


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


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--photo', required=True, help='straight-on photo of the picture, cropped to it')
    ap.add_argument('--clip', required=True, help='clip whose first frame is that picture')
    ap.add_argument('--name', required=True, help='pack name, used for the three file names')
    ap.add_argument('--out', default='pack', help='folder to write into')
    ap.add_argument('--hotspot', help='x,y,r0,r1 on the picture (0..1): where to touch, and how big the spot is before and after inflating')
    ap.add_argument('--reach', type=float, default=0.55, help='how far from the hotspot a finger starts to act')
    ap.add_argument('--settings', help='settings file saved by editor.html; its touch point is used when --hotspot is left out')
    ap.add_argument('--pop-at', type=float, help='second at which the reaction happens; found automatically when left out')
    ap.add_argument('--start', help='start frame of a clip that reaches past the picture (<name>.start.jpg from the preparation page)')
    ap.add_argument('--spill', help='left,top,right,bottom: how far that clip reaches, in picture sizes; read from --settings when left out')
    args = ap.parse_args()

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
    encode(frames, fps, base + '.mp4', clip_width)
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
        print('  the clip reaches past the picture (' + ', '.join(f'{k} {v:g}' for k, v in spill.items() if v) + '); it is drawn only where it moves')
    elif 'mask' in settings:
        print(f'  the clip moves over {coverage * 100:.0f}% of the picture; the rest stays real')
    else:
        print(f'  the clip changes almost everywhere ({coverage * 100:.0f}%), so no motion mask was written: it will cover the whole picture')


if __name__ == '__main__':
    main()
