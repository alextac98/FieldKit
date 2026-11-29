# Cone Setter

Lay out an Ultimate Frisbee field with just your phone. Place the field on a satellite map, then walk it while the app tells you where each cone goes.

Supported fields: USA Ultimate (club and college), WFDF grass, UFA, WFDF Beach 5v5, USA Ultimate 5v5, plus a custom size. Each can be set up with 4 cones (corners), 8 cones (+ goal lines) or 10 cones (+ brick marks).

- **Plan on the map first.** Tap to put the field down, drag or nudge it, turn it, or **align it** with something straight in the satellite photo (a painted line, a path). A dashed margin shows how far the real field may land from the drawing, and the sun's position at game time warns you when a low sun shines straight into an end zone.
- **On the grass,** the plan corner nearest to you becomes corner A, so you never have to walk across the field to start. The field keeps the planned direction: corner B gets a real target. Optionally **line up on a landmark** (stand on a goalpost, tap it on the map) to correct satellite-photo and GPS offsets before you start.
- **Your fields:** saved plans and finished layouts stay on the phone. Share a location (a maps link plus size and direction), or open one in the planner to set it up (again).
- **No map?** "Start where I'm standing" still works: put down A where you are and walk the sideline in any direction.

## How it works

- **Positioning:** a Kalman filter (`src/core/kalman.ts`) combines GPS position, GPS Doppler velocity and IMU "standing still" detection. Its state includes the slowly wandering GPS error, so cones placed a few minutes apart share most of that error and the field's *shape* comes out better than any single GPS fix.
- **Placed cones are cloned into the filter state.** The filter therefore knows how uncertain each cone is relative to you and to corners A/B, so the "good enough" check reflects real uncertainty.
- **Drift checks:** the walking order returns to cones A and B. Standing at a cone you already placed is a direct measurement that corrects drift for everything correlated with it, including earlier cones. The report then suggests which cones to move.
- **Plans** (`src/core/plan.ts`) are a center plus a direction, with no corner labels. Any corner can be A because the field is symmetric. Corner A goes wherever you put it (usually within GPS error of the plan), and B is aimed along the planned direction from there: shape and angle carry over from the map, exact position doesn't.
- **No compass:** after B, the field direction comes from the line between corner A and corner B (~100 m apart). Close-range directions are given in field terms ("toward the B end", "toward the C–D sideline").

## Project layout

```
src/core/            Pure TypeScript (no React Native): runs in the app and in Node
  kalman.ts          Layout filter (position, velocity, GPS bias + cone clones)
  tracker.ts         Time-ordered sensor processing (shared by app, logger, replay)
  session.ts         Steps, guidance, snapshots
  field.ts           Field frame from A/B, uncertainty propagation, direction text
  templates.ts       Rulesets and cone positions
  plan.ts            Map plans: corners, nearest-corner labeling, sun position
  report.ts          End-of-layout check, grade, adjustment suggestions
  saved.ts           Saved plans and fields: build, redraw, share text, upgrades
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

**Android satellite map:** set a Google Maps API key when building. The Maps SDK for mobile is free.

```bash
GOOGLE_MAPS_API_KEY=your-key npx expo run:android
```

Without a key, Android builds can't show the map planner and fall back to "Start where I'm standing" (saved plans still guide you to the start corner). iOS uses Apple Maps, which needs no key.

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
- The field lands within GPS error of the plan, about 2 m typical and up to ~5 m in simulation. Satellite photos can be offset by a few meters more, which is what the landmark step is for. The direction matches the plan to under 1° in simulation.
- The map planner hasn't been tried on a device with a Maps key yet (the development emulator has none).
- One field at a time. Earlier versions could lay out several fields side by side; saved multi-field layouts keep their first field.
- Screen readers: when TalkBack or VoiceOver is on, spoken directions go through the screen reader rather than a second voice. The live field drawing isn't described in detail.
- Brick-mark distances follow the current USA Ultimate, WFDF and UFA rules as published; check them against your league's rules.

## License

MIT. See [LICENSE](LICENSE).
