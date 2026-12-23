# Eserlere Dokunmayınız!

*"Please do not touch the artworks."*

A camera mirror in which your hands play the framed pictures on your own wall. Reach for a print and it wakes up. A bubble swells as your finger comes closer and pops when you touch it. A picture with no clip of its own ripples under your fingertip and sounds a note. Every frame shares one scale and one tempo, so the whole wall plays as a single instrument.

It runs in the browser, on a phone or a computer. There is nothing to install and no account.

**[Open it in the browser](https://canerak.github.io/eserlere-dokunmayiniz/)** (the interface is in Turkish; the buttons are translated below)

> **Status: early test.** Tried so far with an iPhone on one wall. Other phones, rooms and frames may behave differently.

## Try it on your wall

You need at least one framed picture on a wall and something that holds the phone still.

1. Open the page. The first visit downloads about 35 MB of models and libraries, so use Wi-Fi. Turn silent mode off if you want to hear it.
2. Choose the camera: **Ön** (front) or **Arka** (back).
3. Press **Paketsiz dene: duvarı tara** (try without a pack: scan the wall), allow the camera and stay out of its view while it looks. **Yeniden tara** scans again.
4. The frames it finds are outlined. If one is wrong or missing, tap it; each tap moves to the next outline there. Then press **Başla** (start).
5. Step in and reach for a frame.
6. **● Kayıt** records a video with the app's own sound. The microphone is never used. **Kaydı kaydet** saves it.

If you move the camera, press **Yeniden bul** (find again).

## Three ways to play a frame

| What you prepare | What the frame does |
| --- | --- |
| Nothing: the wall is scanned | Ripples under your finger and plays notes |
| A straight-on photo of the picture | The same, and the app finds the frame by itself wherever the camera stands |
| A photo and a short clip that starts on it | The picture comes alive: your finger drags the clip and its sound back and forth, and a touch plays it out |

A clip can also reach past its frame onto the wall, and a frame can fire pixel shots at the others.

To prepare a frame, open the [preparation page](https://canerak.github.io/eserlere-dokunmayiniz/editor.html), mark the four corners in a photo and tap the spot that should react. For clips, `tools/make_pack.py` fits the video to the picture. The full steps and settings are in **[docs/packs.md](docs/packs.md)**.

## Buttons while playing

| Button | What it does |
| --- | --- |
| ● Kayıt | Start and stop recording |
| İskelet | Show or hide the hand skeleton, also in the recording |
| Yeniden bul | Look for the frames again |
| Kamera | Switch between front and back camera |
| Maske | Keep people in front of the clips |
| Fark | Draw only the parts of a clip that move |
| Bilgi | Show measurements and test outlines. Close it before recording: the outlines are recorded, the text is not |
| Ölç | Time each part of the app on this device |

## How it works

1. **Find.** [OpenCV.js](https://opencv.org) recognises each frame by its own picture, so the camera can stand anywhere and the light can change.
2. **Track.** [MediaPipe](https://github.com/google-ai-edge/mediapipe) follows up to two hands and separates people from the wall.
3. **Draw.** WebGL lays the clip on the frame in perspective and in the room's light. Your hand and body stay in front of it.
4. **Play.** Web Audio drags the clip's sound along with your finger. When one frame pops, the others answer in time.

The details, including what the app does about focus and exposure on a phone, are in **[docs/how-it-works.md](docs/how-it-works.md)**.

## Privacy

The camera picture, your photos and your recordings are processed on your device and are not uploaded. The page itself loads its libraries from jsDelivr and its models from Google. According to its [privacy notice](https://www.npmjs.com/package/@mediapipe/tasks-vision#privacy-notice), MediaPipe also sends Google metrics about its performance and use, but not the images it processes.

## Development

There is no build step: `index.html`, `editor.html` and `src/` are served as they are.

```sh
python3 -m http.server                          # then open http://localhost:8000
npm test                                        # unit tests: Node 22 or newer, no dependencies
python3 -m unittest tests/test_make_pack.py     # the pack tool: Python with opencv-python and numpy, plus ffmpeg
```

`tests/e2e/run.mjs` runs the whole flow in headless Chrome with a fake camera, and `tests/e2e/editor.mjs` does the same for the preparation page. The header of each file says what it needs.

## Credits

The idea began with Sonic Deadhorse's air harp, strings of light played between the fingertips, and moved from there to the pictures on the wall. Built with MediaPipe Tasks Vision and OpenCV.js, both Apache-2.0.

Artworks and clips are not part of this repository; everyone brings their own.

## Licence

[MIT](LICENSE) © 2026 Caner Akdağlı · [canerak.com](https://canerak.com)
