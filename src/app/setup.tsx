import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { CONE_SETS, customTemplate, type FieldTemplate, TEMPLATES } from '../core/templates';
import type { UnitSystem } from '../core/types';
import { formatDimension, fromDisplayUnits, toDisplayUnits, unitLabel } from '../core/units';
import { layoutController } from '../state/layout';
import { setupStore } from '../state/setup';
import { useStore } from '../state/store';
import { mapsAvailable } from '../ui/FieldMap';
import { Button, Card, Segmented, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

function NumField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, gap: 4 }}>
      <T muted size={13}>
        {label}
      </T>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
      />
    </View>
  );
}

export default function SetupScreen() {
  const t = useTheme();
  const setup = useStore(setupStore);
  const [custom, setCustom] = useState({ length: '80', width: '30', endZone: '15' });
  const maps = mapsAvailable();
  const [noMap, setNoMap] = useState(!maps);
  const isCustom = setup.template.id === 'custom';

  const pickTemplate = (tpl: FieldTemplate) => {
    setupStore.set((s) => ({ ...s, template: tpl, units: tpl.units }));
  };

  const applyCustom = (next: typeof custom, units: UnitSystem = setup.units) => {
    setCustom(next);
    const L = fromDisplayUnits(Number(next.length), units);
    const W = fromDisplayUnits(Number(next.width), units);
    const Z = fromDisplayUnits(Number(next.endZone), units);
    if (L > 10 && W > 5 && Z >= 0 && Z < L / 2) {
      setupStore.set((s) => ({ ...s, template: customTemplate(L, W, Z, units) }));
    }
  };

  // Without the map: the field starts where you stand and goes where you walk.
  const start = () => {
    setupStore.set((s) => ({ ...s, plan: null, sourceId: null }));
    layoutController.start(setupStore.get());
    router.push('/layout');
  };

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <T size={18} weight="700">
        Ruleset
      </T>
      <View style={{ gap: 8 }}>
        {TEMPLATES.map((tpl) => {
          const on = setup.template.id === tpl.id;
          return (
            <Pressable
              key={tpl.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => pickTemplate(tpl)}
              style={[
                styles.option,
                { backgroundColor: t.surface, borderColor: on ? t.accent : t.border, borderWidth: on ? 2.5 : 1 },
              ]}>
              <T weight="700" size={17}>
                {tpl.name}
              </T>
              <T muted size={14}>
                {tpl.subtitle}
              </T>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: isCustom }}
          onPress={() => applyCustom(custom)}
          style={[
            styles.option,
            { backgroundColor: t.surface, borderColor: isCustom ? t.accent : t.border, borderWidth: isCustom ? 2.5 : 1 },
          ]}>
          <T weight="700" size={17}>
            Custom size
          </T>
          <T muted size={14}>
            Smaller pickup or practice fields
          </T>
        </Pressable>
      </View>

      {isCustom && (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <NumField
              label={`Total length (${unitLabel(setup.units)})`}
              value={custom.length}
              onChange={(v) => applyCustom({ ...custom, length: v })}
            />
            <NumField
              label={`Width (${unitLabel(setup.units)})`}
              value={custom.width}
              onChange={(v) => applyCustom({ ...custom, width: v })}
            />
            <NumField
              label={`End zone (${unitLabel(setup.units)})`}
              value={custom.endZone}
              onChange={(v) => applyCustom({ ...custom, endZone: v })}
            />
          </View>
          <T muted size={13}>
            Length is back line to back line, including both end zones.
          </T>
        </Card>
      )}

      <T size={18} weight="700">
        Cones
      </T>
      <Segmented
        options={CONE_SETS.map((c) => ({ id: c.id, label: c.label, detail: c.detail }))}
        value={setup.coneSet}
        onChange={(coneSet) => setupStore.set((s) => ({ ...s, coneSet }))}
      />
      {setup.coneSet === 'bricks' && setup.template.brick == null && (
        <T muted size={13}>
          This size has no brick marks; you’ll place 8 cones.
        </T>
      )}

      <Card style={{ gap: 12 }}>
        <View style={styles.row}>
          <T>Units</T>
          <View style={{ flex: 1, maxWidth: 220 }}>
          <Segmented
            options={[
              { id: 'imperial', label: 'yd / ft' },
              { id: 'metric', label: 'm' },
            ]}
            value={setup.units}
            onChange={(units) => {
              setupStore.set((s) => ({ ...s, units }));
              if (isCustom) {
                const conv = (v: string) => String(Math.round(toDisplayUnits(fromDisplayUnits(Number(v), setup.units), units)));
                setCustom({ length: conv(custom.length), width: conv(custom.width), endZone: conv(custom.endZone) });
              }
            }}
          />
          </View>
        </View>
        <View style={styles.row}>
          <T>Voice directions</T>
          <Switch value={setup.voice} onValueChange={(voice) => setupStore.set((s) => ({ ...s, voice }))} />
        </View>
        {setup.demo && (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <T>Demo plays itself</T>
              <T muted size={13}>
                Off: the simulated player walks, but you tap the buttons.
              </T>
            </View>
            <Switch value={setup.demoAuto} onValueChange={(demoAuto) => setupStore.set((s) => ({ ...s, demoAuto }))} />
          </View>
        )}
      </Card>

      <T muted size={14}>
        {setup.template.name}: {formatDimension(setup.template.length, setup.units)} ×{' '}
        {formatDimension(setup.template.width, setup.units)}
        {setup.template.endZone > 0 ? `, end zones ${formatDimension(setup.template.endZone, setup.units)}` : ''}
      </T>

      {maps && (
        <Button
          title={setup.plan ? 'Next: check it on the map' : 'Next: place it on the map'}
          big
          onPress={() => router.push('/plan')}
        />
      )}
      {!maps && setup.plan && (
        <Button
          title="Set up the saved field"
          big
          onPress={() => {
            layoutController.start(setupStore.get());
            router.push('/layout');
          }}
        />
      )}
      {maps && !noMap && (
        <Button title="Skip the map and start where I’m standing" kind="ghost" onPress={() => setNoMap(true)} />
      )}
      {noMap && (
        <Card style={{ gap: 10 }}>
          <T size={17} weight="700">
            Start where you’re standing
          </T>
          {!maps && (
            <T muted size={13}>
              Placing the field on a map needs a Google Maps API key on Android (see README).
            </T>
          )}
          <T muted size={14}>
            Stand at your first corner (A) facing down the sideline toward the far corner (B). Is the field on your
            left or your right?
          </T>
          <Segmented
            options={[
              { id: 'left', label: '◀ Left', detail: 'Field to my left' },
              { id: 'right', label: 'Right ▶', detail: 'Field to my right' },
            ]}
            value={setup.side}
            onChange={(side) => setupStore.set((s) => ({ ...s, side }))}
          />
          <Button title={setup.demo ? 'Start demo here' : 'Start here'} kind={maps ? 'secondary' : 'primary'} big onPress={start} />
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 12, paddingBottom: 48 },
  option: { borderRadius: 14, padding: 14, gap: 2 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 17 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
