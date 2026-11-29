import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { buildReport } from '../core/report';
import { formatDistance } from '../core/units';
import { layoutController, layoutStore } from '../state/layout';
import { renameSaved, savedStore } from '../state/saved';
import { useStore } from '../state/store';
import { FieldDiagram } from '../ui/FieldDiagram';
import { FieldMap, mapsAvailable } from '../ui/FieldMap';
import { Button, Card, T } from '../ui/kit';
import { GRADE_COPY, gradeColorOf } from '../ui/grade';
import { useTheme } from '../ui/theme';

export default function ReportScreen() {
  const t = useTheme();
  const st = useStore(layoutStore);
  const [showMap, setShowMap] = useState(false);
  const { width } = useWindowDimensions();
  const setup = st.setup;
  const snap = st.snapshot;
  const report = useMemo(() => (snap && setup ? buildReport(snap, setup.units) : null), [snap, setup]);

  // Real layouts save themselves to Your fields when finished (and again after fixes).
  const savePoint = snap?.done ? `${snap.stepCount}` : null;
  const demo = !!setup?.demo;
  useEffect(() => {
    if (savePoint != null && !demo) layoutController.saveField();
  }, [savePoint, demo]);

  if (!report || !setup || !snap) {
    return (
      <View style={styles.center}>
        <T>No field to show.</T>
        <Button title="Home" onPress={() => router.dismissTo('/')} />
      </View>
    );
  }
  const units = setup.units;
  const d = (m: number | null) => (m == null ? '—' : formatDistance(m, units));
  const gradeColor = gradeColorOf(report.grade, t);

  const done = async () => {
    await layoutController.stop();
    layoutController.reset();
    router.dismissTo('/');
  };

  const share = async () => {
    if (st.logUri && (await Sharing.isAvailableAsync())) {
      await Sharing.shareAsync(st.logUri, {
        mimeType: 'application/json',
        dialogTitle: 'Share sensor log',
      });
    }
  };

  const fix = () => {
    layoutController.adjust(report.adjustments);
    router.replace('/layout');
  };

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <Card style={{ gap: 6, borderColor: gradeColor, borderWidth: 2 }}>
        <T size={26} weight="800" style={{ color: gradeColor }}>
          {GRADE_COPY[report.grade].title}
        </T>
        <T>{GRADE_COPY[report.grade].body}</T>
        {report.typicalExpected != null && (
          <T muted size={14}>
            Typical cone error: about {d(report.typicalExpected)} (worst {d(report.worstExpected)}).
          </T>
        )}
      </Card>

      <View style={{ height: 320, borderRadius: 16, overflow: 'hidden' }}>
        {showMap && mapsAvailable() ? (
          <FieldMap
            snapshot={{ cones: snap.cones }}
            template={setup.template}
            side={setup.side}
            plan={null}
            fields={setup.fields}
            gap={setup.gap}
          />
        ) : (
          <FieldDiagram
            snapshot={{ cones: snap.cones }}
            template={setup.template}
            side={setup.side}
            width={width - 32}
            height={320}
            fields={setup.fields}
            gap={setup.gap}
          />
        )}
      </View>
      {mapsAvailable() && (
        <Button title={showMap ? 'Show diagram' : 'Show on map'} kind="ghost" onPress={() => setShowMap(!showMap)} />
      )}

      {report.fields.length > 1 && (
        <Card style={{ gap: 6 }}>
          <T size={18} weight="700">
            Fields
          </T>
          {report.fields.map((f) => (
            <View key={f.field} style={styles.row}>
              <T>Field {f.field}</T>
              <T weight="700" style={{ color: gradeColorOf(f.grade, t) }}>
                {GRADE_COPY[f.grade].short}
                {f.typicalExpected != null ? <T muted> · about {d(f.typicalExpected)}</T> : null}
              </T>
            </View>
          ))}
          <T muted size={13}>
            Later fields are checked on their own shape. Being a hair off parallel to field 1 doesn&apos;t matter.
          </T>
        </Card>
      )}

      {report.adjustments.length > 0 && (
        <Card style={{ gap: 8 }}>
          <T size={18} weight="700">
            Worth fixing
          </T>
          {report.adjustments.map((a) => (
            <View key={a.coneId}>
              <T weight="700">
                Cone {a.coneId}: about {d(a.distance)} off
              </T>
              <T muted size={14}>
                Move it {a.directions.join(', ')}.
              </T>
            </View>
          ))}
          <Button title={`Guide me to fix ${report.adjustments.length === 1 ? 'it' : 'them'}`} onPress={fix} />
        </Card>
      )}

      <Card style={{ gap: 6 }}>
        <T size={18} weight="700">
          Measurements
        </T>
        <T muted size={13}>
          Estimated from the sensors, not measured with a tape.
        </T>
        {report.measurements.map((m, i) => (
          <View key={m.name}>
            {report.fields.length > 1 && report.measurements[i - 1]?.field !== m.field && (
              <T weight="700" style={{ marginTop: 6 }}>
                Field {m.field}
              </T>
            )}
            <View style={styles.row}>
              <T>{m.name.replace('–', ' to ')}</T>
              <T style={{ fontVariant: ['tabular-nums'] }}>
                {d(m.measured)} <T muted>(should be {d(m.expected)})</T>
              </T>
            </View>
          </View>
        ))}
        {report.diagonalDifference != null && (
          <View style={styles.row}>
            <T>{report.fields.length > 1 ? 'Diagonals differ by (worst field)' : 'Diagonals differ by'}</T>
            <T style={{ fontVariant: ['tabular-nums'] }}>{d(report.diagonalDifference)}</T>
          </View>
        )}
        {report.closures.map((c) => (
          <View key={`${c.coneId}-${c.error}`} style={styles.row}>
            <T>Drift found at cone {c.coneId}</T>
            <T style={{ fontVariant: ['tabular-nums'] }}>{d(c.error)} (corrected)</T>
          </View>
        ))}
      </Card>

      {report.cones.some((c) => c.status === 'skipped' || c.status === 'missing') && (
        <T muted size={14}>
          Not placed:{' '}
          {report.cones
            .filter((c) => c.status !== 'placed')
            .map((c) => c.label)
            .join(', ')}
        </T>
      )}

      <SaveCard sessionId={st.sessionId} demo={setup.demo} />

      <Button title="Done" big onPress={done} />
      <Button title="Share sensor log" kind="ghost" onPress={share} disabled={!st.logUri} />
      <T muted size={12} center>
        Sensor logs help tune accuracy. They contain your location during setup. Only share them if you want to.
      </T>
    </ScrollView>
  );
}

function SaveCard({ sessionId, demo }: { sessionId: string | null; demo: boolean }) {
  const t = useTheme();
  const saved = useStore(savedStore);
  const entry = saved.fields.find((f) => f.id === sessionId);
  const [draft, setDraft] = useState<string | null>(null);
  if (!entry) {
    if (!demo) return null;
    return (
      <Button title="Save this demo field" kind="secondary" onPress={() => layoutController.saveField()} />
    );
  }
  const commit = () => {
    const name = (draft ?? entry.name).trim();
    if (name && name !== entry.name) renameSaved(entry.id, name);
    setDraft(null);
  };
  return (
    <Card style={{ gap: 6 }}>
      <T weight="700">Saved to Your fields</T>
      <T muted size={13}>
        Next time, open it from the home screen and tap “Set up here again”.
      </T>
      <TextInput
        accessibilityLabel="Field name"
        value={draft ?? entry.name}
        onChangeText={setDraft}
        onEndEditing={commit}
        onSubmitEditing={commit}
        returnKeyType="done"
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surfaceAlt }]}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 17 },
  wrap: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
});
