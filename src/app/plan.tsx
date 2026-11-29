import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Polygon, Polyline, type Region } from 'react-native-maps';

import { LocalFrame, unitFromBearing } from '../core/geo';
import { totalWidth } from '../core/templates';
import { setupStore } from '../state/setup';
import { useStore } from '../state/store';
import { planCorners } from '../ui/FieldMap';
import { Button, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

/**
 * Drag the map under a field outline to choose where the field goes and
 * which way it points. The plan only guides you to the starting corner and
 * suggests a direction; the layout itself is measured on the grass.
 */
export default function PlanScreen() {
  const t = useTheme();
  const setup = useStore(setupStore);
  const { template, side, fields, gap } = setup;
  // Center the whole arrangement (all fields), not just field 1.
  const TW = totalWidth(template, { fields, gap });
  const [bearing, setBearing] = useState(setup.plan?.bearing ?? 0);
  const initialCenter = (() => {
    if (!setup.plan) return null;
    const f = new LocalFrame(setup.plan.cornerA.lat, setup.plan.cornerA.lon);
    const u = unitFromBearing(setup.plan.bearing);
    const n = side === 'left' ? [-u[1], u[0]] : [u[1], -u[0]];
    const cx = (template.length / 2) * u[0] + (TW / 2) * n[0];
    const cy = (template.length / 2) * u[1] + (TW / 2) * n[1];
    return f.toLatLon(cx, cy);
  })();
  const [center, setCenter] = useState<{ lat: number; lon: number } | null>(initialCenter);
  const mapRef = useRef<MapView>(null);

  // Corner A such that the field is centered on the map center.
  const cornerA = (() => {
    if (!center) return null;
    const f = new LocalFrame(center.lat, center.lon);
    const u = unitFromBearing(bearing);
    const n = side === 'left' ? [-u[1], u[0]] : [u[1], -u[0]];
    const ax = -(template.length / 2) * u[0] - (TW / 2) * n[0];
    const ay = -(template.length / 2) * u[1] - (TW / 2) * n[1];
    return f.toLatLon(ax, ay);
  })();
  const outlines = cornerA
    ? Array.from({ length: fields }, (_, i) => planCorners({ cornerA, bearing }, template, side, i + 1, gap))
    : [];

  const onRegion = (r: Region) => setCenter({ lat: r.latitude, lon: r.longitude });

  return (
    <View style={{ flex: 1 }}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        mapType={Platform.OS === 'ios' ? 'hybrid' : 'satellite'}
        showsUserLocation
        showsMyLocationButton
        rotateEnabled={false}
        pitchEnabled={false}
        initialRegion={
          initialCenter
            ? { latitude: initialCenter.lat, longitude: initialCenter.lon, latitudeDelta: 0.003, longitudeDelta: 0.003 }
            : undefined
        }
        onUserLocationChange={(e) => {
          const c = e.nativeEvent.coordinate;
          if (!center && c) {
            mapRef.current?.animateToRegion(
              { latitude: c.latitude, longitude: c.longitude, latitudeDelta: 0.003, longitudeDelta: 0.003 },
              300,
            );
          }
        }}
        onRegionChangeComplete={onRegion}>
        {outlines.map((o, i) => (
          <Polygon key={i} coordinates={o} strokeColor="#fff" strokeWidth={2} fillColor="rgba(46,139,71,0.35)" />
        ))}
        {outlines[0] && <Polyline coordinates={[outlines[0][0], outlines[0][1]]} strokeColor={t.accent} strokeWidth={5} />}
      </MapView>
      <View style={[styles.panel, { backgroundColor: t.surface, borderColor: t.border }]}>
        <T size={14} muted>
          Move the map to put the field where you want it. The orange line is the A–B sideline, where you’ll start.
        </T>
        <View style={styles.row}>
          <Button title="⟲ 15°" kind="secondary" onPress={() => setBearing((b) => (b + 345) % 360)} style={styles.rot} />
          <Button title="⟲ 2°" kind="secondary" onPress={() => setBearing((b) => (b + 358) % 360)} style={styles.rot} />
          <Button title="2° ⟳" kind="secondary" onPress={() => setBearing((b) => (b + 2) % 360)} style={styles.rot} />
          <Button title="15° ⟳" kind="secondary" onPress={() => setBearing((b) => (b + 15) % 360)} style={styles.rot} />
        </View>
        <View style={styles.row}>
          <Button
            title="Clear plan"
            kind="ghost"
            style={{ flex: 1 }}
            onPress={() => {
              setupStore.set((s) => ({ ...s, plan: null }));
              router.back();
            }}
          />
          <Button
            title="Use this spot"
            style={{ flex: 2 }}
            disabled={!cornerA}
            onPress={() => {
              if (cornerA) setupStore.set((s) => ({ ...s, plan: { cornerA, bearing } }));
              router.back();
            }}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 24,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  row: { flexDirection: 'row', gap: 8 },
  rot: { flex: 1, paddingHorizontal: 4 },
});
