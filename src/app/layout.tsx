import { useKeepAwake } from 'expo-keep-awake';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { describeHeading, describeOffset } from '../core/field';
import { bearingOf } from '../core/geo';
import { compass, type LatLon } from '../core/plan';
import type { Guidance, Snapshot } from '../core/session';
import type { UnitSystem } from '../core/types';
import { formatDistance } from '../core/units';
import { layoutController, layoutStore } from '../state/layout';
import type { Setup } from '../state/setup';
import { useStore } from '../state/store';
import { CloseUp } from '../ui/CloseUp';
import { FieldDiagram } from '../ui/FieldDiagram';
import { FieldMap, mapsAvailable } from '../ui/FieldMap';
import { Button, Pill, T } from '../ui/kit';
import { type Theme, useTheme } from '../ui/theme';

interface Copy {
  title: string;
  big?: string;
  lines: string[];
  primary?: { title: string; onPress: () => void; highlight: boolean };
  progress?: number;
}

/** Placing A far from the planned corner moves the whole field: check first. */
function placeAFar(distance: string) {
  Alert.alert(
    'Place cone A here?',
    `You’re about ${distance} from the planned corner. The whole field will move over by that much, keeping its direction.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Place A here', onPress: () => layoutController.place() },
    ],
  );
}

function copyFor(snap: Snapshot, setup: Setup, units: UnitSystem): Copy {
  const step = snap.step;
  const g = snap.guidance;
  const d = (m: number) => formatDistance(m, units);
  if (!step) return { title: 'All cones placed', lines: ['Checking the field…'] };
  if (step.kind === 'anchor') {
    const toStart = g?.kind === 'anchor' ? g.toStart : null;
    // "At the corner" means within what GPS can tell apart.
    const near = !toStart || toStart.distance <= Math.max(4, snap.gps.hAcc ?? 0);
    if (g?.kind === 'anchor' && toStart && !near && g.waitingFor !== 'gps') {
      return {
        title: 'Walk to the nearest corner',
        big: d(toStart.distance),
        lines: [
          mapsAvailable()
            ? `Head ${compass(bearingOf(toStart.offsetEN))}, to the orange A on the map.`
            : `Head ${compass(bearingOf(toStart.offsetEN))}.`,
          'That corner becomes cone A. The field keeps the direction you planned.',
        ],
        primary: g.ready
          ? { title: 'Place cone A here anyway', onPress: () => placeAFar(d(toStart.distance)), highlight: false }
          : undefined,
      };
    }
    const lines: string[] = toStart ? ['You’re at the planned corner.'] : [];
    if (!g || g.kind !== 'anchor') return { title: 'Starting GPS…', lines };
    if (g.waitingFor === 'gps')
      return { title: 'Waiting for GPS…', lines: [...lines, 'Stand in the open with a clear view of the sky.'] };
    if (g.waitingFor === 'accuracy')
      return {
        title: 'Waiting for a better GPS fix…',
        big: snap.gps.hAcc != null ? `±${d(snap.gps.hAcc)}` : undefined,
        lines: [...lines, 'This usually takes under a minute outdoors.'],
      };
    if (g.waitingFor === 'still')
      return {
        title: 'Stand at corner A and hold still',
        lines: [...lines, 'Hold the phone at waist height, where the cone will go.'],
        progress: g.holdProgress,
      };
    return {
      title: 'Put cone A right below your phone',
      lines: [...lines, 'This is the starting corner. Everything else is measured from here.'],
      primary: { title: 'Place cone A', onPress: () => layoutController.place(), highlight: true },
    };
  }
  if (g?.kind === 'direction') {
    const primary = {
      title: `Place cone ${g.coneId}`,
      onPress: () => layoutController.place(),
      highlight: g.good,
    };
    if (g.good)
      return { title: `Stop! Cone ${g.coneId} goes right below your phone`, big: '✓', lines: [], primary };
    if (!g.close)
      return {
        title: `Walk along the sideline to corner ${g.coneId}`,
        big: d(g.remaining),
        lines: [
          'Walk straight in the direction you want the sideline to go.',
          'Stop when the app tells you to.',
        ],
        primary,
      };
    return {
      title: g.remaining > 0 ? `Walk ${d(g.remaining)} farther` : `Step back ${d(-g.remaining)}`,
      big: d(Math.abs(g.remaining)),
      lines: ['Keep walking straight along the sideline.'],
      primary,
    };
  }
  if (g?.kind === 'place') {
    const verb = step.adjust ? 'Move' : 'Place';
    const primary = { title: `${verb} cone ${g.coneId}`, onPress: () => layoutController.place(), highlight: g.good };
    const desc = g.offsetField ? describeOffset(g.offsetField, units) : [];
    const heading = g.offsetField ? describeHeading(g.offsetField) : '';
    if (g.good)
      return {
        title: step.adjust ? `Move cone ${g.coneId} to right below your phone` : `Cone ${g.coneId} goes right below your phone`,
        big: '✓',
        lines: [],
        primary,
      };
    return {
      title: step.adjust ? `Walk to cone ${g.coneId}'s new spot` : `Walk to cone ${g.coneId}`,
      big: d(g.distance),
      lines: g.close ? ['Move:', ...desc] : heading ? [`Head ${heading}.`] : [],
      primary,
    };
  }
  if (g?.kind === 'revisit') {
    return {
      title: `Walk back to cone ${g.coneId}`,
      big: g.close ? undefined : `~${d(g.distance)}`,
      lines: [
        `Hold your phone right above cone ${g.coneId}, hold still, then tap the button.`,
        'This lets the app measure and correct its drift.',
      ],
      primary: { title: `I'm at cone ${g.coneId}`, onPress: () => layoutController.revisit(), highlight: true },
    };
  }
  return { title: 'Getting ready…', lines: [] };
}

