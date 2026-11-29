import Constants from 'expo-constants';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Circle, Polygon, Polyline } from 'react-native-maps';

import { LocalFrame, unitFromBearing } from '../core/geo';
import type { ConeView, Snapshot } from '../core/session';
import { coneId, type FieldTemplate, fieldOffset } from '../core/templates';
import type { FieldPlan } from '../state/setup';
import { T } from './kit';
import { useTheme } from './theme';

type LatLng = { latitude: number; longitude: number };

/** Satellite maps need a Google Maps key on Android; iOS uses Apple Maps. */
export function mapsAvailable(): boolean {
  if (Platform.OS === 'ios') return true;
  if (Platform.OS === 'android') return !!Constants.expoConfig?.extra?.androidMapsKey;
  return false;
}

/** Field outline corners (A, B, C, D) of field `k` from a plan. */
export function planCorners(
  plan: FieldPlan,
  template: FieldTemplate,
  side: 'left' | 'right',
  k = 1,
  gap = 0,
): LatLng[] {
  const f = new LocalFrame(plan.cornerA.lat, plan.cornerA.lon);
  const u = unitFromBearing(plan.bearing);
  const n: [number, number] = side === 'left' ? [-u[1], u[0]] : [u[1], -u[0]];
  const y0 = fieldOffset(template, k, gap);
  const pts: [number, number][] = [
    [0, y0],
    [template.length, y0],
    [template.length, y0 + template.width],
    [0, y0 + template.width],
  ];
  return pts.map(([x, y]) => {
    const ll = f.toLatLon(x * u[0] + y * n[0], x * u[1] + y * n[1]);
    return { latitude: ll.lat, longitude: ll.lon };
  });
}

/**
 * Satellite map of the session: your position, placed cones, and the field
 * outline. Satellite imagery is often offset by a few meters, so this is for
 * orientation — guidance uses the field diagram, not the map.
 */
/** What the map draws: a live snapshot, or a saved field. */
export interface MapData {
  cones: Pick<ConeView, 'spec' | 'latLon' | 'targetLatLon'>[];
  you?: Snapshot['you'];
  frame?: Snapshot['frame'];
}

export function FieldMap({
  snapshot,
  template,
  side,
  plan,
  fields = 1,
  gap = 0,
}: {
  snapshot: MapData | null;
  template: FieldTemplate;
  side: 'left' | 'right';
  plan: FieldPlan | null;
  fields?: number;
  gap?: number;
}) {
  const t = useTheme();
  const ref = useRef<MapView>(null);
  const centered = useRef(false);
  const you = snapshot?.you?.latLon;

  useEffect(() => {
    if (centered.current || !ref.current) return;
    const center = plan ? plan.cornerA : (you ?? snapshot?.cones.find((c) => c.latLon)?.latLon);
    if (!center) return;
    centered.current = true;
    ref.current.animateToRegion(
      { latitude: center.lat, longitude: center.lon, latitudeDelta: 0.0025, longitudeDelta: 0.0025 },
      400,
    );
  }, [plan, you, snapshot]);

  if (!mapsAvailable()) {
    return (
      <View style={[styles.missing, { backgroundColor: t.surfaceAlt }]}>
        <T muted center>
          Map view needs a Google Maps API key on Android. Set GOOGLE_MAPS_API_KEY when building (see README). The
          field diagram works without it.
        </T>
      </View>
    );
  }

  const outlines: LatLng[][] = [];
  for (let k = 1; k <= fields; k++) {
    const corners = ['A', 'B', 'C', 'D'].map(
      (b) => snapshot?.cones.find((c) => c.spec.id === coneId(b, k))?.targetLatLon,
    );
    if (corners.every((c) => c)) outlines.push(corners.map((c) => ({ latitude: c!.lat, longitude: c!.lon })));
    else if (plan) outlines.push(planCorners(plan, template, side, k, gap));
  }

  return (
    <MapView
      ref={ref}
      style={StyleSheet.absoluteFill}
      mapType={Platform.OS === 'ios' ? 'hybrid' : 'satellite'}
      showsUserLocation={false}
      toolbarEnabled={false}
      rotateEnabled
      pitchEnabled={false}>
      {outlines.map((o, i) => (
        <Polygon key={i} coordinates={o} strokeColor="#ffffff" strokeWidth={2} fillColor="rgba(46,139,71,0.25)" />
      ))}
      {plan && !snapshot?.frame && (
        <Polyline
          coordinates={planCorners(plan, template, side).slice(0, 2)}
          strokeColor={t.accent}
          strokeWidth={4}
          lineDashPattern={[8, 6]}
        />
      )}
      {snapshot?.cones
        .filter((c) => c.latLon)
        .map((c) => (
          <Circle
            key={c.spec.id}
            center={{ latitude: c.latLon!.lat, longitude: c.latLon!.lon }}
            radius={0.8}
            fillColor={t.accent}
            strokeColor="#000"
            strokeWidth={1}
          />
        ))}
      {you && (
        <>
          <Circle
            center={{ latitude: you.lat, longitude: you.lon }}
            radius={Math.max(0.5, snapshot?.you?.sigma ?? 1)}
            fillColor="rgba(29,95,216,0.25)"
            strokeColor="rgba(29,95,216,0.6)"
          />
          <Circle center={{ latitude: you.lat, longitude: you.lon }} radius={0.6} fillColor={t.you} strokeColor="#fff" strokeWidth={2} />
        </>
      )}
    </MapView>
  );
}

const styles = StyleSheet.create({
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
