# Eserlere Dokunmayınız!

*"Please do not touch the artworks."* A camera mirror in which your hands play with the framed pictures on your wall. Reach for a print and it reacts: a bubble swells as your finger gets close and pops when you touch it, notes play depending on where you touch.

Early test. It runs entirely in the browser. The camera image never leaves the device.

## How it works

- Every frame on the wall has a small pack: a straight-on photo of the picture (`name.jpg`) and, optionally, a short clip that starts on the same picture (`name.mp4`), the clip's sound (`name.m4a`) and timing and hotspot settings (`name.json`). The packs can be picked as loose files or as one `.zip`, which is easier on a phone.
- A picture without a clip still plays: a finger stirs ripples in it and it sounds notes. The ripples are made from the camera's own image of the picture, so nothing changes on screen until you reach for it.
- When the camera starts, the page finds each frame in the image by its own picture, so the camera can stand anywhere and the light can change. A frame is locked in place once two looks agree on where it is.
- A frame its picture cannot be found by, such as one on a side wall seen steeply or one behind reflecting glass, is placed on an outline traced on the wall instead: the outline that looks most like its picture, judged by tones and edges rather than colour, and only when no other outline or picture comes close.
- The search looks often at first, then less often, and stops after a minute; "Yeniden bul" starts it again.
- The clip is warped onto the frame in perspective, matched to the room's light, and your hand and body stay in front of it.
- A clip may reach past its frame onto the wall: hair swinging out, water running down, a figure stepping beside its frame. On the wall only what the clip puts there is drawn, figure by figure and frame by frame; the real wall shows everywhere else.
- A frame can fire pixel shots at the others when it is touched: where a shot lands, that spot of the other picture breaks into blocks for a moment and comes back together, with a note in that frame's voice.
- Sound: while your finger pulls a clip, the clip's own sound is dragged along with it, forwards or backwards; touching plays it out. A clip without sound gets a stretched tone and a pop instead. Moving across a picture plays notes, and every frame plays from the same scale, so the whole wall is one instrument.
- No pack at hand? "Paketsiz dene" scans the wall for frames and uses the camera's own view of each as its picture, so any wall works with no preparation. The scan is not always right; a tap on an outline steps to the next one around it, or lets it go.
- The screen shows a mirror; the recording is saved the right way round, with the sound.
- "Bilgi" shows what the app measures (frames per second, hands, which frames were found) in one line on screen; a tap on it shows the rest. It is never recorded.
- Once the frames are found and no hand has been in view for a moment, the app holds the camera's focus on the wall where the phone allows it, so a hand reaching in close to the camera does not pull the focus onto itself and soften the frames. With the focus it holds the exposure and the colour balance too, where the phone allows it, so the wall does not swing bright and yellow when an arm comes near the lens. "Bilgi" shows what is held.
- On an iPhone with several back lenses the app opens the plain back camera by its id. Asked only for "the back camera", the browser gives a virtual camera that hops to the wide-angle macro lens when a hand comes close, so the picture shifts a little and the focus goes with it. An iPhone does not let a web page hold its focus: "Bilgi" says so ("telefon uygulamadı") instead of claiming it.
- After a recording, "Ölçüm günlüğü" shares a small file beside the video: second by second, how fast the app ran, where its time went, which clips were showing, how each frame was found, and what the camera allows (its capabilities and settings). It is for finding where a phone slows down.
- Frames still missing are looked for only while nobody is playing: each look holds the phone for a good part of a second.
- The wall plays as one instrument (`src/ensemble.js`). It has one tempo: a pop waits for the next sixteenth note, an eighth of a second at most, so pops across the wall keep one beat. When one frame pops, the others answer: a wave runs across the wall, nearer frames first, each on an eighth note, each rippling from the edge the wave came in by and sounding a note from the wall's scale. Every frame wakes the same way when a hand comes near, with a warm line round its edge and a ring at its target; a pop is marked by one ring going out; a clip coming to rest glows a moment and signs off with its frame's own note. The test colours (outlines and rings on every frame) show only while "Bilgi" is open.
- The hand skeleton and the frame lights are drawn into the picture itself, so a recording with them costs no more than one without.

## Pack settings (`name.json`)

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

`x`, `y` are the hotspot's place on the picture (0 to 1). Within `reach`, the clip follows your finger up to `inflateEnd` seconds; touching the hotspot (radius growing from `r0` to `r1`) plays the clip from `popAt` to the end. `voice` is the instrument the picture's notes are played on: `string`, `bell` or `wood`.

`spill` (optional) says how far the clip reaches past the picture on each side, in picture widths (`left`, `right`) and heights (`top`, `bottom`); here one picture height below it. For such a clip the pack tool adds `matte`: where the clip keeps, below the picture in its video, what it puts on the wall in each frame. `hits` (optional) is how many pixel shots the frame fires at the other frames when it is touched.

Artworks and clips are not part of this repository; each person brings their own.

## Built with

[MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) (hand landmarks, person segmentation) and [OpenCV.js](https://opencv.org) (finding the frames), both Apache-2.0.

## Making a pack

1. Open `editor.html` (it is served next to the app). Choose a photo of the picture on the wall, drag the four corners onto it and tap where a hand should set it off. It saves the flat picture (`cici.jpg`) and the touch point (`cici.json`). The photo never leaves the browser.
2. Make a clip whose first frame is that flat picture.
3. Fit the clip to the picture:

```
python3 tools/make_pack.py --photo cici.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json
```

For a clip that reaches past the frame, write on the preparation page how far it reaches on each side. It then also saves a start frame, `cici.start.jpg`: the picture with that much wall around it, filled with the wall's colour where the photo runs out. Make the clip so it starts and ends on that frame, and give it to the tool:

```
python3 tools/make_pack.py --photo cici.jpg --start cici.start.jpg --clip raw.mp4 --name cici --out pack/ --settings cici.json
```

The start frame can be picked along with the pack; the app leaves it out.

For such a clip the tool also works out, frame by frame, what the clip puts on the wall, and stores it below the picture in the same video (the settings file says where: `matte`). The app draws the whole picture and, on the wall, only that: a figure whole and sharp, a shadow it casts only as dark as it makes the wall, and nothing of the clip's own wall around it. A pack made before this can be given its matte without being made again:

```
python3 tools/make_pack.py --add-matte pack/cici.mp4
```

The tool lines the clip up with the photo, matches its colours, cuts it where it comes back to the picture, marks the part that actually moves (only that part is drawn over the wall) and encodes it so a finger can drag it back and forth. If the clip has sound, it is cut and faded the same way and saved beside it as `cici.m4a`. The touch point can also be given as `--hotspot x,y,r0,r1`. It needs Python with `opencv-python` and `numpy`, and `ffmpeg`.

## Development

- `npm test` runs the unit tests (Node 22 or newer, no dependencies).
- `python3 -m unittest tests/test_make_pack.py` checks the pack tool.
- `tests/e2e/run.mjs` runs the whole flow in headless Chrome with a fake camera, and `tests/e2e/editor.mjs` the preparation page; the header of each file says what it needs.
- There is no build step: `index.html`, `editor.html` and `src/` are served as they are.
