import Constants from 'expo-constants';
import { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Circle, Marker, Polygon } from 'react-native-maps';

import { type FieldPlan, type LatLon, planCorners } from '../core/plan';
import type { ConeView, Snapshot } from '../core/session';
import type { FieldTemplate } from '../core/templates';
import { T } from './kit';
import { useTheme } from './theme';

export type LatLng = { latitude: number; longitude: number };

export const toLatLng = (p: LatLon): LatLng => ({ latitude: p.lat, longitude: p.lon });

/** Satellite maps need a Google Maps key on Android; iOS uses Apple Maps. */
export function mapsAvailable(): boolean {
  if (Platform.OS === 'ios') return true;
  if (Platform.OS === 'android') return !!Constants.expoConfig?.extra?.androidMapsKey;
  return false;
}

/** Map type with satellite imagery on both platforms. */
export const SATELLITE = Platform.OS === 'ios' ? 'hybrid' : 'satellite';

/** What the map draws: a live snapshot, or a saved field. */
export interface MapData {
  cones: Pick<ConeView, 'spec' | 'latLon' | 'targetLatLon'>[];
  you?: Snapshot['you'];
  start?: Snapshot['start'];
}

/**
 * Satellite map of a field: the outline (planned, or from placed corners),
 * placed cones, and you. Satellite photos and GPS can each be off by a few
 * meters, so this is for finding your way; close-in guidance uses the
 * field diagram.
 */
export function FieldMap({
  snapshot,
  template,
  plan,
  onPress,
  pin,
  highlight,
}: {
  snapshot: MapData | null;
  template: FieldTemplate;
  plan: FieldPlan | null;
  /** Taps on the map (e.g. picking a landmark). */
  onPress?: (p: LatLon) => void;
  /** A marked spot (e.g. the chosen landmark). */
  pin?: LatLon | null;
  /** Cone id to highlight (the one to walk to). */
  highlight?: string | null;
}) {
  const t = useTheme();
  const ref = useRef<MapView>(null);
  const centered = useRef(false);
  const you = snapshot?.you?.latLon;

  useEffect(() => {
    if (centered.current || !ref.current) return;
    const center = plan?.center ?? you ?? snapshot?.cones.find((c) => c.latLon)?.latLon;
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

  const corners = ['A', 'B', 'C', 'D'].map((id) => snapshot?.cones.find((c) => c.spec.id === id)?.targetLatLon);
  const outline: LatLng[] | null = corners.every((c) => c)
    ? corners.map((c) => toLatLng(c!))
    : plan
      ? planCorners(plan, template).map(toLatLng)
      : null;
  const target = highlight ? snapshot?.cones.find((c) => c.spec.id === highlight && c.targetLatLon) : undefined;

  return (
    <MapView
      ref={ref}
      style={StyleSheet.absoluteFill}
      mapType={SATELLITE}
      showsUserLocation={false}
      toolbarEnabled={false}
      rotateEnabled
      pitchEnabled={false}
      onPress={onPress ? (e) => onPress({ lat: e.nativeEvent.coordinate.latitude, lon: e.nativeEvent.coordinate.longitude }) : undefined}>
      {outline && <Polygon coordinates={outline} strokeColor="#ffffff" strokeWidth={2} fillColor="rgba(46,139,71,0.25)" />}
      {snapshot?.cones
        .filter((c) => c.targetLatLon && !c.latLon)
        .map((c) => (
          <Circle
            key={`t-${c.spec.id}`}
            center={toLatLng(c.targetLatLon!)}
            radius={0.8}
            strokeColor="rgba(255,255,255,0.9)"
            strokeWidth={1.5}
          />
        ))}
      {target?.targetLatLon && (
        <Marker coordinate={toLatLng(target.targetLatLon)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={[styles.target, { borderColor: t.accent }]}>
            <T weight="800" size={13} style={{ color: '#fff' }}>
              {target.spec.label}
            </T>
          </View>
        </Marker>
      )}
      {snapshot?.cones
        .filter((c) => c.latLon)
        .map((c) => (
          <Circle
            key={c.spec.id}
            center={toLatLng(c.latLon!)}
            radius={0.8}
            fillColor={t.accent}
            strokeColor="#000"
            strokeWidth={1}
          />
        ))}
      {pin && (
        <Marker coordinate={toLatLng(pin)} pinColor="gold" tracksViewChanges={false} title="Landmark" />
      )}
      {you && (
        <>
          <Circle
            center={toLatLng(you)}
            radius={Math.max(0.5, snapshot?.you?.sigma ?? 1)}
            fillColor="rgba(29,95,216,0.25)"
            strokeColor="rgba(29,95,216,0.6)"
          />
          <Circle center={toLatLng(you)} radius={0.6} fillColor={t.you} strokeColor="#fff" strokeWidth={2} />
        </>
      )}
    </MapView>
  );
}

const styles = StyleSheet.create({
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  target: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 3,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
