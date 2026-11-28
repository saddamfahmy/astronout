# Animation authoring workflow

- For the rocket hatch and astronaut exit, edit `animations/rocket-exit.json`; its generated Theatre keyframes are not the source of truth.
- Store astronaut exit poses relative to the rocket root in meters, with Euler rotations in radians. Do not add per-frame position or rotation drift in `editor.js`.
- After changing this animation config, run `npm.cmd run generate:rocket-exit` followed by `npm.cmd run check:rocket-exit` in Windows PowerShell (`npm run` elsewhere).
- The generator replaces only its marked tracks and explicitly listed legacy keys. It stops on collisions with unowned keyframes; preserve those keys and resolve the conflict deliberately rather than deleting them.
- Validate the changed animation in the editor at the affected key times. Avoid rechecking unrelated timeline sections.

## Audio authoring workflow

- Add original 8-bit/chiptune sound cues to `animations/sound-cues.json`; cues use the editor's 30 fps frame numbers.
- Use `audio/chiptune-sfx.js`, the free browser Web Audio API synthesizer. Keep sound synchronized with timeline events and use the animated object as the cue source.
- The engine handles fades, distance attenuation, camera-relative HRTF panning, and a gentle focus fade as the camera turns away. Add a supported cue type such as `jump` or `land`; add an original synth preset before introducing a new type.
- Do not use copied Mario melodies or sound samples. Keep new effects clean and restrained; verify them with the audio toggle in the editor.
- The bottom audio timeline is driven by the same JSON: event cues need a `durationFrames` value so they can be laid out and previewed accurately. Short cues are clickable markers; long cues and continuous layers are bars that play only while the pointer is held.
- Audio items are assigned to the first row whose previous interval has ended; keep intervals half-open so a cue starting at an existing item's end can reuse that row. Keep this rule covered by `npm.cmd run test:audio`.
- Keep audio preview pointer events isolated from timeline scrubbing: short cues play once on click, and held previews stop on pointer release, cancellation, or lost capture.
- The detached timeline (`timeline.html`) is a remote control for the open editor, not a second Theatre.js project. Keep the editor as the single state owner and send remote edits as validated timeline commands through `/api/timeline-sync`.
- LAN access uses a process-random token in the shared URL. The server binds to network interfaces but restricts non-local requests to the detached timeline page, its runtime assets, and token-authenticated synchronization. Share the URL only on a trusted network.