function StatusRow({ snap, t, demo }: { snap: Snapshot | null; t: Theme; demo: boolean }) {
  const st = useStore(layoutStore);
  const acc = snap?.gps.hAcc;
  const accColor = acc == null ? t.textMuted : acc <= 5 ? t.good : acc <= 10 ? t.warn : t.bad;
  const units = st.setup?.units ?? 'metric';
  return (
    <View style={styles.status}>
      <Pill text={acc == null ? 'GPS …' : `GPS ±${formatDistance(acc, units)}`} color={accColor} />
      {st.gnss?.dualFrequency != null && (
        <Pill text={st.gnss.dualFrequency ? 'Dual-freq' : 'Single-freq'} color={st.gnss.dualFrequency ? t.good : t.textMuted} />
      )}
      {snap && snap.stillFor > 0 && <Pill text="Still" color={t.good} />}
      {demo && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Demo speed"
          onPress={() => layoutController.setDemoSpeed(st.demoSpeed === 1 ? 4 : st.demoSpeed === 4 ? 10 : 1)}>
          <Pill text={`DEMO ${st.demoSpeed}×`} color={t.accent} />
        </Pressable>
      )}
      <View style={{ flex: 1 }} />
      {snap && (
        <T muted size={13}>
          Step {Math.min(snap.stepIndex + 1, snap.stepCount)}/{snap.stepCount}
        </T>
      )}
    </View>
  );
}

