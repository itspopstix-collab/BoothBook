export type AppThemeId = 'classic' | 'matcha' | 'strawberry' | 'thaitea' | 'lavender' | 'midnight';

export interface AppThemeOption {
  id: AppThemeId;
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

export function isValidThemeId(val: unknown): val is AppThemeId {
  return typeof val === 'string' && APP_THEMES.some((t) => t.id === val);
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

export function applyAppTheme(themeId?: AppThemeId | string): AppThemeId {
  const resolved: AppThemeId = isValidThemeId(themeId) ? themeId : 'classic';
  const option = APP_THEMES.find((t) => t.id === resolved) || APP_THEMES[0];

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (resolved === 'classic') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', resolved);
    }

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', option.themeColor);
    }
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, resolved);
  } catch {
    // ignore
  }

  return resolved;
}
