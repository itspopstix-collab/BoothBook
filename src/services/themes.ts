import { CustomThemePalette } from '../types';

export type AppThemeId =
  | 'classic'
  | 'matcha'
  | 'strawberry'
  | 'thaitea'
  | 'lavender'
  | 'midnight'
  | 'custom';

export interface AppThemeOption {
  id: Exclude<AppThemeId, 'custom'>;
  name: string;
  subtitle: string;
  emoji: string;
  isDark: boolean;
  themeColor: string;
  swatches: {
    bg: string;
    card: string;
    primary: string;
    accent: string;
    ink: string;
  };
}

export const THEME_STORAGE_KEY = 'boothbook_theme_v1';
export const CUSTOM_PALETTE_STORAGE_KEY = 'boothbook_custom_palette_v1';
export const CUSTOM_PALETTE_CSS_KEY = 'boothbook_custom_palette_css_v1';

export const DEFAULT_CUSTOM_PALETTE: CustomThemePalette = {
  button: '#118cd1',
  space: '#fef9ec',
  tab: '#ffffff',
  text: '#0d3a57',
};

export const PALETTE_SWATCHES = {
  button: [
    '#118cd1',
    '#2563eb',
    '#0d9488',
    '#2f855a',
    '#16a34a',
    '#d96b27',
    '#ea580c',
    '#e11d48',
    '#db2777',
    '#7c3aed',
    '#4f46e5',
    '#1e293b',
  ],
  space: [
    '#fef9ec',
    '#ffffff',
    '#f8fafc',
    '#f4f8f2',
    '#eff6ff',
    '#fff5f8',
    '#fff8f0',
    '#f9f6ff',
    '#fefce8',
    '#f1f5f9',
    '#18181b',
    '#0b1220',
  ],
  tab: [
    '#ffffff',
    '#fef9ec',
    '#f8fafc',
    '#f0f9ff',
    '#f0fdf4',
    '#fdf2f8',
    '#fff7ed',
    '#f5f3ff',
    '#fefce8',
    '#e2e8f0',
    '#27272a',
    '#131d33',
  ],
};

export const APP_THEMES: AppThemeOption[] = [
  {
    id: 'classic',
    name: 'Classic Blue',
    subtitle: 'ฟ้า-ครีมออริจินัล สบายตาอ่านง่าย',
    emoji: '🧊',
    isDark: false,
    themeColor: '#118cd1',
    swatches: {
      bg: '#fef9ec',
      card: '#ffffff',
      primary: '#118cd1',
      accent: '#90d4ec',
      ink: '#0d3a57',
    },
  },
  {
    id: 'matcha',
    name: 'Matcha Latte',
    subtitle: 'เขียวมัทฉะละมุน สไตล์คาเฟ่ญี่ปุ่น',
    emoji: '🍵',
    isDark: false,
    themeColor: '#2f855a',
    swatches: {
      bg: '#f4f8f2',
      card: '#ffffff',
      primary: '#2f855a',
      accent: '#81c79f',
      ink: '#1b3a2b',
    },
  },
  {
    id: 'strawberry',
    name: 'Strawberry Milk',
    subtitle: 'ชมพูสตรอว์เบอร์รีสดใส น่ารัก',
    emoji: '🍓',
    isDark: false,
    themeColor: '#db2777',
    swatches: {
      bg: '#fff5f8',
      card: '#ffffff',
      primary: '#db2777',
      accent: '#f9a8d4',
      ink: '#501532',
    },
  },
  {
    id: 'thaitea',
    name: 'Thai Tea Sunset',
    subtitle: 'ส้มชาไทยอบอุ่น โดดเด่นสะดุดตา',
    emoji: '🧋',
    isDark: false,
    themeColor: '#d96b27',
    swatches: {
      bg: '#fff8f0',
      card: '#ffffff',
      primary: '#d96b27',
      accent: '#fdba74',
      ink: '#4a2511',
    },
  },
  {
    id: 'lavender',
    name: 'Taro Lavender',
    subtitle: 'ม่วงเผือกพาสเทล หรูหราทันสมัย',
    emoji: '🪻',
    isDark: false,
    themeColor: '#7c3aed',
    swatches: {
      bg: '#f9f6ff',
      card: '#ffffff',
      primary: '#7c3aed',
      accent: '#c4b5fd',
      ink: '#2e1065',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight Dark',
    subtitle: 'โหมดมืดถนอมสายตา เหมาะกับออกบูธกลางคืน',
    emoji: '🌙',
    isDark: true,
    themeColor: '#0b1220',
    swatches: {
      bg: '#0b1220',
      card: '#131d33',
      primary: '#0284c7',
      accent: '#38bdf8',
      ink: '#f1f5f9',
    },
  },
];

/* ---------- Color Helpers ---------- */

function normalizeHex(hex: string, fallback: string): string {
  const cleaned = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[1];
    const g = cleaned[2];
    const b = cleaned[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex, '#118cd1').slice(1);
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 * (1 - w) + r2 * w, g1 * (1 - w) + g2 * w, b1 * (1 - w) + b2 * w);
}

function getLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isDarkHex(hex: string): boolean {
  return getLuminance(hex) < 0.35;
}

const CUSTOM_CSS_VAR_KEYS = [
  '--bb-bg',
  '--bb-surface',
  '--bb-card',
  '--bb-pri',
  '--bb-pri-hover',
  '--bb-soft',
  '--bb-sky',
  '--bb-ink',
  '--bb-mut',
  '--bb-line',
  '--bb-btn-text',
] as const;

export function buildCustomCssVars(palette: CustomThemePalette): {
  vars: Record<string, string>;
  isDark: boolean;
  themeColor: string;
} {
  const button = normalizeHex(palette.button, DEFAULT_CUSTOM_PALETTE.button);
  const space = normalizeHex(palette.space, DEFAULT_CUSTOM_PALETTE.space);
  const tab = normalizeHex(palette.tab, DEFAULT_CUSTOM_PALETTE.tab);
  const text = normalizeHex(palette.text, DEFAULT_CUSTOM_PALETTE.text);

  const darkTab = isDarkHex(tab);
  const darkSpace = isDarkHex(space);

  const vars: Record<string, string> = {
    '--bb-pri': button,
    '--bb-pri-hover': mixHex(button, '#000000', 0.16),
    '--bb-soft': mixHex(button, tab, darkTab ? 0.75 : 0.88),
    '--bb-sky': mixHex(button, '#ffffff', 0.45),
    '--bb-bg': space,
    '--bb-surface': darkSpace ? mixHex(space, '#ffffff', 0.08) : mixHex(space, '#000000', 0.045),
    '--bb-card': tab,
    '--bb-line': darkTab ? mixHex(tab, '#ffffff', 0.16) : mixHex(space, '#000000', 0.1),
    '--bb-ink': text,
    '--bb-mut': mixHex(text, tab, 0.36),
    '--bb-btn-text': getLuminance(button) > 0.62 ? '#0d3a57' : '#ffffff',
  };

  return {
    vars,
    isDark: darkTab,
    themeColor: darkSpace ? space : button,
  };
}

export function isValidThemeId(val: unknown): val is AppThemeId {
  return (
    val === 'custom' ||
    (typeof val === 'string' && APP_THEMES.some((t) => t.id === val))
  );
}

export function getSavedThemeId(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeId(raw)) return raw;
  } catch {
    // ignore
  }
  return 'classic';
}

export function getSavedCustomPalette(): CustomThemePalette {
  try {
    const raw = localStorage.getItem(CUSTOM_PALETTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CustomThemePalette>;
      return {
        button: normalizeHex(parsed.button || '', DEFAULT_CUSTOM_PALETTE.button),
        space: normalizeHex(parsed.space || '', DEFAULT_CUSTOM_PALETTE.space),
        tab: normalizeHex(parsed.tab || '', DEFAULT_CUSTOM_PALETTE.tab),
        text: normalizeHex(parsed.text || '', DEFAULT_CUSTOM_PALETTE.text),
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_CUSTOM_PALETTE };
}

export function getPaletteForTheme(
  themeId: AppThemeId,
  customPalette?: CustomThemePalette
): CustomThemePalette {
  if (themeId === 'custom') {
    return customPalette ? { ...DEFAULT_CUSTOM_PALETTE, ...customPalette } : getSavedCustomPalette();
  }
  const preset = APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0];
  return {
    button: preset.swatches.primary,
    space: preset.swatches.bg,
    tab: preset.swatches.card,
    text: preset.swatches.ink,
  };
}

export function applyAppTheme(
  themeId?: AppThemeId | string,
  customPalette?: CustomThemePalette
): AppThemeId {
  const resolved: AppThemeId = isValidThemeId(themeId) ? themeId : 'classic';

  if (typeof document !== 'undefined') {
    const root = document.documentElement;

    if (resolved === 'custom') {
      const pal = customPalette || getSavedCustomPalette();
      const { vars, isDark, themeColor } = buildCustomCssVars(pal);
      root.setAttribute('data-theme', 'custom');
      if (isDark) {
        root.setAttribute('data-theme-dark', 'true');
      } else {
        root.removeAttribute('data-theme-dark');
      }
      Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));

      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', themeColor);

      try {
        localStorage.setItem(CUSTOM_PALETTE_STORAGE_KEY, JSON.stringify(pal));
        localStorage.setItem(CUSTOM_PALETTE_CSS_KEY, JSON.stringify({ vars, isDark, themeColor }));
      } catch {
        // ignore
      }
    } else {
      CUSTOM_CSS_VAR_KEYS.forEach((k) => root.style.removeProperty(k));
      const option = APP_THEMES.find((t) => t.id === resolved) || APP_THEMES[0];

      if (resolved === 'classic') {
        root.removeAttribute('data-theme');
        root.removeAttribute('data-theme-dark');
      } else {
        root.setAttribute('data-theme', resolved);
        if (option.isDark) {
          root.setAttribute('data-theme-dark', 'true');
        } else {
          root.removeAttribute('data-theme-dark');
        }
      }

      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', option.themeColor);
    }
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, resolved);
  } catch {
    // ignore
  }

  return resolved;
}
