import type { ThemeTokens } from './types';

const SANS = '"Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export const FONTS: Record<string, string> = { Sans: SANS, Serif: SERIF, Mono: MONO };

const soft: ThemeTokens = {
  name: 'Soft',
  dark: false,
  background: '#f3f4f6',
  ocean: '#dce4ee',
  oceanEdge: '#c9d3df',
  land: '#fbfcfd',
  landHover: '#eef2f8',
  border: '#c9d1dc',
  borderWidth: 0.7,
  coast: '#a9b5c4',
  coastWidth: 0.8,
  province: '#e0e5ec',
  graticule: 'rgba(120,135,160,0.12)',
  water: '#dce4ee',
  river: '#c3d1e2',
  text: '#1f2633',
  textMuted: '#6b7587',
  halo: 'rgba(255,255,255,0.9)',
  accent: '#3d63f0',
  highlight: '#3d63f0',
  highlightWidth: 2,
  glow: 14,
  veil: 'rgba(238,241,245,0.6)',
  marker: '#e0533d',
  route: '#3d63f0',
  font: SANS,
  headingFont: SANS,
  labelCase: 'upper',
  palette: ['#8fb3ff', '#f7b89b', '#9fd8c2', '#f3d27f', '#c7b2f2', '#f2a7c3', '#a6d4ec', '#d6c6a3', '#b5dba0', '#f0b6a0', '#a9b7ec', '#e8c3e0'],
  polityTint: 0.55,
  shadow: true,
};

const midnight: ThemeTokens = {
  ...soft,
  name: 'Midnight',
  dark: true,
  background: '#0d1118',
  ocean: '#121a26',
  oceanEdge: '#1d2939',
  land: '#1e2837',
  landHover: '#26344a',
  border: '#33435a',
  coast: '#3e5069',
  province: '#2a374b',
  graticule: 'rgba(140,170,220,0.08)',
  water: '#121a26',
  river: '#22324a',
  text: '#e6ecf5',
  textMuted: '#8794a8',
  halo: 'rgba(13,17,24,0.85)',
  accent: '#6f95ff',
  highlight: '#7fa2ff',
  veil: 'rgba(8,11,16,0.6)',
  marker: '#ff7a5c',
  route: '#7fa2ff',
  palette: ['#4867b8', '#b8684a', '#3f8f76', '#a78a35', '#7a62b3', '#ad5a7c', '#3c84a8', '#8a7a55', '#5f8f46', '#a8644d', '#5865a8', '#8f5f88'],
  polityTint: 0.7,
};

const atlas: ThemeTokens = {
  ...soft,
  name: 'Atlas',
  background: '#efe8da',
  ocean: '#dfe3d8',
  oceanEdge: '#c9cdbf',
  land: '#f7f1e3',
  landHover: '#efe6d0',
  border: '#b9a98a',
  coast: '#9d9277',
  province: '#ddd0b5',
  graticule: 'rgba(110,95,70,0.14)',
  water: '#dfe3d8',
  river: '#bccabe',
  text: '#3a3226',
  textMuted: '#7a6c58',
  halo: 'rgba(247,241,227,0.9)',
  accent: '#a3462c',
  highlight: '#a3462c',
  veil: 'rgba(239,232,218,0.62)',
  marker: '#a3462c',
  route: '#7a3b26',
  font: SERIF,
  headingFont: SERIF,
  labelCase: 'normal',
  palette: ['#d9a77c', '#a9bf8e', '#c99a9a', '#e2c87e', '#9eb4c4', '#c4a5c7', '#b8b07c', '#d6b394', '#93b3a1', '#cf9f84', '#a7a2c7', '#c8b89a'],
  polityTint: 0.6,
};

const mono: ThemeTokens = {
  ...soft,
  name: 'Mono',
  background: '#ffffff',
  ocean: '#ffffff',
  oceanEdge: '#1b1b1b',
  land: '#f2f2f2',
  landHover: '#e6e6e6',
  border: '#ffffff',
  borderWidth: 0.9,
  coast: '#bdbdbd',
  province: '#e6e6e6',
  graticule: 'rgba(0,0,0,0.06)',
  water: '#ffffff',
  river: '#dddddd',
  text: '#111111',
  textMuted: '#777777',
  halo: 'rgba(255,255,255,0.95)',
  accent: '#111111',
  highlight: '#ff3b30',
  veil: 'rgba(255,255,255,0.7)',
  marker: '#ff3b30',
  route: '#111111',
  palette: ['#cfcfcf', '#b5b5b5', '#dedede', '#a3a3a3', '#c2c2c2', '#e8e8e8'],
  polityTint: 0.9,
  shadow: false,
};

export const THEMES: Record<string, ThemeTokens> = { soft, midnight, atlas, mono };

export function resolveTheme(preset: string, overrides?: Partial<ThemeTokens>): ThemeTokens {
  const base = THEMES[preset] ?? THEMES[preset?.toLowerCase?.()] ?? soft;
  return { ...base, ...(overrides ?? {}) };
}

/** Pushes the theme into CSS variables so the interface matches the map. */
export function applyThemeToDocument(t: ThemeTokens): void {
  const s = document.documentElement.style;
  s.setProperty('--bg', t.background);
  s.setProperty('--text', t.text);
  s.setProperty('--muted', t.textMuted);
  s.setProperty('--accent', t.accent);
  s.setProperty('--font', t.font);
  s.setProperty('--heading-font', t.headingFont);
  document.documentElement.dataset.dark = String(t.dark);
}

/** Stable color for a name, so a polity keeps its color across years. */
export function colorFor(name: string, palette: string[]): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return palette[(h >>> 0) % palette.length];
}

export function withAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    let hex = color.slice(1);
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
    const n = parseInt(hex.slice(0, 6), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b] = m[1].split(',').map((x) => x.trim());
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return color;
}
