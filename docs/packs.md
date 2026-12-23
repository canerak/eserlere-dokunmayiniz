# Preparing a frame

A pack is what one frame on the wall needs. Files that share a name belong to the same frame:

| File | What it is | Needed |
| --- | --- | --- |
| `cici.jpg` | A straight-on photo of the picture | Yes |
| `cici.mp4` | A short clip that starts on the same picture | No |
| `cici.m4a` | The clip's sound | No |
| `cici.json` | Timing and touch point | No |

Pick the files loose with **Paket dosyalarını seç**, or as one `.zip`, which is easier on a phone.

## Steps

1. Open `editor.html` (it is served next to the app). Choose a photo of the picture on the wall, drag the four corners onto it and tap where a hand should set it off. It saves the flat picture (`cici.jpg`) and the touch point (`cici.json`). The photo never leaves the browser.
2. Make a clip whose first frame is that flat picture.
3. Fit the clip to the picture:

```sh
python3 tools/make_pack.py --photo cici.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json
```

The tool lines the clip up with the photo, matches its colours, cuts it where it comes back to the picture, marks the part that actually moves (only that part is drawn over the wall) and encodes it so a finger can drag it back and forth. If the clip has sound, it is cut and faded the same way and saved beside it as `cici.m4a`. The touch point can also be given as `--hotspot x,y,r0,r1`.

It needs Python with `opencv-python` and `numpy`, and `ffmpeg`.

## Settings (`name.json`)

```json
{
  "hotspot": { "x": 0.30, "y": 0.46, "r0": 0.11, "r1": 0.19, "reach": 0.55 },
  "inflateEnd": 1.9,
  "popAt": 1.96,
  "voice": "string",
  "spill": { "left": 0, "top": 0, "right": 0, "bottom": 1 },
  "hits": 4
}
```

| Setting | Meaning |
| --- | --- |
| `hotspot.x`, `hotspot.y` | The touch point's place on the picture, 0 to 1 |
| `hotspot.reach` | How near a finger has to come before the clip follows it |
| `hotspot.r0`, `hotspot.r1` | Radius of the touch point, growing from `r0` to `r1` as the clip advances |
| `inflateEnd` | How far into the clip the finger can drag it, in seconds |
| `popAt` | Where the clip plays on from when it is touched, in seconds |
| `voice` | The instrument of the picture's notes: `string`, `bell` or `wood` |
| `spill` | Optional. How far the clip reaches past the picture on each side, in picture widths (`left`, `right`) and heights (`top`, `bottom`) |
| `hits` | Optional. How many pixel shots the frame fires at the others when it is touched |

The tool adds two more by itself: where the clip moves (`mask`) and, for a clip that reaches past its frame, where its matte is stored (`matte`).

## Clips that reach past the frame

Hair swinging out, water running down, a figure stepping beside its frame: write on the preparation page how far the clip reaches on each side. It then also saves a start frame, `cici.start.jpg`: the picture with that much wall around it, filled with the wall's colour where the photo runs out. Make the clip so it starts and ends on that frame, and give it to the tool:

```sh
python3 tools/make_pack.py --photo cici.jpg --start cici.start.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json
```

The start frame can be picked along with the pack; the app leaves it out.

For such a clip the tool also works out, frame by frame, what the clip puts on the wall, and stores it below the picture in the same video. The app draws the whole picture and, on the wall, only that: a figure whole and sharp, a shadow it casts only as dark as it makes the wall, and nothing of the clip's own wall around it. A pack made before this can be given its matte without being made again:

```sh
python3 tools/make_pack.py --add-matte pack/cici.mp4
```