export default function LayoutScreen() {
  useKeepAwake();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const st = useStore(layoutStore);
  const [view, setView] = useState<'field' | 'map'>(st.setup?.plan && mapsAvailable() ? 'map' : 'field');
  const [picking, setPicking] = useState(false);
  const [pin, setPin] = useState<LatLon | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [voice, setVoice] = useState(st.setup?.voice ?? true);
  const snap = st.snapshot;
  const setup = st.setup;

  useEffect(() => {
    if (snap?.done && snap.pendingActions === 0) router.replace('/report');
  }, [snap?.done, snap?.pendingActions]);

  // Switch to the field view once the field has a direction (A placed with
  // a plan, B placed without). Adjusting state during render, per React's
  // guidance, not in an effect.
  const hasFrame = !!snap?.viewFrame;
  const [hadFrame, setHadFrame] = useState(hasFrame);
  if (hasFrame !== hadFrame) {
    setHadFrame(hasFrame);
    if (hasFrame) setView('field');
  }

  const quit = () => {
    Alert.alert('Stop setting up?', 'Cones placed so far stay where they are, but the app forgets them.', [
      { text: 'Keep going', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: async () => {
          await layoutController.stop();
          layoutController.reset();
          router.dismissTo('/');
        },
      },
    ]);
  };

  const header = (
    <Stack.Screen
      options={{
        headerLeft: () => <Button title="Quit" kind="ghost" onPress={quit} style={{ minHeight: 36, paddingHorizontal: 12 }} />,
        headerRight: () => (
          <Button
            title={voice ? '🔊' : '🔇'}
            label={voice ? 'Voice directions on. Tap to mute.' : 'Voice directions off. Tap to turn on.'}
            kind="ghost"
            onPress={() => {
              layoutController.setVoice(!voice);
              setVoice(!voice);
            }}
            style={{ minHeight: 36, paddingHorizontal: 10 }}
          />
        ),
      }}
    />
  );

  if (st.status === 'error' || !setup) {
    return (
      <View style={[styles.center, { padding: 24 }]}>
        {header}
        <T size={20} weight="700" center>
          Couldn’t start
        </T>
        <T muted center>
          {st.error ?? 'Go back and start a new field.'}
        </T>
        {setup && <Button title="Try again" onPress={() => layoutController.start(setup)} />}
        <Button title="Back" kind="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  const units = setup.units;
  const copy = snap ? copyFor(snap, setup, units) : { title: 'Starting sensors…', lines: [] as string[] };
  const g = snap?.guidance ?? null;
  const showClose = !!g && g.kind !== 'anchor' && g.close && view === 'field';
  const side = snap?.side ?? setup.side;
  const canLandmark = !!setup.plan && snap?.step?.kind === 'anchor' && !!snap.you && mapsAvailable();
  const pending = (snap?.pendingActions ?? 0) > 0;

  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom + 8 }}>
      {header}
      <StatusRow snap={snap} t={t} demo={st.demo} />
      {st.warning && (
        <View style={[styles.warn, { backgroundColor: t.warn }]}>
          <T size={13} style={{ color: '#fff' }}>
            {st.warning}
          </T>
        </View>
      )}

      <View style={{ flex: 1 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {view === 'map' ? (
          <FieldMap
            snapshot={snap}
            template={setup.template}
            plan={snap?.start || snap?.frame ? null : setup.plan}
            highlight={snap?.step?.coneId ?? null}
            pin={snap?.landmark ? pin : null}
            onPress={
              picking
                ? (p) => {
                    layoutController.landmark(p);
                    setPin(p);
                    setPicking(false);
                  }
                : undefined
            }
          />
        ) : box.w > 0 ? (
          showClose ? (
            <View style={styles.center}>
              <CloseUp guidance={g as Guidance} side={side} units={units} size={Math.min(box.w - 24, box.h - 8)} />
            </View>
          ) : (
            <FieldDiagram
              snapshot={snap}
              template={setup.template}
              side={side}
              width={box.w}
              height={box.h}
            />
          )
        ) : null}
        {picking && view === 'map' && (
          <View style={[styles.banner, { backgroundColor: t.surface, borderColor: t.accent }]}>
            <T size={14} weight="700">
              Stand on something you can see in the photo, like a goalpost or a painted line corner. Then tap that spot
              on the map.
            </T>
            <Button title="Cancel" kind="ghost" onPress={() => setPicking(false)} style={{ minHeight: 34 }} />
          </View>
        )}
        {mapsAvailable() && !picking && (
          <View style={styles.toggle}>
            <Button
              title={view === 'map' ? 'Field' : 'Map'}
              kind="secondary"
              onPress={() => setView(view === 'map' ? 'field' : 'map')}
              style={{ minHeight: 38 }}
            />
          </View>
        )}
      </View>

      <View style={[styles.panel, { backgroundColor: t.surface, borderColor: t.border }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T size={19} weight="800">
              {copy.title}
            </T>
          </View>
          {copy.big && (
            <T size={34} weight="800" style={{ color: copy.big === '✓' ? t.good : t.text, fontVariant: ['tabular-nums'] }}>
              {copy.big}
            </T>
          )}
        </View>
        {copy.lines.map((l, i) => (
          <T key={i} muted={i > 0 || copy.lines[0] !== 'Move:'} size={16} weight={copy.lines[0] === 'Move:' && i > 0 ? '700' : undefined}>
            {l}
          </T>
        ))}
        {canLandmark &&
          (snap?.landmark ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <T muted size={13} style={{ flex: 1 }}>
                Plan moved {formatDistance(Math.hypot(snap.landmark[0], snap.landmark[1]), units)} to match your
                landmark.
              </T>
              <Button
                title="Undo"
                kind="ghost"
                style={{ minHeight: 34, paddingHorizontal: 12 }}
                onPress={() => {
                  layoutController.landmark(null);
                  setPin(null);
                }}
              />
            </View>
          ) : (
            <Button
              title="Line up on a landmark (optional)"
              kind="ghost"
              disabled={picking}
              onPress={() => {
                setView('map');
                setPicking(true);
              }}
            />
          ))}
        {copy.progress != null && (
          <View style={[styles.bar, { backgroundColor: t.surfaceAlt }]}>
            <View style={{ width: `${Math.round(copy.progress * 100)}%`, height: '100%', backgroundColor: t.good, borderRadius: 6 }} />
          </View>
        )}
        {g && g.kind !== 'anchor' && (
          <T muted size={13}>
            Uncertainty about ±{formatDistance(g.sigma, units)}
            {snap && snap.stillFor === 0 && g.close ? ' · hold still for a better reading' : ''}
          </T>
        )}
        {copy.primary && (
          <Button
            title={pending ? 'Saving…' : copy.primary.title}
            big
            kind={copy.primary.highlight ? 'primary' : 'secondary'}
            onPress={copy.primary.onPress}
            disabled={pending}
          />
        )}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button title="Undo" kind="ghost" style={{ flex: 1 }} disabled={!snap?.canUndo || pending} onPress={() => layoutController.undo()} />
          <Button
            title={snap?.step?.kind === 'revisit' ? 'Skip check' : 'Skip cone'}
            kind="ghost"
            style={{ flex: 1 }}
            disabled={!snap?.canSkip || pending}
            onPress={() => layoutController.skip()}
          />
          <Button
            title="Finish"
            kind="ghost"
            style={{ flex: 1 }}
            disabled={!snap?.frame || pending}
            onPress={() =>
              Alert.alert('Finish now?', 'Remaining cones will be left out of the check.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Finish', onPress: () => layoutController.finish() },
              ])
            }
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, flexWrap: 'wrap' },
  warn: { marginHorizontal: 12, borderRadius: 8, padding: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  toggle: { position: 'absolute', right: 12, top: 8 },
  banner: { position: 'absolute', left: 12, right: 12, top: 8, borderRadius: 12, borderWidth: 2, padding: 10, gap: 6 },
  panel: { marginHorizontal: 12, borderRadius: 18, borderWidth: 1, padding: 14, gap: 8 },
  bar: { height: 12, borderRadius: 6, overflow: 'hidden' },
});
