import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { sensorsAvailable } from '../sensors/source';
import { loadSaved, savedStore } from '../state/saved';
import { setupStore } from '../state/setup';
import { useStore } from '../state/store';
import { GRADE_COPY, gradeColorOf } from '../ui/grade';
import { Button, Card, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

export default function Home() {
  const t = useTheme();
  const hasSensors = sensorsAvailable();
  const saved = useStore(savedStore);

  useEffect(() => {
    loadSaved();
  }, []);

  const go = (demo: boolean) => {
    setupStore.set((s) => ({ ...s, demo, plan: null, sourceId: null }));
    router.push('/setup');
  };

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <View style={styles.hero}>
        <T size={30} weight="800">
          Set up an Ultimate field with just your phone.
        </T>
        <T muted size={16}>
          Walk the field, and Cone Setter tells you where each cone goes. No tape measure needed.
        </T>
      </View>

      <Button title="Set up a field" big onPress={() => go(false)} disabled={!hasSensors} />
      {!hasSensors && (
        <T muted size={13}>
          Real sensors need the Cone Setter app build (not Expo Go or web). Demo mode still works.
        </T>
      )}
      <Button title="Try the demo" kind="secondary" onPress={() => go(true)} />
      <Button title="Sensor test" kind="ghost" onPress={() => router.push('/logger')} disabled={!hasSensors} />

      {saved.fields.length > 0 && (
        <View style={{ gap: 8 }}>
          <T size={18} weight="700">
            Your fields
          </T>
          {saved.fields.map((f) => {
            const tag = f.grade ? GRADE_COPY[f.grade].short : 'Planned';
            const tagColor = f.grade ? gradeColorOf(f.grade, t) : t.accent;
            return (
            <Pressable
              key={f.id}
              accessibilityRole="button"
              accessibilityLabel={`${f.name}, ${tag}`}
              accessibilityHint="Opens the saved field"
              onPress={() => router.push({ pathname: '/field/[id]', params: { id: f.id } })}
              style={({ pressed }) => [
                styles.saved,
                { backgroundColor: t.surface, borderColor: t.border, opacity: pressed ? 0.7 : 1 },
              ]}>
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="700">{f.name}</T>
                <T muted size={13}>
                  {new Date(f.savedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ·{' '}
                  {f.template.name}
                </T>
              </View>
              <T weight="700" size={14} style={{ color: tagColor }}>
                {tag}
              </T>
            </Pressable>
            );
          })}
        </View>
      )}

      <Card style={{ gap: 10 }}>
        <T size={18} weight="700">
          How it works
        </T>
        <T>1. Put the field on the map: drag it, turn it, line it up with the grass. You can do this at home.</T>
        <T>2. At the field, walk to the nearest corner and hold still for a few seconds. Put down cone A.</T>
        <T>3. Walk to corner B. The app keeps the direction from your plan and tells you when to stop.</T>
        <T>4. Follow the arrows to each remaining cone. When you get close, it switches to a close-up view.</T>
        <T>5. Walk back to a cone you already placed when asked. This lets the app check its own drift.</T>
        <T muted size={14}>
          Phone GPS is good to about a meter or two, so expect cones to be within roughly a meter of the right spot,
          depending on your phone. That’s fine for pickup. The final check shows how well it went.
        </T>
      </Card>
      <T muted size={12} center style={{ color: t.textMuted }}>
        Location data stays on your phone.
      </T>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 14, paddingBottom: 40 },
  hero: { gap: 8, marginTop: 8, marginBottom: 8 },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 14 },
});
