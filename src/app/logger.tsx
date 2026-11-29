import { useKeepAwake } from 'expo-keep-awake';
import * as Sharing from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Tracker } from '../core/tracker';
import type { GnssStatus, V2 } from '../core/types';
import { DeviceSource, ensurePreciseLocation } from '../sensors/source';
import { Button, Card, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

interface Mark {
  label: string;
  t: number;
  en: V2 | null;
}

interface Live {
  hAcc: number | null;
  fixes: number;
  fixRate: number;
  imuRate: number;
  still: number;
  en: V2 | null;
  speed: number;
}

/**
 * Phase 0 sensor test: record GPS + IMU while walking between points whose
 * real positions you know (e.g. corners of a painted soccer field), tapping
 * "Mark" at each one. Share the log and run `npm run replay` on it.
 */
export default function LoggerScreen() {
  useKeepAwake();
  const t = useTheme();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [label, setLabel] = useState('P1');
  const [gnss, setGnss] = useState<GnssStatus | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [logUri, setLogUri] = useState<string | null>(null);
  const src = useRef<DeviceSource | null>(null);
  const tracker = useRef<Tracker | null>(null);
  const counts = useRef({ fixes: 0, imu: 0, t0: 0 });

  useEffect(() => {
    return () => {
      src.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const s = src.current;
      const tr = tracker.current;
      if (!s || !tr) return;
      const now = s.now();
      tr.advance(now);
      const dt = Math.max(1, now - counts.current.t0);
      const v = tr.filter.initialized ? tr.filter.velocity() : [0, 0];
      setLive({
        hAcc: tr.lastFix?.hAcc ?? null,
        fixes: counts.current.fixes,
        fixRate: counts.current.fixes / dt,
        imuRate: counts.current.imu / dt,
        still: tr.stillFor,
        en: tr.positionAt(now),
        speed: Math.hypot(v[0], v[1]),
      });
    }, 300);
    return () => clearInterval(id);
  }, [running]);

  const start = async () => {
    setError(null);
    const perm = await ensurePreciseLocation();
    if (!perm.ok) {
      setError(perm.message ?? 'Location permission needed');
      return;
    }
    const s = new DeviceSource('sensortest');
    const tr = new Tracker();
    counts.current = { fixes: 0, imu: 0, t0: s.now() };
    src.current = s;
    tracker.current = tr;
    setMarks([]);
    setLabel('P1');
    try {
      await s.start({
        onLocation: (l) => {
          counts.current.fixes++;
          tr.ingestLocation(l);
        },
        onMotion: (b) => {
          counts.current.imu += b.acc.length / 4;
          tr.ingestMotion(b);
        },
        onStatus: setGnss,
        onError: setError,
      });
      s.logEvent({ type: 'logger-start' });
      setLogUri(s.logUri);
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const stop = async () => {
    setRunning(false);
    await src.current?.stop();
  };

  const mark = () => {
    const s = src.current;
    const tr = tracker.current;
    if (!s || !tr) return;
    const name = label.trim() || `P${marks.length + 1}`;
    s.logEvent({ type: 'mark', label: name });
    setMarks((m) => [...m, { label: name, t: s.now(), en: tr.positionAt(s.now()) }]);
    const n = /^(.*?)(\d+)$/.exec(name);
    setLabel(n ? `${n[1]}${Number(n[2]) + 1}` : name);
  };

  const share = async () => {
    if (logUri && (await Sharing.isAvailableAsync())) {
      await Sharing.shareAsync(logUri, { mimeType: 'application/json', dialogTitle: 'Share sensor log' });
    }
  };

  const f = (x: number | null | undefined, digits = 1) => (x == null ? '—' : x.toFixed(digits));
  const first = marks.find((m) => m.en)?.en ?? null;

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <Card style={{ gap: 6 }}>
        <T size={14} muted>
          Walk between spots whose positions you know (for example the corners and midpoints of a painted soccer field).
          Hold still at each one and tap Mark. Reuse a label when you come back to the same spot. Afterwards, share the log
          and run it through the replay tool to measure real accuracy.
        </T>
      </Card>

      {error && (
        <T style={{ color: t.bad }} weight="700">
          {error}
        </T>
      )}

      {!running ? (
        <Button title={marks.length ? 'Start a new recording' : 'Start recording'} big onPress={start} />
      ) : (
        <>
          <View style={styles.row}>
            <TextInput
              value={label}
              onChangeText={setLabel}
              autoCapitalize="characters"
              style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
            />
            <Button title={`Mark ${label || '…'}`} big onPress={mark} style={{ flex: 1 }} />
          </View>
          <Button title="Stop recording" kind="danger" onPress={stop} />
        </>
      )}

      <Card style={{ gap: 4 }}>
        <View style={styles.kv}>
          <T>GPS accuracy (reported)</T>
          <T weight="700">±{f(live?.hAcc)} m</T>
        </View>
        <View style={styles.kv}>
          <T>Satellites used / seen</T>
          <T weight="700">
            {gnss ? `${gnss.usedInFix} / ${gnss.satellites}` : '—'}
          </T>
        </View>
        <View style={styles.kv}>
          <T>Dual-frequency</T>
          <T weight="700">{gnss?.dualFrequency == null ? 'unknown' : gnss.dualFrequency ? 'yes' : 'no'}</T>
        </View>
        <View style={styles.kv}>
          <T>GPS / IMU rate</T>
          <T weight="700">
            {f(live?.fixRate)} Hz / {f(live?.imuRate, 0)} Hz
          </T>
        </View>
        <View style={styles.kv}>
          <T>Standing still</T>
          <T weight="700">{live && live.still > 0 ? `yes (${live.still.toFixed(0)} s)` : 'no'}</T>
        </View>
        <View style={styles.kv}>
          <T>Speed</T>
          <T weight="700">{f(live?.speed, 2)} m/s</T>
        </View>
        {first && live?.en && (
          <View style={styles.kv}>
            <T>Distance from {marks[0].label}</T>
            <T weight="700">{Math.hypot(live.en[0] - first[0], live.en[1] - first[1]).toFixed(2)} m</T>
          </View>
        )}
      </Card>

      {marks.length > 0 && (
        <Card style={{ gap: 4 }}>
          <T size={16} weight="700">
            Marks (live estimate; replay gives the final numbers)
          </T>
          {marks.map((m, i) => {
            const prev = marks[i - 1];
            const d = prev?.en && m.en ? Math.hypot(m.en[0] - prev.en[0], m.en[1] - prev.en[1]) : null;
            return (
              <View key={i} style={styles.kv}>
                <T>{m.label}</T>
                <T muted>{d != null ? `${d.toFixed(2)} m from ${prev.label}` : ''}</T>
              </View>
            );
          })}
        </Card>
      )}

      {!running && logUri && marks.length > 0 && <Button title="Share log" kind="secondary" onPress={share} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 12, paddingBottom: 48 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  kv: { flexDirection: 'row', justifyContent: 'space-between' },
  input: { width: 80, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 18, textAlign: 'center' },
});
