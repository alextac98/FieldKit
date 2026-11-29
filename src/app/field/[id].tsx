import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { savedView, shareText } from '../../core/saved';
import { formatDimension, formatDistance } from '../../core/units';
import { deleteSaved, loadSaved, renameSaved, savedStore } from '../../state/saved';
import { setupStore } from '../../state/setup';
import { useStore } from '../../state/store';
import { FieldDiagram } from '../../ui/FieldDiagram';
import { FieldMap, mapsAvailable } from '../../ui/FieldMap';
import { GRADE_COPY, gradeColorOf } from '../../ui/grade';
import { Button, Card, T } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

/** One saved field (a plan or a finished layout): look at it, share it, or set it up. */
export default function SavedFieldScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const saved = useStore(savedStore);
  const field = saved.fields.find((f) => f.id === id);
  const view = useMemo(() => (field ? savedView(field) : null), [field]);
  const [showMap, setShowMap] = useState(mapsAvailable());
  const [draft, setDraft] = useState<string | null>(null);
  const { width } = useWindowDimensions();

  useEffect(() => {
    loadSaved();
  }, []);

  if (!field) {
    return (
      <View style={styles.center}>
        <T>{saved.loaded ? 'This field was deleted.' : 'Loading…'}</T>
      </View>
    );
  }

  const planned = field.status === 'planned';
  const units = field.units;
  const tpl = field.template;
  const when = new Date(field.savedAt).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  // Open the plan (or where the cones ended up last time) in the planner.
  const setUp = () => {
    setupStore.set((s) => ({
      ...s,
      template: field.template,
      coneSet: field.coneSet,
      units: field.units,
      plan: field.plan,
      sourceId: field.id,
      demo: false,
    }));
    router.push(mapsAvailable() ? '/plan' : '/setup');
  };

  const share = () => Share.share({ message: shareText(field) }).catch(() => {});

  const remove = () =>
    Alert.alert(planned ? 'Delete this plan?' : 'Delete this field?', field.name, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteSaved(field.id);
          router.back();
        },
      },
    ]);

  const commit = () => {
    const name = (draft ?? field.name).trim();
    if (name && name !== field.name) renameSaved(field.id, name);
    setDraft(null);
  };

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <Stack.Screen options={{ title: field.name }} />
      <TextInput
        accessibilityLabel="Field name"
        value={draft ?? field.name}
        onChangeText={setDraft}
        onEndEditing={commit}
        onSubmitEditing={commit}
        returnKeyType="done"
        style={[styles.name, { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
      />
      <T muted size={14}>
        {planned ? 'Planned' : 'Set up'} {when} · {tpl.name}, {formatDimension(tpl.length, units)} ×{' '}
        {formatDimension(tpl.width, units)}
      </T>
      {field.grade && (
        <T weight="700" style={{ color: gradeColorOf(field.grade, t) }}>
          {GRADE_COPY[field.grade].title}
          {field.typicalExpected != null ? (
            <T muted weight="400">
              {' '}
              · typical cone error about {formatDistance(field.typicalExpected, units)}
            </T>
          ) : null}
        </T>
      )}

      <View style={{ height: 320, borderRadius: 16, overflow: 'hidden' }}>
        {(showMap || !view) && mapsAvailable() ? (
          <FieldMap snapshot={view} template={tpl} plan={view ? null : field.plan} />
        ) : view && field.side ? (
          <FieldDiagram snapshot={view} template={tpl} side={field.side} width={width - 32} height={320} />
        ) : (
          <View style={[styles.center, { backgroundColor: t.surfaceAlt, padding: 16 }]}>
            <T muted center>
              The map needs a Google Maps API key on Android (see README).
            </T>
          </View>
        )}
      </View>
      {view && mapsAvailable() && (
        <Button title={showMap ? 'Show diagram' : 'Show on map'} kind="ghost" onPress={() => setShowMap(!showMap)} />
      )}

      <Button title={planned ? 'Set up this field' : 'Set up here again'} big onPress={setUp} />
      <Card style={{ gap: 4 }}>
        <T muted size={13}>
          {planned
            ? 'Opens the plan on the map so you can check it, then start. At the field, walk to the nearest corner.'
            : 'Opens where the field ended up last time on the map, so you can adjust it and start. GPS drifts from day to day, so expect to land within a couple of meters of the old spot.'}
        </T>
      </Card>
      <Button title="Share location" kind="secondary" onPress={share} />
      <Button title="Delete" kind="danger" onPress={remove} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  name: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 20, fontWeight: '700' },
});
