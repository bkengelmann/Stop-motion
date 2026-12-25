# Nudge

Stop motion on your phone. Move something a little, take a frame, repeat, then turn the frames into a video.

Open it on your phone in Safari and use Share > Add to Home Screen so it runs full screen.

## What it does
- **Take frames** by tapping the picture, the big shutter button, or a Bluetooth remote (Enter, Space, Page Down or right arrow). Page Up, up or left arrow plays the film.
- **Onion skin**: a see-through copy of the last frame (or last two) over the live camera, so each move lines up.
- **Playback** any time, 5 to 24 frames per second, with a back-and-forth option.
- **Fix frames**: tap a thumbnail to pick it, then Move, Copy or Delete. New frames go right after the picked one. Undo goes back step by step.
- **Timer**: takes a frame every 1, 2, 3, 5 or 10 seconds so your hands stay free.
- **Locked camera**: focus, light and colour are locked where the browser allows it (Android Chrome). iPhone Safari doesn't allow it, so the video maker can smooth out flicker instead.
- **Make a video**: MP4 on iPhone (WebM on some other browsers), with a title card, a held last frame, and music: two built-in tunes (Tiptoe, Romp) or your own song from the Files app. Save or share it straight to Photos.
- **Save frames as photos** in a .zip, for editing elsewhere.
- Everything stays on your phone (IndexedDB). Nothing is uploaded.

## iPhone and Bluetooth remotes
Cheap camera shutter remotes send "volume up", and Safari doesn't let web pages see the volume buttons. Use the remote's Android button (it sends Enter), or a presentation clicker / page turner.

## Files
- `index.html`, `style.css`, `app.js`: the app (no build step, no libraries)
- `sw.js`, `manifest.webmanifest`: offline use and home screen install
- `icons/`: app icon (film frame walker, `logo.svg`), wordmark (`wordmark.svg`) and their PNG sizes
- `tools/logo-options/`: the three logo directions that were compared; `tools/logo_scene.py` and `tools/logo_mannequin.py` are the Blender scenes for the earlier clay and mannequin versions
- `tests/e2e.js`: a full play-through in Chromium with a fake camera
