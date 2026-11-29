import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, Polygon, Polyline } from 'react-native-maps';

import { bearingOf, LocalFrame, unitFromBearing } from '../core/geo';
import {
  compass,
  type FieldPlan,
  type LatLon,
  planCorners,
  planStart,
  shiftPlan,
  startToLatLon,
  sunNote,
} from '../core/plan';
import { defaultFieldName, toSavedPlan } from '../core/saved';
import { formatDimension } from '../core/units';
import { layoutController } from '../state/layout';
import { newId, savedStore, upsertSaved } from '../state/saved';
import { setupStore } from '../state/setup';
import { useStore } from '../state/store';
import { mapsAvailable, SATELLITE, toLatLng } from '../ui/FieldMap';
import { Button, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

/** Space to keep clear around the field, m. GPS and satellite photos can each be off by a few meters. */
const MARGIN = 4;

function nextHour(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

const norm = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * Place the field on a satellite map: tap to put it somewhere, drag the
 * handles, nudge, or line it up with something straight in the photo. Then
 * start setting up (or save the plan for later). On the grass, the corner
 * nearest to you becomes corner A and the field keeps this direction.
 */
export default function PlanScreen() {
  const t = useTheme();
  const setup = useStore(setupStore);
  const { template } = setup;
  const L = template.length;
  const [plan, setPlan] = useState<FieldPlan | null>(setup.plan);
  const [mode, setMode] = useState<'move' | 'align'>('move');
  const [alignPts, setAlignPts] = useState<LatLon[]>([]);
  const [when, setWhen] = useState(nextHour);
  const [message, setMessage] = useState<string | null>(null);
  const mapRef = useRef<MapView>(null);
  const centered = useRef(!!setup.plan);
  const lastYou = useRef<LatLon | null>(null);

  const update = (fn: (p: FieldPlan) => FieldPlan) => {
    setPlan((p) => (p ? fn(p) : p));
    setMessage(null);
  };

  const onPress = (p: LatLon) => {
    if (mode === 'align') {
      const pts = [...alignPts, p];
      if (pts.length < 2) {
        setAlignPts(pts);
        return;
      }
      const en = new LocalFrame(pts[0].lat, pts[0].lon).toEN(pts[1].lat, pts[1].lon);
      if (Math.hypot(en[0], en[1]) > 3) update((pl) => ({ ...pl, bearing: bearingOf(en) }));
      setAlignPts([]);
      setMode('move');
      return;
    }
    setPlan((pl) => ({ center: p, bearing: pl?.bearing ?? 0 }));
    setMessage(null);
  };

  const goToMe = () => {
    const me = lastYou.current;
    if (!me) return;
    mapRef.current?.animateToRegion(
      { latitude: me.lat, longitude: me.lon, latitudeDelta: 0.003, longitudeDelta: 0.003 },
      300,
    );
  };

  const start = () => {
    if (!plan) return;
    setupStore.set((s) => ({ ...s, plan }));
    layoutController.start(setupStore.get());
    router.push('/layout');
  };

  const save = async () => {
    if (!plan) return;
    const prev = setup.sourceId
      ? savedStore.get().fields.find((f) => f.id === setup.sourceId && f.status === 'planned')
      : undefined;
    const id = prev?.id ?? newId();
    const now = new Date();
    await upsertSaved(
      toSavedPlan(plan, setup, {
        id,
        name: prev?.name ?? `Plan · ${defaultFieldName(template, now)}`,
        savedAt: prev ? new Date(prev.savedAt) : now,
      }),
    );
    setupStore.set((s) => ({ ...s, plan, sourceId: id }));
    setMessage('Saved to Your fields. Open it from the home screen when you get to the field.');
  };

  if (!mapsAvailable()) {
    return (
      <View style={[styles.center, { padding: 24 }]}>
        <T center>
          Placing the field on a map needs a Google Maps API key on Android (see README). You can still set up from
          where you’re standing.
        </T>
        <Button title="Back" onPress={() => router.back()} />
      </View>
    );
  }

  // ---- geometry to draw ----
  const outline = plan ? planCorners(plan, template).map(toLatLng) : null;
  const margin = plan
    ? planCorners(plan, { ...template, length: L + 2 * MARGIN, width: template.width + 2 * MARGIN }).map(toLatLng)
    : null;
  const s0 = plan ? planStart(plan, template, 0) : null;
  const goalLines =
    s0 && template.endZone > 0
      ? [template.endZone, L - template.endZone].map((x) => [
          toLatLng(startToLatLon(s0, x, 0)),
          toLatLng(startToLatLon(s0, x, template.width)),
        ])
      : [];
  const around = (d: number, deg: number) => {
    const u = unitFromBearing(deg);
    return new LocalFrame(plan!.center.lat, plan!.center.lon).toLatLon(u[0] * d, u[1] * d);
  };
  const rotHandle = plan ? around(L / 2 + 12, plan.bearing) : null;
  const sun = plan ? sunNote(plan, when) : null;
  const sunEnd = plan && sun && sun.altitude > 0 ? around(L / 2 + 30, sun.azimuth) : null;
  const timeText = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const sunText = !sun
    ? null
    : sun.note === 'down'
      ? `Sun is down at ${timeText}.`
      : sun.note === 'down-field'
        ? `At ${timeText} the sun is low in the ${compass(sun.azimuth)}, straight down the field. One end zone will face into it.`
        : sun.note === 'across'
          ? `At ${timeText} the sun is low in the ${compass(sun.azimuth)}, across the field. Sidelines will squint, end zones won’t.`
          : `At ${timeText} the sun is high (${Math.round(sun.altitude)}°). No glare problem.`;

  const hint = !plan
    ? 'Find your field on the map, then tap where it should go.'
    : mode === 'align'
      ? alignPts.length === 0
        ? 'Tap a point on something straight in the photo: a painted line, path, or fence.'
        : 'Now tap a second point farther along the same line.'
      : 'Tap to move the field. Press and hold ✥ to drag it or ⟳ to turn it.';

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          mapType={SATELLITE}
          showsUserLocation
          showsMyLocationButton={false}
          toolbarEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
          initialRegion={
            setup.plan
              ? {
                  latitude: setup.plan.center.lat,
                  longitude: setup.plan.center.lon,
                  latitudeDelta: 0.003,
                  longitudeDelta: 0.003,
                }
              : undefined
          }
          onUserLocationChange={(e) => {
            const c = e.nativeEvent.coordinate;
            if (!c) return;
            lastYou.current = { lat: c.latitude, lon: c.longitude };
            if (!centered.current) {
              centered.current = true;
              goToMe();
            }
          }}
          onPress={(e) => onPress({ lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude })}>
          {margin && (
            <Polyline
              coordinates={[...margin, margin[0]]}
              strokeColor="rgba(255,255,255,0.8)"
              strokeWidth={1.5}
              lineDashPattern={[6, 6]}
            />
          )}
          {outline && <Polygon coordinates={outline} strokeColor="#fff" strokeWidth={2} fillColor="rgba(46,139,71,0.4)" />}
          {goalLines.map((g, i) => (
            <Polyline key={i} coordinates={g} strokeColor="#fff" strokeWidth={1.5} />
          ))}
          {sunEnd && plan && (
            <>
              <Polyline
                coordinates={[toLatLng(plan.center), toLatLng(sunEnd)]}
                strokeColor="#FFD54A"
                strokeWidth={3}
                lineDashPattern={[2, 6]}
              />
              <Marker coordinate={toLatLng(sunEnd)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
                <T size={22}>☀️</T>
              </Marker>
            </>
          )}
          {plan && (
            <Marker
              coordinate={toLatLng(plan.center)}
              anchor={{ x: 0.5, y: 0.5 }}
              draggable
              onDrag={(e) => update((p) => ({ ...p, center: { lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude } }))}
              onDragEnd={(e) => update((p) => ({ ...p, center: { lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude } }))}>
              <View style={[styles.handle, { backgroundColor: t.surface, borderColor: t.accent }]}>
                <T size={18} weight="800">
                  ✥
                </T>
              </View>
            </Marker>
          )}
          {plan && rotHandle && (
            <Marker
              coordinate={toLatLng(rotHandle)}
              anchor={{ x: 0.5, y: 0.5 }}
              draggable
              onDrag={(e) => {
                const c = e.nativeEvent.coordinate;
                update((p) => {
                  const en = new LocalFrame(p.center.lat, p.center.lon).toEN(c.latitude, c.longitude);
                  return Math.hypot(en[0], en[1]) > 3 ? { ...p, bearing: bearingOf(en) } : p;
                });
              }}>
              <View style={[styles.handle, { backgroundColor: t.surface, borderColor: t.accent }]}>
                <T size={18} weight="800">
                  ⟳
                </T>
              </View>
            </Marker>
          )}
          {alignPts.map((p, i) => (
            <Marker key={i} coordinate={toLatLng(p)} pinColor="gold" tracksViewChanges={false} />
          ))}
        </MapView>
        <View style={styles.mapButtons}>
          <Button title="◎ Me" kind="secondary" label="Show my location" onPress={goToMe} style={styles.small} />
        </View>
      </View>

      <View style={[styles.panel, { backgroundColor: t.surface, borderColor: t.border }]}>
        <T size={15} weight="700">
          {hint}
        </T>
        {plan && (
          <>
            <View style={styles.row}>
              <Button title="◀" label="Move west 1 meter" kind="secondary" style={styles.nudge} onPress={() => update((p) => shiftPlan(p, [-1, 0]))} />
              <Button title="▲" label="Move north 1 meter" kind="secondary" style={styles.nudge} onPress={() => update((p) => shiftPlan(p, [0, 1]))} />
              <Button title="▼" label="Move south 1 meter" kind="secondary" style={styles.nudge} onPress={() => update((p) => shiftPlan(p, [0, -1]))} />
              <Button title="▶" label="Move east 1 meter" kind="secondary" style={styles.nudge} onPress={() => update((p) => shiftPlan(p, [1, 0]))} />
              <Button title="⟲" label="Turn 1 degree counterclockwise" kind="secondary" style={styles.nudge} onPress={() => update((p) => ({ ...p, bearing: norm(p.bearing - 1) }))} />
              <Button title="⟳" label="Turn 1 degree clockwise" kind="secondary" style={styles.nudge} onPress={() => update((p) => ({ ...p, bearing: norm(p.bearing + 1) }))} />
            </View>
            <View style={styles.row}>
              <Button
                title={mode === 'align' ? 'Cancel aligning' : 'Align to a line'}
                kind={mode === 'align' ? 'primary' : 'ghost'}
                style={{ flex: 2 }}
                onPress={() => {
                  setAlignPts([]);
                  setMode(mode === 'align' ? 'move' : 'align');
                }}
              />
              <Button title="Turn 90°" kind="ghost" style={{ flex: 1 }} onPress={() => update((p) => ({ ...p, bearing: norm(p.bearing + 90) }))} />
            </View>
            <View style={styles.row}>
              <T size={13} muted style={{ flex: 1 }}>
                {sunText}
              </T>
              <Button title="−1h" label="Sun one hour earlier" kind="ghost" style={styles.small} onPress={() => setWhen(new Date(when.getTime() - 3600e3))} />
              <Button title="+1h" label="Sun one hour later" kind="ghost" style={styles.small} onPress={() => setWhen(new Date(when.getTime() + 3600e3))} />
            </View>
            <T size={12} muted>
              {template.name}, {formatDimension(L, setup.units)} × {formatDimension(template.width, setup.units)}. On the
              grass the field can land a few meters from this spot; the dashed line is a{' '}
              {formatDimension(MARGIN, setup.units)} margin.
            </T>
          </>
        )}
        {message && (
          <T size={13} weight="700" style={{ color: t.good }}>
            {message}
          </T>
        )}
        <View style={styles.row}>
          <Button title="Save plan" kind="secondary" style={{ flex: 1 }} disabled={!plan} onPress={save} />
          <Button title={setup.demo ? 'Start demo' : 'Start setting up'} style={{ flex: 2 }} disabled={!plan} onPress={start} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  panel: { borderTopWidth: 1, padding: 12, gap: 8 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  nudge: { flex: 1, paddingHorizontal: 0, minHeight: 40 },
  small: { minHeight: 34, paddingHorizontal: 10 },
  mapButtons: { position: 'absolute', right: 10, top: 10 },
  handle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
