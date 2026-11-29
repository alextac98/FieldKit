import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { CONE_SETS, customTemplate, type FieldTemplate, MAX_FIELDS, TEMPLATES, YARD } from '../core/templates';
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
  const isCustom = setup.template.id === 'custom';

  const pickTemplate = (tpl: FieldTemplate) => {
    setupStore.set((s) => ({ ...s, template: tpl, units: tpl.units, plan: null }));
  };

  const applyCustom = (next: typeof custom, units: UnitSystem = setup.units) => {
    setCustom(next);
    const L = fromDisplayUnits(Number(next.length), units);
    const W = fromDisplayUnits(Number(next.width), units);
    const Z = fromDisplayUnits(Number(next.endZone), units);
    if (L > 10 && W > 5 && Z >= 0 && Z < L / 2) {
      setupStore.set((s) => ({ ...s, template: customTemplate(L, W, Z, units), plan: null }));
    }
  };

  const start = () => {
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

      <T size={18} weight="700">
        How many fields?
      </T>
      <Segmented
        options={Array.from({ length: MAX_FIELDS }, (_, i) => ({
          id: String(i + 1),
          label: String(i + 1),
          detail: i === 0 ? 'field' : 'side by side',
        }))}
        value={String(setup.fields)}
        onChange={(v) => setupStore.set((s) => ({ ...s, fields: Number(v), plan: null }))}
      />
      {setup.fields > 1 && (
        <>
          <T muted size={14}>
            Space between neighboring sidelines
          </T>
          <Segmented
            options={GAPS.map((g) => ({ id: String(g), label: `${g} ${unitLabel(setup.units)}` }))}
            value={String(Math.round(setup.gap / (setup.units === 'metric' ? 1 : YARD)))}
            onChange={(v) => setupStore.set((s) => ({ ...s, gap: Number(v) * (s.units === 'metric' ? 1 : YARD), plan: null }))}
          />
          <T muted size={13}>
            Field 2 goes beside field 1 on the side away from the A–B sideline, then field 3, and so on. Cones on
            later fields get the field number in front: 2A, 2B…
          </T>
        </>
      )}

      <T size={18} weight="700">
        Which way does the field go?
      </T>
      <T muted size={14}>
        Stand at your first corner (A) facing down the sideline toward the far corner (B). Is the field on your left
        or your right?
      </T>
      <Segmented
        options={[
          { id: 'left', label: '◀ Left', detail: 'Field to my left' },
          { id: 'right', label: 'Right ▶', detail: 'Field to my right' },
        ]}
        value={setup.side}
        onChange={(side) => setupStore.set((s) => ({ ...s, side, plan: null }))}
      />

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
              setupStore.set((s) => {
                // Keep the same gap choice number (e.g. 5 yd ↔ 5 m).
                const n = Math.round(s.gap / (s.units === 'metric' ? 1 : YARD));
                return { ...s, units, gap: n * (units === 'metric' ? 1 : YARD) };
              });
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
        {setup.fields > 1 ? ` · ${setup.fields} fields, ${formatDimension(setup.gap, setup.units)} apart` : ''}
      </T>

      {mapsAvailable() && (
        <Button
          title={setup.plan ? 'Edit map plan ✓' : 'Plan on map (optional)'}
          kind="ghost"
          onPress={() => router.push('/plan')}
        />
      )}
      <Button title={setup.demo ? 'Start demo' : 'Start'} big onPress={start} />
    </ScrollView>
  );
}

/** Gap choices between neighboring fields, in display units. */
const GAPS = [3, 5, 10];

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 12, paddingBottom: 48 },
  option: { borderRadius: 14, padding: 14, gap: 2 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 17 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
