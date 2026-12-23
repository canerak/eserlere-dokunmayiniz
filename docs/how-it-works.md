# How it works

## Finding the frames

- When the camera starts, the page finds each frame in the image by its own picture, so the camera can stand anywhere and the light can change. A frame is locked in place once two looks agree on where it is.
- A frame its picture cannot be found by, such as one on a side wall seen steeply or one behind reflecting glass, is placed on an outline traced on the wall instead: the outline that looks most like its picture, judged by tones and edges rather than colour, and only when no other outline or picture comes close.
- The search looks often at first, then less often, and stops after a minute; "Yeniden bul" starts it again.
- Frames still missing are looked for only while nobody is playing: each look holds the phone for a good part of a second.
- "Paketsiz dene" scans the wall for frames and uses the camera's own view of each as its picture, so any wall works with no preparation. The scan is not always right; a tap on an outline steps to the next one around it, or lets it go.

## Drawing on the wall

- The clip is warped onto the frame in perspective, matched to the room's light, and your hand and body stay in front of it.
- A clip may reach past its frame onto the wall. There, only what the clip puts on the wall is drawn, figure by figure and frame by frame; the real wall shows everywhere else.
- A picture without a clip still plays: a finger stirs ripples in it and it sounds notes. The ripples are made from the camera's own image of the picture, so nothing changes on screen until you reach for it.
- A frame can fire pixel shots at the others when it is touched: where a shot lands, that spot of the other picture breaks into blocks for a moment and comes back together, with a note in that frame's voice.

## The wall as one instrument

- While your finger pulls a clip, the clip's own sound is dragged along with it, forwards or backwards; touching plays it out. A clip without sound gets a stretched tone and a pop instead. Moving across a picture plays notes, and every frame plays from the same scale.
- The wall has one tempo (`src/ensemble.js`). A pop waits for the next sixteenth note, an eighth of a second at most, so pops across the wall keep one beat.
- When one frame pops, the others answer: a wave runs across the wall, nearer frames first, each on an eighth note, each rippling from the edge the wave came in by and sounding a note from the wall's scale.
- Every frame wakes the same way when a hand comes near, with a warm line round its edge and a ring at its target. A pop is marked by one ring going out. A clip coming to rest glows a moment and signs off with its frame's own note.

## The camera

- Once the frames are found and no hand has been in view for a moment, the app holds the camera's focus on the wall where the phone allows it, so a hand reaching in close to the camera does not pull the focus onto itself and soften the frames. With the focus it holds the exposure and the colour balance too, so the wall does not swing bright and yellow when an arm comes near the lens. "Bilgi" shows what is held.
- On an iPhone with several back lenses the app opens the plain back camera by its id. Asked only for "the back camera", the browser gives a virtual camera that hops to the wide-angle macro lens when a hand comes close, so the picture shifts a little and the focus goes with it.
- An iPhone does not let a web page hold its focus: "Bilgi" says so ("telefon uygulamadı") instead of claiming it.

## Recording and measuring

- The front camera's screen is a mirror; the recording is saved the right way round, with the app's sound.
- The hand skeleton and the frame lights are drawn into the picture itself, so a recording with them costs no more than one without.
- "Bilgi" shows what the app measures (frames per second, hands, which frames were found) in one line on screen; a tap on it shows the rest. The test colours, outlines and rings on every frame, show only while it is open. The text is never recorded; the test colours are, so close it before a recording.
- After a recording, "Ölçüm günlüğü" shares a small file beside the video: second by second, how fast the app ran, where its time went, which clips were showing, how each frame was found, and what the camera allows. It is for finding where a phone slows down.
