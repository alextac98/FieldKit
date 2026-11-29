import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';

import { useTheme } from './theme';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  style,
  big,
  label,
}: {
  title: string;
  /** Screen-reader label when the title isn't words (e.g. an emoji). */
  label?: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  style?: ViewStyle;
  big?: boolean;
}) {
  const t = useTheme();
  const bg =
    kind === 'primary' ? t.accent : kind === 'danger' ? t.bad : kind === 'secondary' ? t.surfaceAlt : 'transparent';
  const fg = kind === 'primary' ? t.accentText : kind === 'danger' ? '#fff' : t.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.btn,
        big && styles.btnBig,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1.5, borderColor: t.border },
        style,
      ]}>
      <Text style={[styles.btnText, big && styles.btnTextBig, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }, style]}>{children}</View>;
}

export function T({
  children,
  style,
  muted,
  size = 16,
  weight,
  center,
}: {
  children: ReactNode;
  style?: TextStyle;
  muted?: boolean;
  size?: number;
  weight?: TextStyle['fontWeight'];
  center?: boolean;
}) {
  const t = useTheme();
  return (
    <Text
      style={[
        { color: muted ? t.textMuted : t.text, fontSize: size, fontWeight: weight, textAlign: center ? 'center' : undefined },
        style,
      ]}>
      {children}
    </Text>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: K; label: string; detail?: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  const t = useTheme();
  return (
    <View style={[styles.seg, { backgroundColor: t.surfaceAlt }]}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.id)}
            style={[styles.segItem, on && { backgroundColor: t.surface, borderColor: t.accent, borderWidth: 2 }]}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: 15 }}>{o.label}</Text>
            {o.detail ? <Text style={{ color: t.textMuted, fontSize: 12, textAlign: 'center' }}>{o.detail}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Pill({ text, color }: { text: string; color: string }) {
  return (
    <View style={[styles.pill, { borderColor: color }]}>
      <Text style={{ color, fontWeight: '700', fontSize: 12 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnBig: { minHeight: 64, borderRadius: 16 },
  btnText: { fontSize: 16, fontWeight: '700' },
  btnTextBig: { fontSize: 20 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 4, gap: 4 },
  segItem: {
    flex: 1,
    borderRadius: 9,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pill: { borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
});
