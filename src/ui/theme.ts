import { useColorScheme } from 'react-native';

/** High-contrast palettes: this app is used outdoors in bright sun. */
export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textMuted: string;
  border: string;
  accent: string; // cone orange
  accentText: string;
  good: string;
  warn: string;
  bad: string;
  you: string;
  grass: string;
  grassLine: string;
  endZone: string;
}

const light: Theme = {
  dark: false,
  bg: '#F4F5F2',
  surface: '#FFFFFF',
  surfaceAlt: '#E8EAE4',
  text: '#0E1410',
  textMuted: '#4A544C',
  border: '#C9CEC4',
  accent: '#F26A0F',
  accentText: '#FFFFFF',
  good: '#11823B',
  warn: '#B45309',
  bad: '#C02626',
  you: '#1D5FD8',
  grass: '#2E8B47',
  grassLine: '#FFFFFF',
  endZone: '#27773D',
};

const dark: Theme = {
  dark: true,
  bg: '#0B0F0C',
  surface: '#161C18',
  surfaceAlt: '#212A24',
  text: '#F3F6F2',
  textMuted: '#A8B3AA',
  border: '#34403A',
  accent: '#FF7A1F',
  accentText: '#140A02',
  good: '#3DDC77',
  warn: '#F5A524',
  bad: '#FF5A5A',
  you: '#5B9BFF',
  grass: '#1F6B36',
  grassLine: '#E9F5EC',
  endZone: '#195A2C',
};

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}
