# Cone Setter

Lay out an Ultimate Frisbee field with just your phone. You walk the field and the app tells you where each cone goes.

Supported fields: USA Ultimate (club and college), WFDF grass, UFA, WFDF Beach 5v5, USA Ultimate 5v5, plus a custom size. Each can be set up with 4 cones (corners), 8 cones (+ goal lines) or 10 cones (+ brick marks).

- **Up to 4 fields side by side** (leagues, hat tournaments), with a 3, 5 or 10 yd/m gap. Cones on later fields are labeled 2A, 2B, and so on.
- **Your fields:** finished layouts are saved on the phone. Open one to see it, share its location (a maps link plus the size and direction), or **Set up here again**, which points you to last time's corner A and direction.

## How it works

- **Positioning:** a Kalman filter (`src/core/kalman.ts`) combines GPS position, GPS Doppler velocity and IMU "standing still" detection. Its state includes the slowly wandering GPS error, so cones placed a few minutes apart share most of that error and the field's *shape* comes out better than any single GPS fix.
- **Placed cones are cloned into the filter state.** The filter therefore knows how uncertain each cone is relative to you and to corners A/B, so the "good enough" check reflects real uncertainty.
- **Drift checks:** the walking order returns to cones A and B. Standing at a cone you already placed is a direct measurement that corrects drift for everything correlated with it, including earlier cones. The report then suggests which cones to move.
- **Several fields:** every field uses field 1's A–B line, so they come out parallel with the right gaps. Walking each extra field includes quick drift checks at the previous field's cones, just across the gap. The report judges each extra field on its own shape. A field a fraction of a degree off parallel plays the same, so the app doesn't ask you to move every cone to fix that.
- **No compass:** the field direction comes from the line between corner A and corner B (~100 m apart). Close-range directions are given in field terms ("toward the B end", "toward the C–D sideline").

## Project layout

```
src/core/            Pure TypeScript (no React Native): runs in the app and in Node
  kalman.ts          Layout filter (position, velocity, GPS bias + cone clones)
  tracker.ts         Time-ordered sensor processing (shared by app, logger, replay)
  session.ts         Steps, guidance, snapshots
  field.ts           Field frame from A/B, uncertainty propagation, direction text
  templates.ts       Rulesets and cone positions
  report.ts          End-of-layout check, per-field grades, adjustment suggestions
  saved.ts           Saved fields: build, redraw, share text, set-up-again plan
  log.ts, replay.ts  Sensor log format, replay, truth fitting
  sim/               Simulated phone + simulated person (tests and demo mode)
src/sensors/         Device (native module) and demo sensor sources, permissions
src/state/           Session controller, setup store, saved fields (fields.json)
src/app/             Screens (Expo Router)
src/ui/              Field diagram, close-up view, map, UI kit
modules/field-sensors/  Native module: Swift (iOS) + Kotlin (Android)
tools/replay.ts      Replay recorded logs and print accuracy
```

## Running

Requires a development build: Expo Go doesn't include the native sensor module.

```bash
npm install
npx expo run:android            # or: npx expo run:ios  (needs macOS + Xcode)
```

**Android satellite map (optional):** set a Google Maps API key when building. The Maps SDK for mobile is free.

```bash
GOOGLE_MAPS_API_KEY=your-key npx expo run:android
```

Without a key, the app works normally and only the map view is hidden on Android. iOS uses Apple Maps, which needs no key.

**Try it without walking:** choose **Try the demo** on the home screen. A simulated player walks a field with simulated GPS error. Tap the DEMO badge to change the speed (1×/4×/10×).

## Tests and tools

```bash
npm test             # unit + simulation tests (Node)
npm run typecheck
npm run replay -- path/to/log.jsonl [--truth truth.json] [--param biasTau=60]
npm run replay -- --simulate --seed 3 --out sim.jsonl   # make a log from the simulator
```

## Measuring real accuracy (Phase 0)

The filter's tuning (`DEFAULT_PARAMS` in `src/core/kalman.ts`) is a best guess. To measure real phones:

1. Find a painted field with known dimensions, e.g. a soccer field. Write the surveyed positions of the corners and line intersections into `truth.json`: `{ "points": { "P1": [0, 0], "P2": [64, 0], ... } }`.
2. In the app, open **Sensor test**, start recording, walk to each point, hold still and tap **Mark** with that point's label. Reuse labels when revisiting a point.
3. Share the log, then run `npm run replay -- log.jsonl --truth truth.json`. It prints the shape error for the filter and for plain GPS averaging.
4. Try different settings with `--param` (for example `biasTau`, `biasSigma`, `accelPsd`, `velInflate`) to tune.

Every layout session also writes a log, which you can share from the report screen. Logs stay on the phone unless shared. On Android they include raw GNSS measurements for future precision work.

## Known limitations

- Accuracy hasn't been measured on real phones yet. In simulation, typical cone error is about 1 m RMS versus about 2.5 m when trusting each GPS fix. The simulator's error model is an assumption, so real-world numbers come from Phase 0.
- The iOS native code hasn't been compiled. It was written without a Mac.
- The app doesn't run in the background: keep it open during layout (the screen stays awake).
- In simulation, extra fields come out the right shape (about 0.6–1.4 m RMS per field, the same as field 1). Each is rotated and shifted as a whole by up to about 1–2 m relative to field 1, from the uncertainty in the A–B direction.
- Screen readers: when TalkBack or VoiceOver is on, spoken directions go through the screen reader rather than a second voice. The live field drawing isn't described in detail.
- Brick-mark distances follow the current USA Ultimate, WFDF and UFA rules as published; check them against your league's rules.

## License

MIT. See [LICENSE](LICENSE).
