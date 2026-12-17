import React, { useMemo, useRef, useState } from 'react';
import {
  AppDatabaseState,
  AppTabKey,
  BeamEnvironment,
  BeamPaymentMode,
  CloudStorageBackend,
  ManagedAppUser,
  PaymentGatewayAccount,
  PaymentGatewayBrand,
  PaymentProviderId,
  SavedColorPattern,
} from '../types';
import { fetchAllPosSalesFromCloud } from '../services/posSync';
// import { PushNotificationCard } from './PushNotificationCard';
import {
  GATEWAY_BRAND_LABELS,
  encryptPaymentSecretViaWorker,
  getConfiguredGateways,
} from '../services/paymentVault';
import { hashPassword } from '../services/passwordHash';
import {
  clearAllLocalAppData,
  getStorageEngineLabel,
  isNativeApp,
} from '../services/nativeStorage';
import {
  AppThemeId,
  DEFAULT_CUSTOM_PALETTE,
  applyAppTheme,
  getPaletteForTheme,
  getSavedThemeId,
} from '../services/themes';
import { ColorSpectrumPicker } from './ColorSpectrumPicker';
import { resyncRangeAndVerifyCloud } from '../services/offlineSync';
import {
  DAY_PASS_PACKS,
  PurchasedPackageState,
  addPurchasedDayPack,
  calcTotalUsedEventDays,
  loadPurchasedPackage,
} from '../services/dayQuota';
import {
  connectAndCreateGoogleSheet,
  getGoogleClientId,
  saveGoogleClientId,
} from '../services/googleSheetsAuth';
import {
  Link2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  CloudUpload,
  CloudDownload,
  HardDrive,
  Database,
  FileSpreadsheet,
  Wifi,
  WifiOff,
  RefreshCw,
  ShieldCheck,
  Calendar,
  Crown,
  X,
  Check,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Info,
  Users,
  Plus,
  Trash2,
  Download,
  Upload,
  Palette,
  BookmarkPlus,
  Store,
  Mail,
  Phone,
  Camera,
  CreditCard,
  Eye,
  EyeOff,
  QrCode,
  Smartphone,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
  onPruneLocalState?: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
  onPushCloud?: () => Promise<void>;
  onPullCloud?: () => Promise<void>;
  onFlushOfflineQueue?: () => Promise<void>;
  onPendingCountChange?: (count: number) => void;
  pendingSyncCount?: number;
  isOnline?: boolean;
  cloudBusy?: boolean;
}

export const SettingsView: React.FC<Props> = ({
  state,
  onUpdateState,
  onPruneLocalState,
  onPushCloud,
  onPullCloud,
  onFlushOfflineQueue,
  onPendingCountChange,
  pendingSyncCount = 0,
  isOnline = true,
  cloudBusy,
}) => {
  // Sub-tab ภายในหน้าตั้งค่า
  const [settingsSubTab, setSettingsSubTab] = useState<'shop' | 'general' | 'payment' | 'users' | 'theme'>('shop');

  // Payment Gateway Settings (PromptPay + Multi-Gateway Add/Edit/Delete)
  const [paymentProvider, setPaymentProvider] = useState<PaymentProviderId>(
    state.settings.paymentConfig?.provider === 'beam'
      ? 'gateway'
      : state.settings.paymentConfig?.provider || 'promptpay_static'
  );
  const configuredGateways = useMemo(
    () => getConfiguredGateways(state.settings.paymentConfig),
    [state.settings.paymentConfig]
  );
  const defaultGatewayId =
    state.settings.paymentConfig?.defaultGatewayId || configuredGateways[0]?.id || '';

  // Form state for adding/editing one gateway channel
  const [showGatewayForm, setShowGatewayForm] = useState(false);
  const [editingGatewayId, setEditingGatewayId] = useState<string | null>(null);
  const [gatewayLabel, setGatewayLabel] = useState('');
  const [gatewayBrand, setGatewayBrand] = useState<PaymentGatewayBrand>('beam');
  const [paymentEnv, setPaymentEnv] = useState<BeamEnvironment>('sandbox');
  const [beamMode, setBeamMode] = useState<BeamPaymentMode>('bolt_terminal');
  const [gatewayMerchantId, setGatewayMerchantId] = useState('');
  const [gatewayPublicKey, setGatewayPublicKey] = useState('');
  const [gatewayTerminalId, setGatewayTerminalId] = useState('');
  // Ephemeral secret input ONLY (cleared immediately after Cloudflare Worker AES-256-GCM encryption)
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [encryptingPaymentKey, setEncryptingPaymentKey] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const isGatewaySelected = paymentProvider === 'gateway' || paymentProvider === 'beam';
  const editingGatewayAccount = useMemo(
    () => (editingGatewayId ? configuredGateways.find((g) => g.id === editingGatewayId) || null : null),
    [editingGatewayId, configuredGateways]
  );

  const handleOpenAddGatewayForm = () => {
    setEditingGatewayId(null);
    setGatewayLabel('');
    setGatewayBrand('beam');
    setPaymentEnv('sandbox');
    setBeamMode('bolt_terminal');
    setGatewayMerchantId('');
    setGatewayPublicKey('');
    setGatewayTerminalId('');
    setSecretKeyInput('');
    setShowSecretKey(false);
    setPaymentNotice(null);
    setShowGatewayForm(true);
  };

  const handleOpenEditGatewayForm = (acc: PaymentGatewayAccount) => {
    setEditingGatewayId(acc.id);
    setGatewayLabel(acc.label || '');
    setGatewayBrand(acc.brand);
    setPaymentEnv(acc.environment || 'sandbox');
    setBeamMode(acc.beamMode || 'bolt_terminal');
    setGatewayMerchantId(acc.merchantId || '');
    setGatewayPublicKey(acc.publicKey || '');
    setGatewayTerminalId(acc.terminalId || '');
    setSecretKeyInput('');
    setShowSecretKey(false);
    setPaymentNotice(null);
    setShowGatewayForm(true);
  };

  const handleSetDefaultGateway = (gatewayId: string) => {
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        paymentConfig: {
          ...(prev.settings.paymentConfig || { provider: 'gateway' }),
          provider: 'gateway',
          gateways: getConfiguredGateways(prev.settings.paymentConfig),
          defaultGatewayId: gatewayId,
        },
      },
    }));
    setPaymentNotice({ type: 'ok', msg: 'เปลี่ยนช่องทางค่าเริ่มต้นสำหรับ EDC เรียบร้อยแล้ว' });
  };

  const handleDeleteGateway = (acc: PaymentGatewayAccount) => {
    if (!window.confirm(`ต้องการลบช่องทาง "${acc.label}" ใช่หรือไม่?`)) return;
    onUpdateState((prev) => {
      const nextList = getConfiguredGateways(prev.settings.paymentConfig).filter((g) => g.id !== acc.id);
      const nextDefault =
        prev.settings.paymentConfig?.defaultGatewayId === acc.id
          ? nextList[0]?.id
          : prev.settings.paymentConfig?.defaultGatewayId || nextList[0]?.id;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          paymentConfig: {
            provider: prev.settings.paymentConfig?.provider || 'gateway',
            gateways: nextList,
            defaultGatewayId: nextDefault,
          },
        },
      };
    });
    if (editingGatewayId === acc.id) {
      setShowGatewayForm(false);
      setEditingGatewayId(null);
    }
    setPaymentNotice({ type: 'ok', msg: `ลบช่องทาง "${acc.label}" เรียบร้อยแล้ว` });
  };

  const handleSaveGatewayAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentNotice(null);

    if ((gatewayBrand === 'beam' || gatewayBrand === '2c2p') && !gatewayMerchantId.trim()) {
      setPaymentNotice({
        type: 'err',
        msg: `กรุณากรอก Merchant ID ของ ${gatewayBrand === 'beam' ? 'Beam' : '2C2P'} ก่อนบันทึก`,
      });
      return;
    }
    if ((gatewayBrand === 'opn' || gatewayBrand === 'stripe') && !gatewayPublicKey.trim()) {
      setPaymentNotice({
        type: 'err',
        msg: `กรุณากรอก ${gatewayBrand === 'opn' ? 'Public Key (pkey_...)' : 'Publishable Key (pk_...)'} ก่อนบันทึก`,
      });
      return;
    }
    if (gatewayBrand === 'beam' && beamMode === 'bolt_terminal' && !gatewayTerminalId.trim()) {
      setPaymentNotice({
        type: 'err',
        msg: 'กรุณากรอก Terminal ID ของเครื่อง Beam Bolt+ (หรือเปลี่ยนเป็นโหมด QR บนจอ)',
      });
      return;
    }

    const boundFieldsUnchanged = Boolean(
      editingGatewayAccount &&
        editingGatewayAccount.encryptedCredentials?.startsWith('v2.') &&
        editingGatewayAccount.brand === gatewayBrand &&
        editingGatewayAccount.environment === paymentEnv &&
        (editingGatewayAccount.merchantId || '') ===
          (gatewayBrand === 'beam' || gatewayBrand === '2c2p' ? gatewayMerchantId.trim() : '') &&
        (editingGatewayAccount.terminalId || '') ===
          (gatewayBrand === 'beam' && beamMode === 'bolt_terminal' ? gatewayTerminalId.trim() : '') &&
        (gatewayBrand !== 'beam' || (editingGatewayAccount.beamMode || 'bolt_terminal') === beamMode)
    );
    const trimmedSecret = secretKeyInput.trim();
    if (!trimmedSecret && !boundFieldsUnchanged) {
      setPaymentNotice({
        type: 'err',
        msg: editingGatewayAccount?.encryptedCredentials
          ? 'มีการเปลี่ยนโหมด (Sandbox/Production) หรือรหัสร้านค้า/เครื่อง กรุณากรอก API Key / Secret Key ใหม่อีกครั้งเพื่อเข้ารหัสใหม่'
          : 'กรุณากรอก API Key / Secret Key ก่อนบันทึก',
      });
      return;
    }

    let nextEncryptedCredentials = boundFieldsUnchanged
      ? editingGatewayAccount?.encryptedCredentials
      : undefined;
    let nextKeyHint = boundFieldsUnchanged ? editingGatewayAccount?.keyHint : undefined;
    let nextEncryptedAt = boundFieldsUnchanged ? editingGatewayAccount?.encryptedAt : undefined;

    if (trimmedSecret) {
      setEncryptingPaymentKey(true);
      try {
        const encrypted = await encryptPaymentSecretViaWorker({
          gatewayBrand,
          environment: paymentEnv,
          secretKey: trimmedSecret,
          merchantId:
            gatewayBrand === 'beam' || gatewayBrand === '2c2p'
              ? gatewayMerchantId.trim()
              : undefined,
          terminalId:
            gatewayBrand === 'beam' && beamMode === 'bolt_terminal'
              ? gatewayTerminalId.trim()
              : undefined,
          beamMode: gatewayBrand === 'beam' ? beamMode : undefined,
        });
        nextEncryptedCredentials = encrypted.encryptedCredentials;
        nextKeyHint = encrypted.keyHint;
        nextEncryptedAt = encrypted.encryptedAt;
        setSecretKeyInput('');
        setShowSecretKey(false);
      } catch (err: any) {
        setPaymentNotice({
          type: 'err',
          msg: err?.message || 'ไม่สามารถเข้ารหัสคีย์ได้ กรุณาลองใหม่อีกครั้ง',
        });
        return;
      } finally {
        setEncryptingPaymentKey(false);
      }
    }

    const cleanLabel = gatewayLabel.trim() || GATEWAY_BRAND_LABELS[gatewayBrand];
    const newAccount: PaymentGatewayAccount = {
      id: editingGatewayId || `gw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: cleanLabel,
      brand: gatewayBrand,
      environment: paymentEnv,
      beamMode: gatewayBrand === 'beam' ? beamMode : undefined,
      merchantId: gatewayBrand === 'beam' || gatewayBrand === '2c2p' ? gatewayMerchantId.trim() : undefined,
      publicKey: gatewayBrand === 'opn' || gatewayBrand === 'stripe' ? gatewayPublicKey.trim() : undefined,
      terminalId: gatewayBrand === 'beam' && beamMode === 'bolt_terminal' ? gatewayTerminalId.trim() : undefined,
      encryptedCredentials: nextEncryptedCredentials,
      keyHint: nextKeyHint,
      encryptedAt: nextEncryptedAt,
    };

    onUpdateState((prev) => {
      const existingList = getConfiguredGateways(prev.settings.paymentConfig);
      const nextList = editingGatewayId
        ? existingList.map((g) => (g.id === editingGatewayId ? newAccount : g))
        : [...existingList, newAccount];
      const nextDefault = prev.settings.paymentConfig?.defaultGatewayId || newAccount.id;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          paymentConfig: {
            provider: 'gateway',
            gateways: nextList,
            defaultGatewayId: nextDefault,
          },
        },
      };
    });

    setShowGatewayForm(false);
    setEditingGatewayId(null);
    setPaymentNotice({
      type: 'ok',
      msg: `${editingGatewayId ? 'อัปเดต' : 'เพิ่ม'}ช่องทาง "${cleanLabel}" (${paymentEnv === 'sandbox' ? 'Sandbox' : 'Production'}) เรียบร้อยแล้ว`,
    });
  };

  const handleSavePromptPayOnly = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        promptPayNumber: promptPayNumber.trim(),
        paymentConfig: {
          ...(prev.settings.paymentConfig || {}),
          provider: 'promptpay_static',
          gateways: getConfiguredGateways(prev.settings.paymentConfig),
          defaultGatewayId: prev.settings.paymentConfig?.defaultGatewayId,
        },
      },
    }));
    setPaymentNotice({
      type: 'ok',
      msg: 'บันทึกเบอร์ PromptPay เรียบร้อยแล้ว',
    });
  };

  // ข้อมูลร้านค้า (Shop Profile)
  const [shopEmail, setShopEmail] = useState(state.settings.shopEmail || '');
  const [shopPhone, setShopPhone] = useState(state.settings.shopPhone || '');
  const [shopLogo, setShopLogo] = useState(state.settings.shopLogo || '');
  const [shopProfileNotice, setShopProfileNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const shopLogoInputRef = useRef<HTMLInputElement | null>(null);

  const handleUploadShopLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ'));
          img.onload = () => {
            const MAX = 256;
            const scale = Math.min(1, MAX / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('ไม่สามารถประมวลผลรูปภาพได้'));
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const webp = canvas.toDataURL('image/webp', 0.82);
            resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.82));
          };
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      });
      setShopLogo(dataUrl);
      onUpdateState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          shopLogo: dataUrl,
        },
      }));
      setShopProfileNotice({ type: 'ok', msg: 'อัปโหลดรูปโปรไฟล์ร้านเรียบร้อยแล้ว' });
    } catch (err: any) {
      setShopProfileNotice({ type: 'err', msg: err?.message || 'อัปโหลดรูปไม่สำเร็จ' });
    }
  };

  const handleRemoveShopLogo = () => {
    setShopLogo('');
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        shopLogo: '',
      },
    }));
    setShopProfileNotice({ type: 'ok', msg: 'ลบรูปโปรไฟล์ร้านแล้ว' });
  };

  const handleSaveShopProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = shopName.trim() || 'BoothBook';
    setShopName(cleanName);
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        shopName: cleanName,
        shopEmail: shopEmail.trim(),
        shopPhone: shopPhone.trim(),
        shopLogo,
      },
    }));
    setShopProfileNotice({ type: 'ok', msg: 'บันทึกข้อมูลร้านค้าเรียบร้อยแล้ว' });
  };

  const activeThemeId: AppThemeId =
    (state.settings.themeId as AppThemeId) || getSavedThemeId();

  const currentPalette = useMemo(
    () => getPaletteForTheme(activeThemeId, state.settings.customPalette),
    [activeThemeId, state.settings.customPalette]
  );

  const savedColorPatterns = state.settings.savedColorPatterns || [];
  const [newPatternName, setNewPatternName] = useState('');
  const [activeColorPickerSlot, setActiveColorPickerSlot] = useState<
    'button' | 'space' | 'tab' | 'text' | null
  >(null);

  const handleUpdatePaletteSlot = (slot: 'button' | 'space' | 'tab' | 'text', hex: string) => {
    const nextPalette = {
      ...currentPalette,
      [slot]: hex,
    };
    applyAppTheme('custom', nextPalette);
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        themeId: 'custom',
        customPalette: nextPalette,
      },
    }));
  };

  const handleResetDefaultTheme = () => {
    applyAppTheme('classic', DEFAULT_CUSTOM_PALETTE);
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        themeId: 'classic',
        customPalette: { ...DEFAULT_CUSTOM_PALETTE },
      },
    }));
  };

  const handleSaveColorPattern = () => {
    if (savedColorPatterns.length >= 3) return;
    const trimmed = newPatternName.trim() || `Pattern ${savedColorPatterns.length + 1}`;
    const nextPattern: SavedColorPattern = {
      id: `pat-${Date.now()}`,
      name: trimmed,
      palette: { ...currentPalette },
      createdAt: new Date().toISOString().slice(0, 10),
    };
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        savedColorPatterns: [...(prev.settings.savedColorPatterns || []).slice(0, 2), nextPattern],
      },
    }));
    setNewPatternName('');
  };

  const handleApplySavedPattern = (pattern: SavedColorPattern) => {
    const nextPalette = { ...DEFAULT_CUSTOM_PALETTE, ...pattern.palette };
    applyAppTheme('custom', nextPalette);
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        themeId: 'custom',
        customPalette: nextPalette,
      },
    }));
  };

  const handleDeleteSavedPattern = (patternId: string) => {
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        savedColorPatterns: (prev.settings.savedColorPatterns || []).filter(
          (p) => p.id !== patternId
        ),
      },
    }));
  };

  // จัดการผู้ใช้งาน & สิทธิ์แท็บ (User Sub-tab)
  const ALL_TABS: { key: AppTabKey; label: string }[] = [
    { key: 'pos', label: 'แคชเชียร์ POS' },
    { key: 'events', label: 'ออกบูธ & P&L' },
    { key: 'recipes', label: 'สินค้า' },
    { key: 'warehouse', label: 'คลังวัตถุดิบ' },
    { key: 'price_groups', label: 'ราคา/Promotion' },
    { key: 'reports', label: 'รายงาน' },
    { key: 'settings', label: 'ตั้งค่า' },
  ];
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<string>('Staff');
  const [newUserTabs, setNewUserTabs] = useState<AppTabKey[]>(['pos']);
  const [showAddRoleInput, setShowAddRoleInput] = useState(false);
  const [draftRoleName, setDraftRoleName] = useState('');
  const [showAddUserModal, setShowAddUserModal] = useState(false);

  const availableRoles = useMemo(() => {
    const base = ['Owner', 'Staff'];
    const custom = state.settings.customRoles || [];
    return Array.from(new Set([...base, ...custom]));
  }, [state.settings.customRoles]);

  const handleAddCustomRole = () => {
    const trimmed = draftRoleName.trim();
    if (!trimmed) return;
    if (!availableRoles.includes(trimmed)) {
      onUpdateState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          customRoles: [...(prev.settings.customRoles || []), trimmed],
        },
      }));
    }
    setNewUserRole(trimmed);
    setDraftRoleName('');
    setShowAddRoleInput(false);
  };

  const handleNewUserRoleChange = (role: string) => {
    setNewUserRole(role);
    if (role.toLowerCase() === 'owner') {
      setNewUserTabs(ALL_TABS.map((t) => t.key));
    } else if (role.toLowerCase() === 'staff') {
      setNewUserTabs(['pos']);
    }
  };

  const handleToggleNewUserTab = (tab: AppTabKey) => {
    setNewUserTabs((prev) =>
      prev.includes(tab) ? prev.filter((t) => t !== tab) : [...prev, tab]
    );
  };

  const handleAddManagedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserName.trim() || !newUserEmail.trim()) return;
    const rawPw = newUserPassword.trim();
    const hashedPw = rawPw ? await hashPassword(rawPw) : undefined;
    const newUser: ManagedAppUser = {
      id: 'usr-' + Date.now(),
      name: newUserName.trim(),
      email: newUserEmail.trim(),
      password: hashedPw,
      role: newUserRole,
      allowedTabs: newUserTabs,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        users: [...(prev.settings.users || []), newUser],
      },
    }));
    setNewUserName('');
    setNewUserEmail('');
    setNewUserPassword('');
    setNewUserRole('Staff');
    setNewUserTabs(['pos']);
    setShowAddUserModal(false);
  };

  const handleUpdateManagedUserRole = (userId: string, role: string) => {
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        users: (prev.settings.users || []).map((u) =>
          u.id === userId && !u.isAdmin ? { ...u, role } : u
        ),
      },
    }));
  };

  const handleToggleManagedUserTab = (userId: string, tab: AppTabKey) => {
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        users: (prev.settings.users || []).map((u) => {
          if (u.id !== userId || u.isAdmin) return u;
          const exists = u.allowedTabs.includes(tab);
          return {
            ...u,
            allowedTabs: exists
              ? u.allowedTabs.filter((t) => t !== tab)
              : [...u.allowedTabs, tab],
          };
        }),
      },
    }));
  };

  const handleDeleteManagedUser = (userId: string, name: string) => {
    const target = (state.settings.users || []).find((u) => u.id === userId);
    if (target?.isAdmin) return;
    if (!window.confirm(`ต้องการลบผู้ใช้งาน "${name}" ใช่หรือไม่?`)) return;
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        users: (prev.settings.users || []).filter((u) => u.id !== userId || u.isAdmin),
      },
    }));
  };

  // Release 1: ใช้ Google Sheets เป็นหลักก่อน (comment Supabase ออกชั่วคราว)
  const [storageBackend, setStorageBackend] = useState<CloudStorageBackend>('google_sheets');
  const [sheetId, setSheetId] = useState(state.settings.sheetId);
  const [appsScriptUrl, setAppsScriptUrl] = useState(state.settings.appsScriptUrl);
  const [googleClientId, setGoogleClientId] = useState(() =>
    getGoogleClientId(state.settings.googleClientId)
  );
  const [googleConnecting, setGoogleConnecting] = useState(false);
  const [googleNotice, setGoogleNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [shopName, setShopName] = useState(state.settings.shopName);
  const [branchName, setBranchName] = useState(state.settings.branchName);
  const [promptPayNumber, setPromptPayNumber] = useState(state.settings.promptPayNumber || '');
  const [testStatus, setTestStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [testing, setTesting] = useState(false);

  // Export / Import Master Data และ Full Backup สำหรับย้ายเครื่อง
  const isNativeIos = isNativeApp();
  const masterFileInputRef = useRef<HTMLInputElement>(null);
  const fullBackupFileInputRef = useRef<HTMLInputElement>(null);
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [masterTransferNotice, setMasterTransferNotice] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  const handleExportFullBackup = () => {
    // ไม่ส่งออกข้อมูลผู้ใช้งาน (users / passwords) ติดไปในไฟล์ Backup เพื่อความปลอดภัย
    const { users: _omittedUsers, ...safeSettings } = state.settings;
    const safeState: AppDatabaseState = {
      ...state,
      settings: safeSettings,
    };
    const payload = {
      type: 'boothbook-full-backup',
      version: 2,
      exportedAt: new Date().toISOString(),
      data: safeState,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateTag = new Date().toISOString().slice(0, 10);
    a.download = `boothbook-full-backup-${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    const totalBills = (state.events || []).reduce((s, ev) => s + (ev.posSales?.length || 0), 0);
    setMasterTransferNotice({
      type: 'ok',
      msg: `สำรองข้อมูลทั้งหมดเรียบร้อย (${state.recipes.length} เมนู, ${state.events.length} บูธ, ${totalBills} บิลขาย POS · ไม่รวมบัญชีผู้ใช้งาน/รหัสผ่าน)`,
    });
  };

  const handleImportFullBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed?.type === 'boothbook-full-backup' && parsed?.data ? parsed.data : parsed;
      if (!data || typeof data !== 'object' || (!Array.isArray(data.recipes) && !Array.isArray(data.events))) {
        throw new Error('ไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์ Full Backup (.json) ที่ส่งออกจาก BoothBook');
      }
      const eventsCount = Array.isArray(data.events) ? data.events.length : 0;
      const billsCount = Array.isArray(data.events)
        ? data.events.reduce((s: number, ev: any) => s + (ev?.posSales?.length || 0), 0)
        : 0;
      const recipesCount = Array.isArray(data.recipes) ? data.recipes.length : 0;
      const confirmed = window.confirm(
        `ต้องการกู้คืนข้อมูลทั้งหมด (Master Data + Transactions) จากไฟล์นี้ใช่หรือไม่?\n` +
          `• เมนู/สูตร: ${recipesCount} รายการ\n` +
          `• งานออกบูธ: ${eventsCount} บูธ (${billsCount} บิลขาย POS)\n` +
          `(ข้อมูลในเครื่องจะถูกแทนที่ ยกเว้นบัญชีผู้ใช้งานของเครื่องนี้ที่จะคงไว้เหมือนเดิม)`
      );
      if (!confirmed) return;

      // คงบัญชีผู้ใช้งาน (users) ของเครื่องปัจจุบันไว้เสมอ ไม่นำเข้า/ทับบัญชีผู้ใช้จากไฟล์ Backup
      onUpdateState((prev) => ({
        ...(data as AppDatabaseState),
        settings: {
          ...((data as AppDatabaseState).settings || prev.settings),
          users: prev.settings.users,
        },
      }));
      if (data.settings?.shopName) setShopName(data.settings.shopName);
      if (data.settings?.branchName) setBranchName(data.settings.branchName);
      if (typeof data.settings?.promptPayNumber === 'string') {
        setPromptPayNumber(data.settings.promptPayNumber);
      }
      if (typeof data.settings?.sheetId === 'string') setSheetId(data.settings.sheetId);
      if (typeof data.settings?.appsScriptUrl === 'string') {
        setAppsScriptUrl(data.settings.appsScriptUrl);
      }
      if (data.settings?.storageBackend) setStorageBackend(data.settings.storageBackend);
      setMasterTransferNotice({
        type: 'ok',
        msg: `กู้คืนข้อมูลทั้งหมดสำเร็จ! (${recipesCount} เมนู, ${eventsCount} บูธ, ${billsCount} บิลขาย POS)`,
      });
    } catch (err: any) {
      setMasterTransferNotice({
        type: 'err',
        msg: err?.message || 'ไม่สามารถอ่านไฟล์ Full Backup ได้',
      });
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDeletingAccount(true);
    try {
      await clearAllLocalAppData();
      window.location.reload();
    } catch {
      setDeletingAccount(false);
    }
  };

  const handleExportMasterData = () => {
    const payload = {
      type: 'boothbook-master-data',
      version: 1,
      exportedAt: new Date().toISOString(),
      masterData: {
        shopName: state.settings.shopName,
        branchName: state.settings.branchName,
        shopLogo: state.settings.shopLogo || '',
        shopEmail: state.settings.shopEmail || '',
        shopPhone: state.settings.shopPhone || '',
        promptPayNumber: state.settings.promptPayNumber || '',
        priceCategories: state.settings.priceCategories,
        categories: state.categories || [],
        sellingOptions: state.sellingOptions || [],
        promotions: state.promotions || [],
        savedReports: state.savedReports || [],
        customRoles: state.settings.customRoles || [],
        ingredients: state.ingredients || [],
        ingredientLots: state.ingredientLots || [],
        packagingItems: state.packagingItems || [],
        packagingLots: state.packagingLots || [],
        recipes: state.recipes || [],
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateTag = new Date().toISOString().slice(0, 10);
    a.download = `boothbook-master-data-${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setMasterTransferNotice({
      type: 'ok',
      msg: `ส่งออกไฟล์ Master Data เรียบร้อย (${state.recipes.length} เมนู, ${state.ingredients.length} วัตถุดิบ, ${state.packagingItems.length} Consumables)`,
    });
  };

  const handleImportMasterData = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const md =
        parsed?.type === 'boothbook-master-data' && parsed?.masterData
          ? parsed.masterData
          : parsed;

      if (
        !md ||
        !Array.isArray(md.recipes) ||
        !Array.isArray(md.ingredients)
      ) {
        throw new Error('ไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์ .json ที่ส่งออกจาก BoothBook');
      }

      const recipesCount = md.recipes.length;
      const ingCount = md.ingredients.length;
      const pkgCount = Array.isArray(md.packagingItems) ? md.packagingItems.length : 0;

      const confirmed = window.confirm(
        `ต้องการนำเข้า Master Data จากไฟล์นี้ใช่หรือไม่?\n` +
          `- เมนู & สูตร: ${recipesCount} รายการ\n` +
          `- วัตถุดิบ: ${ingCount} รายการ\n` +
          `- สินค้า Consumables: ${pkgCount} รายการ\n\n` +
          `(ข้อมูล Master Data เดิมในเครื่องนี้จะถูกแทนที่ ยกเว้นบัญชีผู้ใช้งานที่จะคงไว้เหมือนเดิม)`
      );
      if (!confirmed) return;

      onUpdateState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          shopName: typeof md.shopName === 'string' && md.shopName.trim() ? md.shopName : prev.settings.shopName,
          branchName: typeof md.branchName === 'string' && md.branchName.trim() ? md.branchName : prev.settings.branchName,
          shopLogo: typeof md.shopLogo === 'string' ? md.shopLogo : prev.settings.shopLogo,
          shopEmail: typeof md.shopEmail === 'string' ? md.shopEmail : prev.settings.shopEmail,
          shopPhone: typeof md.shopPhone === 'string' ? md.shopPhone : prev.settings.shopPhone,
          promptPayNumber:
            typeof md.promptPayNumber === 'string' ? md.promptPayNumber : prev.settings.promptPayNumber,
          priceCategories: Array.isArray(md.priceCategories)
            ? md.priceCategories
            : prev.settings.priceCategories,
          users: prev.settings.users,
          customRoles: Array.isArray(md.customRoles) ? md.customRoles : prev.settings.customRoles,
        },
        ingredients: md.ingredients,
        ingredientLots: Array.isArray(md.ingredientLots) ? md.ingredientLots : [],
        packagingItems: Array.isArray(md.packagingItems) ? md.packagingItems : [],
        packagingLots: Array.isArray(md.packagingLots) ? md.packagingLots : [],
        categories: Array.isArray(md.categories) ? md.categories : prev.categories,
        sellingOptions: Array.isArray(md.sellingOptions) ? md.sellingOptions : prev.sellingOptions,
        promotions: Array.isArray(md.promotions) ? md.promotions : prev.promotions,
        savedReports: Array.isArray(md.savedReports) ? md.savedReports : prev.savedReports,
        recipes: md.recipes,
      }));

      if (typeof md.shopName === 'string' && md.shopName.trim()) setShopName(md.shopName);
      if (typeof md.branchName === 'string' && md.branchName.trim()) setBranchName(md.branchName);
      if (typeof md.promptPayNumber === 'string') setPromptPayNumber(md.promptPayNumber);

      setMasterTransferNotice({
        type: 'ok',
        msg: `นำเข้า Master Data สำเร็จ! (${recipesCount} เมนู, ${ingCount} วัตถุดิบ, ${pkgCount} Consumables)`,
      });
    } catch (err: any) {
      setMasterTransferNotice({
        type: 'err',
        msg: err?.message || 'ไม่สามารถอ่านไฟล์ Master Data ได้',
      });
    }
  };

  // Modal เลือกแพ็กเกจ (UI Preview / Mockup)
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [selectedBoothPack, setSelectedBoothPack] = useState<string>('day-30');
  const [selectedBoothQty, setSelectedBoothQty] = useState<number>(1);
  const [selectedStoragePlan, setSelectedStoragePlan] = useState<string>('gs-free');
  const boothCarouselRef = useRef<HTMLDivElement>(null);
  const storageCarouselRef = useRef<HTMLDivElement>(null);
  const slideCarousel = (ref: React.RefObject<HTMLDivElement | null>, dir: 'left' | 'right') => {
    if (!ref.current) return;
    ref.current.scrollBy({ left: dir === 'left' ? -240 : 240, behavior: 'smooth' });
  };
  const [purchasedPackage, setPurchasedPackage] = useState<PurchasedPackageState | null>(() =>
    loadPurchasedPackage()
  );

  const usedEventDays = useMemo(() => calcTotalUsedEventDays(state.events || []), [state.events]);

  const STORAGE_PLANS = [
    { id: 'gs-free', provider: 'Google Sheets', label: 'ไม่จำกัดบิล', desc: 'เก็บลง Google Sheet ของร้านเอง', price: 0, badge: 'ฟรี', quota: 'unlimited' as number | 'unlimited' },
    // Release 1: ซ่อนแพ็กเกจ Supabase Cloud ไว้ก่อน
    // { id: 'sb-500', provider: 'Supabase Cloud', label: '500 บิล', desc: 'ซิงค์ไว แยกสิทธิ์ Owner / Staff', price: 29, quota: 500 as number | 'unlimited' },
    // { id: 'sb-1000', provider: 'Supabase Cloud', label: '1,000 บิล', desc: 'เหมาะกับงาน 3–7 บูธ', price: 49, quota: 1000 as number | 'unlimited' },
    // { id: 'sb-2000', provider: 'Supabase Cloud', label: '2,000 บิล', desc: 'ออกบูธต่อเนื่องหลายงาน', price: 89, quota: 2000 as number | 'unlimited' },
    // { id: 'sb-unlimited', provider: 'Supabase Cloud', label: 'Unlimited ตลอดชีพ', desc: 'ไม่จำกัดจำนวนบิล ใช้งานได้ตลอดไป', price: 149, badge: 'แนะนำ', quota: 'unlimited' as number | 'unlimited' },
  ];

  const activeBoothObj = DAY_PASS_PACKS.find((p) => p.id === selectedBoothPack) || DAY_PASS_PACKS[0];
  const activeStorageObj = STORAGE_PLANS.find((p) => p.id === selectedStoragePlan) || STORAGE_PLANS[0];
  const totalAddedDays = activeBoothObj.quota * selectedBoothQty;
  const totalPackagePrice = activeBoothObj.price * selectedBoothQty + activeStorageObj.price;

  const handleConfirmMockPackage = () => {
    const nextPkg = addPurchasedDayPack(activeBoothObj, activeStorageObj, selectedBoothQty);
    setPurchasedPackage(nextPkg);
    // สลับระบบเก็บข้อมูลให้ตรงกับแพ็กเกจที่เลือกอัตโนมัติ
    handleSelectBackend(activeStorageObj.id === 'gs-free' ? 'google_sheets' : 'supabase');
    setShowPackageModal(false);
  };

  // State สำหรับฟีเจอร์ Resync & ล้างข้อมูลเก่าในเครื่อง (รวมขั้นตอน Sync + ลบในปุ่มเดียว)
  const [syncingAndPruning, setSyncingAndPruning] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const [pruneStartDate, setPruneStartDate] = useState<string>('2020-01-01');
  const [pruneEndDate, setPruneEndDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });

  const matchingLocalOrdersCount = useMemo(() => {
    if (!pruneStartDate || !pruneEndDate) return 0;
    let count = 0;
    for (const ev of state.events || []) {
      for (const s of ev.posSales || []) {
        const dt = (s.date || '').slice(0, 10);
        if (dt && dt >= pruneStartDate && dt <= pruneEndDate) count++;
      }
    }
    return count;
  }, [state.events, pruneStartDate, pruneEndDate]);

  const totalLocalOrdersCount = useMemo(() => {
    return (state.events || []).reduce((sum, ev) => sum + (ev.posSales?.length || 0), 0);
  }, [state.events]);

  const setPresetOlderThanDays = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    setPruneStartDate('2020-01-01');
    setPruneEndDate(d.toISOString().slice(0, 10));
  };

  const handleResyncAndPrune = async () => {
    if (!isOnline) {
      setCleanupNotice({
        type: 'err',
        msg: 'ต้องเชื่อมต่ออินเทอร์เน็ตก่อนเท่านั้น จึงจะ Sync และล้างข้อมูลในเครื่องได้',
      });
      return;
    }
    if (matchingLocalOrdersCount === 0) {
      setCleanupNotice({ type: 'err', msg: 'ไม่พบรายการขายในช่วงวันที่ที่เลือก' });
      return;
    }

    const ok = window.confirm(
      `ยืนยัน Sync และคืนความจำเครื่องสำหรับรายการวันที่ ${pruneStartDate} ถึง ${pruneEndDate} (${matchingLocalOrdersCount.toLocaleString()} รายการ)?\n\n• ระบบจะซิงค์ข้อมูลในช่วงเวลานี้ขึ้น ${activeBackendLabel} ให้ครบก่อน\n• จากนั้นจึงจะลบรายการที่ซิงค์แล้วออกจากหน่วยความจำเครื่องนี้ (ข้อมูลบน ${activeBackendLabel} ยังอยู่ครบ 100%)`
    );
    if (!ok) return;

    setSyncingAndPruning(true);
    setCleanupNotice(null);
    try {
      // 1. หลังบ้าน: Sync (Upsert ตาม Primary Key) รายการในช่วงเวลาที่เลือกขึ้น Cloud ก่อน
      const res = await resyncRangeAndVerifyCloud(state, pruneStartDate, pruneEndDate);
      onPendingCountChange?.(res.remainingOrders);
      if (!res.ok) {
        setCleanupNotice({
          type: 'err',
          msg: res.error || 'Sync ข้อมูลไม่สำเร็จ ระบบจึงยังไม่ลบรายการในเครื่อง',
        });
        return;
      }

      // 2. หลังบ้าน: เมื่อ Sync สำเร็จครบถ้วนแล้ว ค่อยลบรายการในช่วงนั้นออกจากเครื่อง
      const pruneFn = onPruneLocalState || onUpdateState;
      pruneFn((prev) => ({
        ...prev,
        events: (prev.events || []).map((ev) => ({
          ...ev,
          posSales: (ev.posSales || []).filter((s) => {
            const dt = (s.date || '').slice(0, 10);
            return !(dt && dt >= pruneStartDate && dt <= pruneEndDate);
          }),
        })),
      }));

      setCleanupNotice({
        type: 'ok',
        msg: `Sync ขึ้น ${res.backendLabel} และคืนความจำเครื่องเรียบร้อยแล้ว ${matchingLocalOrdersCount.toLocaleString()} รายการ (ข้อมูลบน ${res.backendLabel} อยู่ครบ 100%)`,
      });
    } finally {
      setSyncingAndPruning(false);
    }
  };

  const activeBackendLabel = storageBackend === 'google_sheets' ? 'Google Sheets' : 'Supabase';

  const handleSelectBackend = (backend: CloudStorageBackend) => {
    setStorageBackend(backend);
    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        storageBackend: backend,
      },
    }));
  };

  const handleOneClickConnectGoogleSheet = async () => {
    if (!isOnline) {
      setGoogleNotice({ type: 'err', msg: 'กรุณาเชื่อมต่ออินเทอร์เน็ตก่อนเชื่อมต่อ Google Sheet' });
      return;
    }
    setGoogleConnecting(true);
    setGoogleNotice(null);
    try {
      if (googleClientId.trim()) {
        saveGoogleClientId(googleClientId.trim());
      }
      const res = await connectAndCreateGoogleSheet(state, googleClientId.trim());
      setSheetId(res.spreadsheetId);
      onUpdateState((prev) => {
        const baseState =
          res.existingSheetFound && res.restoredState ? res.restoredState : prev;
        return {
          ...baseState,
          settings: {
            ...baseState.settings,
            storageBackend: 'google_sheets',
            sheetId: res.spreadsheetId,
            googleSheetUrl: res.spreadsheetUrl,
            googleAccountEmail: res.email,
            googleClientId: googleClientId.trim() || baseState.settings.googleClientId,
          },
        };
      });
      setStorageBackend('google_sheets');
      setGoogleNotice({
        type: 'ok',
        msg: res.existingSheetFound
          ? `พบ Google Sheet เดิมของบัญชีนี้แล้ว! (${res.email || 'Google Account'}) เชื่อมต่อและดึงข้อมูลล่าสุดเรียบร้อย`
          : `สร้าง Google Sheet อัตโนมัติสำเร็จ! (${res.email || 'Google Account'}) พร้อมซิงค์ออเดอร์และสำรองข้อมูลแล้ว`,
      });
    } catch (err: any) {
      setGoogleNotice({
        type: 'err',
        msg: err?.message || 'เชื่อมต่อ Google Sheet ไม่สำเร็จ',
      });
    } finally {
      setGoogleConnecting(false);
    }
  };

  const resolvedGoogleSheetUrl =
    state.settings.googleSheetUrl ||
    (state.settings.sheetId
      ? `https://docs.google.com/spreadsheets/d/${state.settings.sheetId}/edit`
      : '');

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    let cleanedSheetId = sheetId.trim();
    const match = cleanedSheetId.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (match && match[1]) {
      cleanedSheetId = match[1];
      setSheetId(cleanedSheetId);
    }

    onUpdateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        storageBackend,
        sheetId: cleanedSheetId,
        appsScriptUrl: appsScriptUrl.trim(),
        shopName: shopName.trim() || 'BoothBook',
        branchName: branchName.trim() || 'Main',
        promptPayNumber: promptPayNumber.trim(),
      },
    }));

    setTestStatus({
      type: 'ok',
      msg: `บันทึกการตั้งค่าลงเครื่องและเตรียมซิงค์กับ ${activeBackendLabel} เรียบร้อยแล้ว`,
    });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestStatus(null);
    try {
      const res = await fetchAllPosSalesFromCloud({
        sheetId: sheetId.trim(),
        appsScriptUrl: appsScriptUrl.trim(),
        shopName,
        branchName,
      });
      setTestStatus({
        type: 'ok',
        msg: `เชื่อมต่อ POS สำเร็จ (${res.source}) — พบข้อมูลการขายทั้งหมด ${res.sales.length} ชิ้น`,
      });
    } catch (err) {
      setTestStatus({
        type: 'err',
        msg: `ไม่สามารถเชื่อมต่อได้: ${String(err)}`,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-6 items-start">
      {/* Side Sub-tab Bar */}
      <div className="w-full lg:w-60 shrink-0 bg-white rounded-2xl p-2 sm:p-3 shadow-sm border border-[#eae3cf] flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => setSettingsSubTab('shop')}
          className={`shrink-0 whitespace-nowrap lg:w-full inline-flex items-center gap-2 px-3 sm:px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer text-left ${
            settingsSubTab === 'shop'
              ? 'bg-[#118cd1] text-white shadow-sm'
              : 'text-[#6b8799] hover:bg-[#fef9ec] hover:text-[#0d3a57]'
          }`}
        >
          <Store className="w-4 h-4 shrink-0" />
          <span>ข้อมูลร้านค้า</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsSubTab('general')}
          className={`shrink-0 whitespace-nowrap lg:w-full inline-flex items-center gap-2 px-3 sm:px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer text-left ${
            settingsSubTab === 'general'
              ? 'bg-[#118cd1] text-white shadow-sm'
              : 'text-[#6b8799] hover:bg-[#fef9ec] hover:text-[#0d3a57]'
          }`}
        >
          <HardDrive className="w-4 h-4 shrink-0" />
          <span>ตั้งค่าทั่วไป &amp; Cloud</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsSubTab('payment')}
          className={`shrink-0 whitespace-nowrap lg:w-full inline-flex items-center gap-2 px-3 sm:px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer text-left ${
            settingsSubTab === 'payment'
              ? 'bg-[#118cd1] text-white shadow-sm'
              : 'text-[#6b8799] hover:bg-[#fef9ec] hover:text-[#0d3a57]'
          }`}
        >
          <CreditCard className="w-4 h-4 shrink-0" />
          <span>Payment</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsSubTab('users')}
          className={`shrink-0 whitespace-nowrap lg:w-full inline-flex items-center gap-2 px-3 sm:px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer text-left ${
            settingsSubTab === 'users'
              ? 'bg-[#118cd1] text-white shadow-sm'
              : 'text-[#6b8799] hover:bg-[#fef9ec] hover:text-[#0d3a57]'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>User ({(state.settings.users || []).length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsSubTab('theme')}
          className={`shrink-0 whitespace-nowrap lg:w-full inline-flex items-center gap-2 px-3 sm:px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer text-left ${
            settingsSubTab === 'theme'
              ? 'bg-[#118cd1] text-white shadow-sm'
              : 'text-[#6b8799] hover:bg-[#fef9ec] hover:text-[#0d3a57]'
          }`}
        >
          <Palette className="w-4 h-4 shrink-0" />
          <span>ธีม &amp; สีร้าน</span>
        </button>
      </div>

      {/* Main Content */}
      <div className="flex-1 w-full min-w-0 space-y-6">
      {settingsSubTab === 'shop' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveShopProfile}
            className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-6"
          >
            <div>
              <h3 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
                <Store className="w-5 h-5 text-[#118cd1]" />
                ข้อมูลร้านค้า (Shop Profile)
              </h3>
              <p className="text-xs text-[#6b8799] mt-0.5">
                จัดการรูปโปรไฟล์ร้าน ชื่อร้าน อีเมล และเบอร์โทรติดต่อ (รูปและชื่อร้านจะแสดงที่แถบเมนูด้านซ้ายทันที)
              </p>
            </div>

            {/* อัปโหลดรูปโปรไฟล์ร้าน */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 p-4 rounded-2xl bg-[#fef9ec]/60 border border-[#eae3cf]">
              <div className="relative w-24 h-24 rounded-2xl overflow-hidden shrink-0 border-2 border-white shadow-sm bg-[#118cd1] flex items-center justify-center">
                {shopLogo ? (
                  <img
                    src={shopLogo}
                    alt={shopName || 'Shop Logo'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-white font-black text-2xl">BB</span>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-sm font-extrabold text-[#0d3a57]">รูปโปรไฟล์ร้านค้า</div>
                <p className="text-xs text-[#6b8799]">
                  รองรับไฟล์ JPG, PNG, WebP (ระบบจะย่อขนาดให้อัตโนมัติเพื่อให้โหลดเร็วและประหยัดพื้นที่)
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    ref={shopLogoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadShopLogo}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => shopLogoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-4 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
                  >
                    <Camera className="w-4 h-4" /> อัปโหลดรูปโปรร้าน
                  </button>
                  {shopLogo && (
                    <button
                      type="button"
                      onClick={handleRemoveShopLogo}
                      className="inline-flex items-center gap-1.5 bg-white hover:bg-rose-50 text-rose-500 border border-rose-200 font-bold px-3.5 py-2 rounded-xl text-xs transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> ลบรูป
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* ฟอร์ม ชื่อร้าน / Email / Tel */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                  ชื่อร้านค้า *
                </label>
                <div className="relative">
                  <Store className="w-4 h-4 text-[#6b8799] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="เช่น BoothBook Cafe, ร้านกาแฟสด"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                  Email ร้านค้า
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#6b8799] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={shopEmail}
                    onChange={(e) => setShopEmail(e.target.value)}
                    placeholder="shop@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                  เบอร์โทรติดต่อ (Tel)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#6b8799] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={shopPhone}
                    onChange={(e) => setShopPhone(e.target.value)}
                    placeholder="08x-xxx-xxxx"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              </div>
            </div>

            {shopProfileNotice && (
              <div
                className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
                  shopProfileNotice.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {shopProfileNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{shopProfileNotice.msg}</span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-extrabold px-5 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
              >
                <Check className="w-4 h-4" /> บันทึกข้อมูลร้านค้า
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsSubTab === 'payment' && (
        <div className="space-y-6">
          {/* เลือกรูปแบบการรับชำระเงิน */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-5">
            <div>
              <h2 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#118cd1]" />
                ตั้งค่าช่องทางรับชำระเงิน (Payment)
              </h2>
              <p className="text-xs text-[#6b8799] mt-1">
                ตั้งค่าพร้อมเพย์ปกติ และเพิ่มช่องทาง Payment Gateway / เครื่องรับชำระเงินสำหรับปุ่ม EDC ในหน้า POS
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  setPaymentProvider('promptpay_static');
                  setPaymentNotice(null);
                }}
                className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer space-y-1.5 ${
                  paymentProvider === 'promptpay_static'
                    ? 'border-[#118cd1] bg-[#e8f5fd]/60 shadow-xs'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40 hover:border-[#90d4ec]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-[#0d3a57]">
                    <QrCode className="w-4 h-4 text-[#118cd1]" />
                    <span>PromptPay QR ปกติ</span>
                  </div>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    ค่าธรรมเนียม 0%
                  </span>
                </div>
                <p className="text-xs text-[#6b8799] leading-relaxed">
                  สร้าง QR PromptPay ระบุยอดเงินบนจอ iPad/มือถือ เงินเข้าบัญชีร้านโดยตรง พนักงานกดยืนยันรับเงินเอง
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPaymentProvider('gateway');
                  setPaymentNotice(null);
                }}
                className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer space-y-1.5 ${
                  isGatewaySelected
                    ? 'border-[#118cd1] bg-[#e8f5fd]/60 shadow-xs'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40 hover:border-[#90d4ec]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-[#0d3a57]">
                    <Smartphone className="w-4 h-4 text-[#118cd1]" />
                    <span>Payment Gateway / เครื่องรับชำระเงิน</span>
                  </div>
                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-[#118cd1]/15 text-[#118cd1]">
                    ปิดบิลอัตโนมัติ ({configuredGateways.length})
                  </span>
                </div>
                <p className="text-xs text-[#6b8799] leading-relaxed">
                  เพิ่มผู้ให้บริการได้มากกว่า 1 ช่องทาง (Beam, Opn, Stripe, 2C2P) เพื่อเลือกใช้งานผ่านปุ่ม EDC หน้า POS
                </p>
              </button>
            </div>
          </div>

          {/* ตั้งค่าเฉพาะของ PromptPay ปกติ */}
          {paymentProvider === 'promptpay_static' && (
            <form
              onSubmit={handleSavePromptPayOnly}
              className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4"
            >
              <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#118cd1]" />
                ข้อมูลพร้อมเพย์ของร้าน
              </h3>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                  เบอร์พร้อมเพย์ / เลขบัตรประชาชน / เลขผู้เสียภาษี
                </label>
                <input
                  type="text"
                  value={promptPayNumber}
                  onChange={(e) => setPromptPayNumber(e.target.value)}
                  placeholder="เช่น 0812345678 หรือ 1234567890123"
                  className="w-full max-w-md px-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                />
                <p className="text-[11px] text-[#6b8799] mt-1">
                  ใช้สำหรับสร้าง QR Code พร้อมยอดเงินอัตโนมัติเมื่อเลือกช่องทาง QR ในหน้าแคชเชียร์ POS
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-extrabold px-5 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
                >
                  <Check className="w-4 h-4" /> บันทึกเบอร์พร้อมเพย์
                </button>
              </div>
            </form>
          )}

          {/* รายการช่องทาง Payment Gateway ที่เพิ่มไว้ + ปุ่ม + เพิ่มช่องทาง */}
          {isGatewaySelected && (
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#118cd1]" />
                    ช่องทางผู้ให้บริการที่เพิ่มไว้ ({configuredGateways.length})
                  </h3>
                  <p className="text-xs text-[#6b8799] mt-0.5">
                    สามารถเพิ่มได้หลายช่องทางหรือหลายเครื่อง แล้วเลือกใช้ได้ทันทีจากปุ่ม EDC ในหน้า POS
                  </p>
                </div>
                {!showGatewayForm && (
                  <button
                    type="button"
                    onClick={handleOpenAddGatewayForm}
                    className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-extrabold px-4 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> เพิ่มช่องทาง
                  </button>
                )}
              </div>

              {/* รายการช่องทางที่บันทึกไว้แล้ว */}
              {configuredGateways.length === 0 && !showGatewayForm ? (
                <div className="rounded-2xl bg-[#fef9ec] border border-dashed border-[#eae3cf] p-6 text-center space-y-2.5">
                  <div className="text-sm font-extrabold text-[#0d3a57]">
                    ยังไม่มีช่องทาง Payment Gateway ที่เพิ่มไว้
                  </div>
                  <p className="text-xs text-[#6b8799]">
                    กดปุ่ม &ldquo;+ เพิ่มช่องทาง&rdquo; เพื่อเพิ่มผู้ให้บริการ เช่น Beam / Bolt+, Opn (Omise), Stripe หรือ 2C2P
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenAddGatewayForm}
                    className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-extrabold px-4 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> เพิ่มช่องทางแรก
                  </button>
                </div>
              ) : (
                configuredGateways.length > 0 && (
                  <div className="space-y-2.5">
                    {configuredGateways.map((acc) => {
                      const isDefault = acc.id === defaultGatewayId;
                      return (
                        <div
                          key={acc.id}
                          className={`p-4 rounded-2xl border-2 flex flex-wrap items-center justify-between gap-3 transition ${
                            isDefault
                              ? 'border-[#118cd1]/50 bg-[#e8f5fd]/40'
                              : 'border-[#eae3cf] bg-[#fef9ec]/40'
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-extrabold text-sm text-[#0d3a57] truncate">
                                {acc.label}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#118cd1]/15 text-[#118cd1]">
                                {GATEWAY_BRAND_LABELS[acc.brand]}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                  acc.environment === 'production'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {acc.environment === 'production' ? 'Production' : 'Sandbox'}
                              </span>
                              {isDefault && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#0d3a57] text-white">
                                  ค่าเริ่มต้น
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6b8799] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              {acc.merchantId && <span>Merchant: {acc.merchantId}</span>}
                              {acc.publicKey && <span>Key: {acc.publicKey.slice(0, 14)}…</span>}
                              {acc.terminalId && <span>Terminal: {acc.terminalId}</span>}
                              {acc.brand === 'beam' && (
                                <span>
                                  โหมด: {acc.beamMode === 'screen_qr' ? 'Dynamic QR บนจอ' : 'เครื่อง Bolt+'}
                                </span>
                              )}
                              {acc.keyHint && (
                                <span className="text-emerald-700 font-bold">
                                  Secret: {acc.keyHint}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {!isDefault && (
                              <button
                                type="button"
                                onClick={() => handleSetDefaultGateway(acc.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#e8f5fd] border border-[#eae3cf] text-[11px] font-bold text-[#0d3a57] cursor-pointer"
                              >
                                ตั้งเป็นค่าเริ่มต้น
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenEditGatewayForm(acc)}
                              className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#fef9ec] border border-[#eae3cf] text-xs font-bold text-[#118cd1] cursor-pointer"
                            >
                              แก้ไข
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteGateway(acc)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                              title="ลบช่องทางนี้"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {/* ฟอร์มเพิ่ม / แก้ไข ช่องทาง Payment Gateway */}
              {showGatewayForm && (() => {
                const providerMeta: Record<
                  PaymentGatewayBrand,
                  {
                    title: string;
                    subtitle: string;
                    dashboardLabel: string;
                    dashboardUrl: string;
                    docsUrl: string;
                    secretLabel: string;
                    secretPlaceholder: string;
                  }
                > = {
                  beam: {
                    title: 'ตั้งค่า Beam / Bolt+ API',
                    subtitle: 'นำค่าจากหน้า Beam Lighthouse → เมนู </> นักพัฒนา (Developers) มากรอกด้านล่าง',
                    dashboardLabel: 'Beam Lighthouse',
                    dashboardUrl: 'https://lighthouse.beamcheckout.com',
                    docsUrl: 'https://docs.beamcheckout.com/get-started/introduction',
                    secretLabel: 'Beam API Key *',
                    secretPlaceholder: 'ใส่ Beam API Key',
                  },
                  opn: {
                    title: 'ตั้งค่า Opn Payments (Omise) API',
                    subtitle: 'นำค่า Public Key และ Secret Key จากหน้า Opn / Omise Dashboard → API Keys',
                    dashboardLabel: 'Opn Dashboard',
                    dashboardUrl: 'https://dashboard.omise.co',
                    docsUrl: 'https://docs.omise.co/documents-api',
                    secretLabel: 'Secret Key (skey_...) *',
                    secretPlaceholder: 'skey_test_... หรือ skey_live_...',
                  },
                  stripe: {
                    title: 'ตั้งค่า Stripe API (PromptPay Thailand)',
                    subtitle: 'นำค่า Publishable Key และ Secret Key จากหน้า Stripe Dashboard → Developers → API keys',
                    dashboardLabel: 'Stripe Dashboard',
                    dashboardUrl: 'https://dashboard.stripe.com/apikeys',
                    docsUrl: 'https://docs.stripe.com/api',
                    secretLabel: 'Secret Key (sk_...) *',
                    secretPlaceholder: 'sk_test_... หรือ sk_live_...',
                  },
                  '2c2p': {
                    title: 'ตั้งค่า 2C2P Payment API (v4)',
                    subtitle: 'นำค่า Merchant ID และ Secret Key จากหน้า 2C2P Merchant Portal',
                    dashboardLabel: '2C2P Portal',
                    dashboardUrl: 'https://developer.2c2p.com',
                    docsUrl: 'https://developer.2c2p.com/docs/sdk-classes-apis-interface',
                    secretLabel: 'Merchant Secret Key *',
                    secretPlaceholder: 'ใส่ 2C2P Secret Key สำหรับเซ็น JWT',
                  },
                };
                const meta = providerMeta[gatewayBrand];
                const hasExistingSecretForEdit = Boolean(
                  editingGatewayAccount?.encryptedCredentials && editingGatewayAccount.brand === gatewayBrand
                );

                const isComingSoonBrand = gatewayBrand === 'stripe' || gatewayBrand === '2c2p';

                return (
                  <form
                    onSubmit={handleSaveGatewayAccount}
                    className="rounded-2xl border-2 border-[#118cd1]/40 bg-[#fef9ec]/30 p-5 space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-black text-[#0d3a57]">
                        {editingGatewayId ? 'แก้ไขช่องทางรับชำระเงิน' : 'เพิ่มช่องทางรับชำระเงินใหม่'}
                      </h4>
                      <button
                        type="button"
                        onClick={() => {
                          setShowGatewayForm(false);
                          setEditingGatewayId(null);
                          setSecretKeyInput('');
                        }}
                        className="p-1 rounded-lg text-[#6b8799] hover:bg-white cursor-pointer"
                        title="ปิดฟอร์ม"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* เลือกผู้ให้บริการ */}
                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-[#6b8799]">
                        เลือกผู้ให้บริการ (Payment Provider)
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            { id: 'beam', label: 'Beam / Bolt+', comingSoon: false },
                            { id: 'opn', label: 'Opn (Omise)', comingSoon: false },
                            { id: 'stripe', label: 'Stripe', comingSoon: true },
                            { id: '2c2p', label: '2C2P', comingSoon: true },
                          ] as { id: PaymentGatewayBrand; label: string; comingSoon: boolean }[]
                        ).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setGatewayBrand(item.id);
                              setSecretKeyInput('');
                              setPaymentNotice(null);
                            }}
                            className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                              gatewayBrand === item.id
                                ? 'bg-[#118cd1] text-white border-[#118cd1]'
                                : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                            }`}
                          >
                            <span>{item.label}</span>
                            {item.comingSoon && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${
                                  gatewayBrand === item.id
                                    ? 'bg-white/20 text-white'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                เร็วๆ นี้
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>

                    {isComingSoonBrand ? (
                      <div className="rounded-xl bg-white border border-dashed border-[#eae3cf] p-6 text-center space-y-1.5">
                        <div className="text-sm font-extrabold text-[#0d3a57]">
                          {GATEWAY_BRAND_LABELS[gatewayBrand]} — เร็วๆ นี้
                        </div>
                        <p className="text-xs text-[#6b8799]">
                          กำลังเตรียมเปิดให้เชื่อมต่อเร็วๆ นี้ ปัจจุบันสามารถใช้งาน <b>Beam / Bolt+</b> และ <b>Opn (Omise)</b> ได้ทันทีครับ
                        </p>
                      </div>
                    ) : (
                    <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#eae3cf]">
                      <div>
                        <div className="text-sm font-extrabold text-[#0d3a57]">{meta.title}</div>
                        <p className="text-xs text-[#6b8799] mt-0.5">{meta.subtitle}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={meta.dashboardUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#118cd1] bg-white hover:bg-[#e8f5fd] border border-[#eae3cf] px-3 py-1.5 rounded-lg transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {meta.dashboardLabel}
                        </a>
                        <a
                          href={meta.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#6b8799] bg-white hover:bg-[#fef9ec] border border-[#eae3cf] px-3 py-1.5 rounded-lg transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          คู่มือ API
                        </a>
                      </div>
                    </div>

                    {/* ชื่อเรียกช่องทาง */}
                    <div>
                      <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                        ชื่อเรียกช่องทาง (แสดงในหน้า POS)
                      </label>
                      <input
                        type="text"
                        value={gatewayLabel}
                        onChange={(e) => setGatewayLabel(e.target.value)}
                        placeholder={`เช่น ${GATEWAY_BRAND_LABELS[gatewayBrand]} เครื่อง 1 หรือ QR หน้าร้าน`}
                        className="w-full px-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                      />
                    </div>

                    {/* สภาพแวดล้อม + โหมด Beam */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                          สภาพแวดล้อม (Environment)
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setPaymentEnv('sandbox')}
                            className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                              paymentEnv === 'sandbox'
                                ? 'bg-amber-500 text-white border-amber-500'
                                : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-amber-400'
                            }`}
                          >
                            Sandbox / Test
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaymentEnv('production')}
                            className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                              paymentEnv === 'production'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-emerald-400'
                            }`}
                          >
                            Production / Live
                          </button>
                        </div>
                      </div>

                      {gatewayBrand === 'beam' && (
                        <div>
                          <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                            โหมดการทำงาน (Beam Mode)
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setBeamMode('bolt_terminal')}
                              className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                                beamMode === 'bolt_terminal'
                                  ? 'bg-[#118cd1] text-white border-[#118cd1]'
                                  : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                              }`}
                            >
                              เครื่อง Beam Bolt+
                            </button>
                            <button
                              type="button"
                              onClick={() => setBeamMode('screen_qr')}
                              className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                                beamMode === 'screen_qr'
                                  ? 'bg-[#118cd1] text-white border-[#118cd1]'
                                  : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                              }`}
                            >
                              Dynamic QR บนจอ
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Credentials */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {gatewayBrand === 'beam' && (
                        <div>
                          <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                            Merchant ID *
                          </label>
                          <input
                            type="text"
                            value={gatewayMerchantId}
                            onChange={(e) => setGatewayMerchantId(e.target.value)}
                            placeholder="ดูที่มุมซ้ายบนใน Beam Lighthouse"
                            className="w-full px-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                          />
                        </div>
                      )}

                      {gatewayBrand === 'opn' && (
                        <div>
                          <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                            Public Key (pkey_...) *
                          </label>
                          <input
                            type="text"
                            value={gatewayPublicKey}
                            onChange={(e) => setGatewayPublicKey(e.target.value)}
                            placeholder="pkey_test_... หรือ pkey_live_..."
                            className="w-full px-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                          />
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="block text-xs font-bold text-[#6b8799]">
                            {meta.secretLabel}
                          </label>
                          {hasExistingSecretForEdit && (
                            <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              บันทึกแล้ว ({editingGatewayAccount?.keyHint || '••••'})
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            type={showSecretKey ? 'text' : 'password'}
                            autoComplete="off"
                            value={secretKeyInput}
                            onChange={(e) => setSecretKeyInput(e.target.value)}
                            placeholder={
                              hasExistingSecretForEdit
                                ? `บันทึกไว้แล้ว (${editingGatewayAccount?.keyHint}) — เว้นว่างได้หากไม่เปลี่ยนคีย์`
                                : meta.secretPlaceholder
                            }
                            className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSecretKey((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
                            title={showSecretKey ? 'ซ่อนคีย์' : 'แสดงคีย์'}
                          >
                            {showSecretKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {gatewayBrand === 'beam' && beamMode === 'bolt_terminal' && (
                        <div>
                          <label className="block text-xs font-bold text-[#6b8799] mb-1.5">
                            Terminal ID (เครื่อง Beam Bolt+) *
                          </label>
                          <input
                            type="text"
                            value={gatewayTerminalId}
                            onChange={(e) => setGatewayTerminalId(e.target.value)}
                            placeholder="รหัสประจำเครื่อง Bolt+ ที่จับคู่ไว้"
                            className="w-full px-3.5 py-2.5 rounded-xl border-2 border-[#eae3cf] bg-white text-sm font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowGatewayForm(false);
                          setEditingGatewayId(null);
                          setSecretKeyInput('');
                        }}
                        className="px-4 py-2.5 rounded-xl bg-white hover:bg-[#fef9ec] border border-[#eae3cf] text-xs font-bold text-[#6b8799] cursor-pointer"
                      >
                        ยกเลิก
                      </button>
                      <button
                        type="submit"
                        disabled={encryptingPaymentKey}
                        className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] disabled:opacity-60 text-white font-extrabold px-5 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        {encryptingPaymentKey
                          ? 'กำลังบันทึก...'
                          : editingGatewayId
                          ? 'อัปเดตช่องทางนี้'
                          : 'บันทึกช่องทางนี้'}
                      </button>
                    </div>
                    </>
                    )}
                  </form>
                );
              })()}
            </div>
          )}

          {paymentNotice && (
            <div
              className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
                paymentNotice.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              {paymentNotice.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{paymentNotice.msg}</span>
            </div>
          )}
        </div>
      )}

      {settingsSubTab === 'theme' && (
        <div className="space-y-6">
          {/* ส่วนที่ 1: ปรับแต่ง Palette 4 สีหลักแบบอิสระ */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
                  <Palette className="w-5 h-5 text-[#118cd1]" />
                  ปรับแต่ง Palette 4 สีหลักของร้าน
                </h3>
                <p className="text-xs text-[#6b8799] mt-0.5">
                  ลากเลือกสีหรือใส่โค้ด Hex แยกอิสระทั้ง 4 ส่วน (ปุ่ม · Space · Tab · ตัวอักษร) เปลี่ยนทันทีทั้งแอป
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDefaultTheme}
                className="shrink-0 inline-flex items-center gap-1.5 bg-[#fef9ec] hover:bg-[#f6eed5] text-[#0d3a57] border border-[#eae3cf] font-bold px-3.5 py-2.5 rounded-xl text-xs transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> รีเซ็ตสีเดิม
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(
                [
                  {
                    key: 'button' as const,
                    badge: '1',
                    title: 'สีปุ่ม (Button)',
                    desc: 'ปุ่มกด, เมนูที่เลือก, ไอคอนหลัก',
                  },
                  {
                    key: 'space' as const,
                    badge: '2',
                    title: 'สี Space (พื้นหลัง)',
                    desc: 'พื้นหลังหน้าจอทั้งหมด',
                  },
                  {
                    key: 'tab' as const,
                    badge: '3',
                    title: 'สี Tab (แถบเมนู & การ์ด)',
                    desc: 'แถบข้าง, แถบหัวเว็บ, การ์ดเนื้อหา',
                  },
                  {
                    key: 'text' as const,
                    badge: '4',
                    title: 'สีตัวอักษร (Text)',
                    desc: 'สีข้อความหลักและหัวข้อทั้งแอป',
                  },
                ]
              ).map((item) => {
                const hex = currentPalette[item.key];
                const isOpen = activeColorPickerSlot === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setActiveColorPickerSlot(isOpen ? null : item.key)}
                    className={`text-left rounded-2xl p-4 border-2 transition cursor-pointer flex items-center justify-between gap-3 ${
                      isOpen
                        ? 'border-[#118cd1] bg-[#118cd1]/5 shadow-sm'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 hover:border-[#90d4ec]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-[#0d3a57] flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-full bg-[#118cd1] text-white text-[11px] font-black inline-flex items-center justify-center shrink-0">
                          {item.badge}
                        </span>
                        <span className="truncate">{item.title}</span>
                      </div>
                      <p className="text-[11px] text-[#6b8799] mt-0.5 truncate">{item.desc}</p>
                      <div className="text-[11px] font-mono font-bold text-[#0d3a57] uppercase mt-1.5">
                        {hex}
                      </div>
                    </div>

                    <div
                      className="w-12 h-12 rounded-xl border-2 border-white shadow-sm ring-1 ring-black/15 shrink-0"
                      style={{ backgroundColor: hex }}
                    />
                  </button>
                );
              })}
            </div>

            {/* Popup Palette Picker เด้งขึ้นมาเมื่อแตะเลือกสี */}
            {activeColorPickerSlot && (() => {
              const slotMeta = {
                button: { badge: '1', title: 'สีปุ่ม (Button)', desc: 'ปุ่มกด, เมนูที่เลือก, ไอคอนหลัก' },
                space: { badge: '2', title: 'สี Space (พื้นหลัง)', desc: 'พื้นหลังหน้าจอทั้งหมด' },
                tab: { badge: '3', title: 'สี Tab (แถบเมนู & การ์ด)', desc: 'แถบข้าง, แถบหัวเว็บ, การ์ดเนื้อหา' },
                text: { badge: '4', title: 'สีตัวอักษร (Text)', desc: 'สีข้อความหลักและหัวข้อทั้งแอป' },
              }[activeColorPickerSlot];
              return (
                <div
                  className="fixed inset-0 bg-[#0d3a57]/35 backdrop-blur-[1px] z-50 flex items-center justify-center p-4"
                  onClick={() => setActiveColorPickerSlot(null)}
                >
                  <div
                    className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl border border-[#eae3cf] space-y-4"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-base text-[#0d3a57] flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-[#118cd1] text-white text-[11px] font-black inline-flex items-center justify-center">
                            {slotMeta.badge}
                          </span>
                          <span>{slotMeta.title}</span>
                        </div>
                        <p className="text-xs text-[#6b8799] mt-0.5">{slotMeta.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveColorPickerSlot(null)}
                        className="p-1.5 rounded-lg text-[#6b8799] hover:bg-[#fef9ec] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <ColorSpectrumPicker
                      value={currentPalette[activeColorPickerSlot]}
                      onChange={(nextHex) => handleUpdatePaletteSlot(activeColorPickerSlot, nextHex)}
                    />

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveColorPickerSlot(null)}
                        className="px-4 py-2 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] text-white text-xs font-extrabold cursor-pointer"
                      >
                        เสร็จสิ้น
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* ส่วนที่ 2: Pattern ที่บันทึกไว้ (สูงสุด 3 อัน) */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                  <BookmarkPlus className="w-4 h-4 text-[#118cd1]" />
                  Pattern ที่บันทึกไว้ ({savedColorPatterns.length}/3)
                </h4>
                <p className="text-xs text-[#6b8799] mt-0.5">
                  ปรับสีด้านบนให้ถูกใจแล้วบันทึกเก็บไว้สลับใช้ได้สูงสุด 3 Pattern
                </p>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  value={newPatternName}
                  onChange={(e) => setNewPatternName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveColorPattern();
                    }
                  }}
                  disabled={savedColorPatterns.length >= 3}
                  placeholder={`ชื่อ Pattern (เช่น Pattern ${Math.min(3, savedColorPatterns.length + 1)})`}
                  className="flex-1 sm:w-52 px-3 py-2 rounded-xl border border-[#eae3cf] bg-[#fef9ec]/50 text-xs font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1] disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={handleSaveColorPattern}
                  disabled={savedColorPatterns.length >= 3}
                  className="shrink-0 inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold px-4 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  {savedColorPatterns.length >= 3 ? 'เต็ม 3/3 แล้ว' : 'บันทึก Pattern'}
                </button>
              </div>
            </div>

            {savedColorPatterns.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {savedColorPatterns.map((pattern) => {
                const pal = { ...DEFAULT_CUSTOM_PALETTE, ...pattern.palette };
                const isActive =
                  currentPalette.button.toLowerCase() === pal.button.toLowerCase() &&
                  currentPalette.space.toLowerCase() === pal.space.toLowerCase() &&
                  currentPalette.tab.toLowerCase() === pal.tab.toLowerCase() &&
                  currentPalette.text.toLowerCase() === pal.text.toLowerCase();

                return (
                  <div
                    key={pattern.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleApplySavedPattern(pattern)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleApplySavedPattern(pattern);
                      }
                    }}
                    className={`group text-left rounded-2xl p-4 border-2 transition-all cursor-pointer flex flex-col gap-3 ${
                      isActive
                        ? 'border-[#118cd1] ring-2 ring-[#118cd1]/20 shadow-md'
                        : 'border-[#eae3cf] hover:border-[#90d4ec] hover:shadow-sm'
                    }`}
                  >
                    {/* Mini Live UI Preview */}
                    <div
                      className="w-full h-24 rounded-xl p-2.5 flex gap-2 border border-black/10 overflow-hidden relative"
                      style={{ backgroundColor: pal.space }}
                    >
                      {/* Mini Sidebar (Tab) */}
                      <div
                        className="w-10 rounded-lg p-1.5 flex flex-col gap-1.5 shrink-0"
                        style={{ backgroundColor: pal.tab }}
                      >
                        <div
                          className="w-full h-3 rounded"
                          style={{ backgroundColor: pal.button }}
                        />
                        <div
                          className="w-3/4 h-2 rounded opacity-45"
                          style={{ backgroundColor: pal.text }}
                        />
                        <div
                          className="w-2/3 h-2 rounded opacity-25"
                          style={{ backgroundColor: pal.text }}
                        />
                      </div>

                      {/* Mini Content */}
                      <div className="flex-1 flex flex-col gap-1.5 justify-between">
                        <div
                          className="h-5 rounded-md px-2 flex items-center justify-between"
                          style={{ backgroundColor: pal.tab }}
                        >
                          <span
                            className="w-12 h-2 rounded-full"
                            style={{ backgroundColor: pal.text, opacity: 0.85 }}
                          />
                          <span
                            className="w-6 h-2.5 rounded-full"
                            style={{ backgroundColor: pal.button }}
                          />
                        </div>
                        <div
                          className="rounded-md p-2 flex-1 flex flex-col justify-between"
                          style={{ backgroundColor: pal.tab }}
                        >
                          <div
                            className="w-3/4 h-2 rounded opacity-75"
                            style={{ backgroundColor: pal.text }}
                          />
                          <div
                            className="w-1/2 h-3 rounded"
                            style={{ backgroundColor: pal.button }}
                          />
                        </div>
                      </div>

                      {isActive && (
                        <span
                          className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-white shadow-sm"
                          style={{ backgroundColor: pal.button }}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>

                    {/* Pattern Name, 4 Swatch Dots & Delete */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm text-[#0d3a57] truncate">
                          {pattern.name}
                        </div>
                        <div className="flex items-center gap-1 mt-1">
                          {[pal.button, pal.space, pal.tab, pal.text].map((c, idx) => (
                            <span
                              key={idx}
                              className="w-3.5 h-3.5 rounded-full border border-black/15"
                              style={{ backgroundColor: c }}
                              title={c}
                            />
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSavedPattern(pattern.id);
                        }}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 transition cursor-pointer shrink-0"
                        title="ลบ Pattern นี้"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        </div>
      )}

      {settingsSubTab === 'users' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#118cd1]" />
                  รายชื่อผู้ใช้งานในระบบ ({(state.settings.users || []).length})
                </h3>
                <p className="text-xs text-[#6b8799] mt-0.5">
                  จัดการบัญชีผู้ใช้งาน รหัสผ่าน Role และเลือกแท็บที่สามารถมองเห็นได้
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddUserModal(true)}
                className="shrink-0 inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-4 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> เพิ่มผู้ใช้งาน
              </button>
            </div>

            {(state.settings.users || []).length === 0 ? (
              <div className="bg-[#fef9ec] rounded-xl p-6 text-center text-xs text-[#6b8799] border border-dashed border-[#eae3cf]">
                ยังไม่มีผู้ใช้งานที่เพิ่มไว้ — กดปุ่ม &ldquo;+ เพิ่มผู้ใช้งาน&rdquo; ด้านบนเพื่อเพิ่มผู้ใช้งานและกำหนดสิทธิ์ได้เลย
              </div>
            ) : (
              <div className="space-y-3">
                {(state.settings.users || []).map((u) => (
                  <div
                    key={u.id}
                    className="p-4 rounded-2xl bg-[#fef9ec]/60 border border-[#eae3cf] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-extrabold text-sm text-[#0d3a57] flex items-center gap-2">
                          <span>{u.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              u.role.toLowerCase() === 'owner'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {u.role}
                          </span>
                        </div>
                        <div className="text-xs text-[#6b8799]">
                          {u.email}
                          {u.password ? ' · รหัสผ่าน: ••••••' : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {u.isAdmin ? (
                          <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-black">
                            Admin หลัก (ห้ามลบ / สิทธิ์เต็ม)
                          </span>
                        ) : (
                          <>
                            <select
                              value={u.role}
                              onChange={(e) => handleUpdateManagedUserRole(u.id, e.target.value)}
                              className="bg-white border border-[#eae3cf] rounded-lg px-2.5 py-1 text-xs font-bold text-[#0d3a57]"
                            >
                              {Array.from(new Set([...availableRoles, u.role])).map((roleName) => (
                                <option key={roleName} value={roleName}>
                                  {roleName}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleDeleteManagedUser(u.id, u.name)}
                              className="p-1.5 rounded-lg text-rose-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                              title="ลบผู้ใช้งาน"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {ALL_TABS.map((t) => {
                        const checked = u.isAdmin ? true : u.allowedTabs.includes(t.key);
                        return (
                          <label
                            key={t.key}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition select-none ${
                              u.isAdmin ? 'opacity-80 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              checked
                                ? 'bg-[#e8f5fd] border-[#118cd1] text-[#0d3a57]'
                                : 'bg-white border-[#eae3cf] text-[#6b8799]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={Boolean(u.isAdmin)}
                              onChange={() => handleToggleManagedUserTab(u.id, t.key)}
                              className="w-3.5 h-3.5 accent-[#118cd1] rounded"
                            />
                            <span className="truncate">{t.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {settingsSubTab === 'general' && (
        <>
      {/* <PushNotificationCard /> */}
      {/* แบนเนอร์แพ็กเกจปัจจุบัน (แสดงแยก 2 แบบ: ยังไม่ได้ซื้อ vs เลือกแพ็กเกจแล้ว) */}
      {!purchasedPackage ? (
        <div className="bg-gradient-to-r from-[#0d3a57] via-[#11649c] to-[#118cd1] rounded-2xl p-5 sm:p-6 shadow-md text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 text-[11px] font-black tracking-wide">
              <Crown className="w-3.5 h-3.5 text-amber-300" />
              แพ็กเกจปัจจุบัน: ฟรี (Free Plan)
            </div>
            <h2 className="text-lg sm:text-xl font-black tracking-tight">
              อัปเกรด BoothBook เพื่อปลดล็อกวันขายจริงและ Cloud
            </h2>
            <p className="text-xs text-white/85">
              เลือกแพ็กเกจตามจำนวนวันขายจริง เริ่มต้นเพียง ฿39 (1 วัน) หรือเหมา 30 วัน เฉลี่ยวันละ ฿11.63 · เก็บข้อมูลลง Google Sheets ฟรี
            </p>
          </div>

          {!isNativeIos && (
            <button
              type="button"
              onClick={() => setShowPackageModal(true)}
              className="shrink-0 inline-flex items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-[#0d3a57] font-black px-5 py-3 rounded-xl text-sm shadow-lg transition active:scale-95 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              เลือกแพ็กเกจ / อัปเกรด
            </button>
          )}
        </div>
      ) : (
        <div className="bg-gradient-to-r from-emerald-900 via-teal-800 to-[#0d3a57] rounded-2xl p-5 sm:p-6 shadow-md text-white space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 text-emerald-200 text-[11px] font-black">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                แพ็กเกจที่ใช้งานอยู่ · เปิดใช้งานเมื่อ {purchasedPackage.activatedAt}
              </div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight flex flex-wrap items-center gap-2">
                <Crown className="w-5 h-5 text-amber-300 shrink-0" />
                <span>{purchasedPackage.boothLabel}</span>
                <span className="text-white/50">+</span>
                <span className="text-sky-200">
                  {purchasedPackage.storageProvider} ({purchasedPackage.storageLabel})
                </span>
              </h2>
            </div>

            {!isNativeIos && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPackageModal(true)}
                  className="inline-flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-[#0d3a57] font-black px-4 py-2 rounded-xl text-xs shadow transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  ซื้อวันเพิ่ม
                </button>
              </div>
            )}
          </div>

          {/* แถบแสดงสิทธิ์คงเหลือ */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/15 text-xs">
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] text-white/70 font-semibold">โควตาวันขายจริงคงเหลือ</div>
              <div className="text-sm font-black mt-0.5">
                เหลือ {Math.max(0, purchasedPackage.boothQuota - usedEventDays).toLocaleString()} วัน{' '}
                <span className="text-[11px] font-semibold text-white/75">
                  (ใช้ไป {usedEventDays}/{purchasedPackage.boothQuota})
                </span>
              </div>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] text-white/70 font-semibold">โควตาบิล Cloud</div>
              <div className="text-sm font-black mt-0.5">
                {purchasedPackage.billQuota === 'unlimited'
                  ? 'ไม่จำกัดบิล (ตลอดชีพ)'
                  : `ใช้ไป ${totalLocalOrdersCount.toLocaleString()} / ${purchasedPackage.billQuota.toLocaleString()} บิล`}
              </div>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] text-white/70 font-semibold">ระบบเก็บข้อมูลที่เลือก</div>
              <div className="text-sm font-black text-amber-300 mt-0.5">
                {purchasedPackage.storageProvider}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* เลือกวิธีการเก็บข้อมูลบน Cloud + ระบบสำรองออฟไลน์ในเครื่อง */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[#118cd1]" />
            <div>
              <h2 className="text-lg font-extrabold text-[#0d3a57]">
                ระบบจัดเก็บข้อมูล ({activeBackendLabel})
              </h2>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${
              isOnline
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {isOnline ? 'ออนไลน์พร้อมซิงค์' : 'ออฟไลน์ (สำรองในเครื่อง)'}
          </span>
        </div>

        {/* Release 1: ใช้ Google Sheets เป็นระบบเก็บข้อมูลหลัก (comment Supabase ออกชั่วคราว) */}
        <div className="p-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50/40 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-sm text-[#0d3a57] flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              Google Sheets
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white">
              กำลังใช้งาน
            </span>
          </div>
          <p className="text-xs text-[#6b8799]">
            เก็บออเดอร์และสำรองข้อมูลลง Google Sheet ของร้านคุณโดยตรง เปิดดูและส่งต่อบัญชีได้ทันที
          </p>
        </div>

        {/* แผงเชื่อมต่อ Google Sheet แบบ 1 คลิก (แสดงเมื่อเลือกโหมด Google Sheets) */}
        {storageBackend === 'google_sheets' && (
          <div className="bg-[#fef9ec] rounded-2xl p-4 sm:p-5 border-2 border-emerald-200 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <div>
                  <div className="text-sm font-black text-[#0d3a57]">
                    เชื่อมต่อ Google Sheet
                  </div>
                </div>
              </div>
              {state.settings.googleAccountEmail && (
                <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-full">
                  {state.settings.googleAccountEmail}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!resolvedGoogleSheetUrl ? (
                <button
                  type="button"
                  onClick={handleOneClickConnectGoogleSheet}
                  disabled={googleConnecting || !isOnline}
                  className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${googleConnecting ? 'animate-spin' : ''}`} />
                  {googleConnecting
                    ? 'กำลังล็อกอิน & สร้าง Google Sheet...'
                    : 'เชื่อมต่อ Google & สร้างชีทอัตโนมัติ'}
                </button>
              ) : (
                <a
                  href={resolvedGoogleSheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 bg-white hover:bg-emerald-50 text-emerald-800 border-2 border-emerald-300 font-black px-4 py-2.5 rounded-xl text-xs transition"
                >
                  <ExternalLink className="w-4 h-4" />
                  เปิดดู Google Sheet (แท็บใหม่)
                </a>
              )}
            </div>

            {googleNotice && (
              <div
                className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
                  googleNotice.type === 'ok'
                    ? 'bg-emerald-100/70 text-emerald-900 border border-emerald-300'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {googleNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{googleNotice.msg}</span>
              </div>
            )}

            {/* ตั้งค่า Google OAuth Client ID (ซ่อนอัตโนมัติเมื่อฝัง Client ID ของระบบแล้ว) */}
            {!getGoogleClientId() && (
              <details className="text-xs text-[#6b8799] pt-1">
                <summary className="cursor-pointer font-bold hover:text-[#0d3a57]">
                  ตั้งค่า Google OAuth Client ID (สำหรับผู้พัฒนาตั้งค่าครั้งแรก)
                </summary>
                <div className="mt-2 space-y-1.5">
                  <input
                    type="text"
                    value={googleClientId}
                    onChange={(e) => {
                      setGoogleClientId(e.target.value);
                      saveGoogleClientId(e.target.value);
                    }}
                    placeholder="xxxxxxxxxx-xxxxxxxx.apps.googleusercontent.com"
                    className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-mono text-[#0d3a57]"
                  />
                  <p className="text-[11px] text-[#6b8799]">
                    * เมื่อใส่ค่านี้ลงใน <code>VITE_GOOGLE_CLIENT_ID</code> ตอน Build แอปจริง ลูกค้าปลายทางจะกดปุ่มด้านบนแล้วล็อกอินได้ทันทีโดยไม่เห็นช่องนี้
                  </p>
                </div>
              </details>
            )}
          </div>
        )}

        {/* ซ่อนกล่องสถานะ Offline Backup & Sync Queue ตามคำขอ
        <div className="bg-emerald-50/80 rounded-2xl p-4 border border-emerald-200 space-y-2.5">
          <div className="text-xs font-extrabold text-emerald-950">
            พื้นที่จัดเก็บในเครื่องปัจจุบัน: <span className="text-[#118cd1]">{getStorageEngineLabel()}</span>
          </div>
          <ul className="text-xs text-emerald-900 space-y-1 list-disc pl-5 font-medium">
            <li>
              <b>สำรองข้อมูลถาวรในเครื่องอัตโนมัติ:</b> บนแอป iOS ข้อมูลจะถูกเขียนลง <b>iOS Native Filesystem (Directory.Data)</b> ซึ่ง iOS ห้ามลบทิ้งตราบใดที่ไม่ลบแอป ส่วนบนเว็บจะเก็บคู่ใน <b>IndexedDB + Local Storage</b>
            </li>
            <li>
              <b>ซิงค์ขึ้น {activeBackendLabel} อัตโนมัติเมื่อต่อเน็ต:</b> หากเน็ตหลุด ออเดอร์จะถูกเก็บเข้าคิวรอซิงค์ไว้ และจะถูกส่งขึ้น <b>{activeBackendLabel}</b> อัตโนมัติทันทีที่กลับมาต่อ Wi-Fi/เน็ต
            </li>
          </ul>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {pendingSyncCount > 0 && onFlushOfflineQueue && (
              <button
                type="button"
                onClick={onFlushOfflineQueue}
                disabled={!isOnline || cloudBusy}
                className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-white font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${cloudBusy ? 'animate-spin' : ''}`} />
                ซิงค์ออเดอร์ที่ค้างอยู่ ({pendingSyncCount} รายการ)
              </button>
            )}
            {onPushCloud && (
              <button
                type="button"
                onClick={onPushCloud}
                disabled={!isOnline || cloudBusy}
                className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e78b5] text-white font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
              >
                <CloudUpload className="w-4 h-4" />
                ส่งข้อมูลทั้งหมดขึ้น {activeBackendLabel} เดี๋ยวนี้
              </button>
            )}
            {onPullCloud && (
              <button
                type="button"
                onClick={onPullCloud}
                disabled={!isOnline || cloudBusy}
                className="inline-flex items-center gap-2 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
              >
                <CloudDownload className="w-4 h-4 text-[#118cd1]" />
                ดึงข้อมูลล่าสุดจาก {activeBackendLabel} ลงเครื่องนี้
              </button>
            )}
          </div>
        </div>
        */}
      </div>

      {/* ตั้งค่าร้านค้า & ช่องทางเชื่อมต่อ */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4">
        <div className="flex items-center gap-2.5">
          <Link2 className="w-5 h-5 text-[#118cd1]" />
          <div>
            <h2 className="text-lg font-extrabold text-[#0d3a57]">
              ข้อมูลร้านค้า & การเชื่อมต่อ ({activeBackendLabel})
            </h2>
            <p className="text-xs text-[#6b8799]">
              {storageBackend === 'google_sheets'
                ? 'ตั้งค่าชื่อร้าน เบอร์พร้อมเพย์สำหรับสแกน QR หน้า POS และลิงก์ Google Sheet'
                : 'ตั้งค่าชื่อร้าน และเบอร์พร้อมเพย์สำหรับสแกน QR หน้า POS'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ชื่อร้าน / แบรนด์
              </label>
              <input
                type="text"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3.5 py-2 text-sm font-bold text-[#0d3a57]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">สาขา / ทีมงาน</label>
              <input
                type="text"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3.5 py-2 text-sm font-bold text-[#0d3a57]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                เบอร์พร้อมเพย์ / เลข 13 หลัก
              </label>
              <input
                type="text"
                inputMode="numeric"
                placeholder="เช่น 0812345678"
                value={promptPayNumber}
                onChange={(e) => setPromptPayNumber(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3.5 py-2 text-sm font-bold text-[#0d3a57]"
              />
            </div>
          </div>

          {storageBackend === 'google_sheets' && (
            <>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  Google Sheet ID (หรือวางลิงก์ Google Sheet ของ POS ได้เลย)
                </label>
                <input
                  type="text"
                  value={sheetId}
                  onChange={(e) => setSheetId(e.target.value)}
                  placeholder="วาง Sheet ID ของคุณที่นี่"
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3.5 py-2 text-sm font-mono font-semibold text-[#0d3a57]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  Google Apps Script Web App URL (จาก POS config.json)
                </label>
                <input
                  type="url"
                  value={appsScriptUrl}
                  onChange={(e) => setAppsScriptUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3.5 py-2 text-sm font-mono font-semibold text-[#0d3a57]"
                />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="bg-[#118cd1] hover:bg-[#0e78b5] text-white font-bold px-5 py-2.5 rounded-xl text-sm transition cursor-pointer"
            >
              บันทึกการตั้งค่า
            </button>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="bg-[#90d4ec]/30 hover:bg-[#90d4ec]/50 text-[#0d3a57] font-bold px-4 py-2.5 rounded-xl text-sm transition cursor-pointer"
            >
              {testing ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อกับ POS'}
            </button>
          </div>
        </form>

        {testStatus && (
          <div
            className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
              testStatus.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {testStatus.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{testStatus.msg}</span>
          </div>
        )}
      </div>

      {/* Resync & คืนความจำเครื่อง (รวม Sync + ลบในปุ่มเดียว) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#118cd1]" />
            <div>
              <h2 className="text-lg font-extrabold text-[#0d3a57]">
                Resync & คืนความจำเครื่อง
              </h2>
            </div>
          </div>
          <span className="text-xs font-bold text-[#6b8799] bg-[#fef9ec] px-3 py-1 rounded-full border border-[#eae3cf]">
            ออเดอร์ในเครื่องทั้งหมด: <b className="text-[#0d3a57]">{totalLocalOrdersCount.toLocaleString()}</b> รายการ
          </span>
        </div>

        {!isOnline ? (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2.5">
            <WifiOff className="w-5 h-5 text-amber-600 shrink-0" />
            <span>
              ล็อกฟีเจอร์ชั่วคราว: ต้องเชื่อมต่ออินเทอร์เน็ตก่อนเท่านั้น จึงจะ Sync และคืนความจำเครื่องได้
            </span>
          </div>
        ) : (
          <div className="p-4 rounded-2xl border border-[#eae3cf] bg-[#fef9ec]/50 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-[#0d3a57]">
              <Calendar className="w-4 h-4 text-[#118cd1]" />
              <span>เลือกช่วงเวลาที่จะ Resync</span>
              <span className="relative inline-flex items-center group">
                <button
                  type="button"
                  aria-label="ข้อมูลเพิ่มเติมเกี่ยวกับช่วงเวลาที่จะ Resync"
                  className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#118cd1]/15 text-[#118cd1] hover:bg-[#118cd1] hover:text-white transition cursor-help"
                >
                  <Info className="w-3 h-3" />
                </button>
                <span
                  role="tooltip"
                  className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-64 sm:w-72 p-2.5 rounded-xl bg-[#0d3a57] text-white text-[11px] font-medium leading-relaxed shadow-lg z-30 pointer-events-none"
                >
                  ระบบจะทำการกวาดข้อมูลที่ยังไม่ถูก Sync ภายในช่วงที่ระบุ เพื่อนำไปเก็บไว้ในฐานข้อมูลที่เลือกไว้
                </span>
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'เก่ากว่า 30 วัน', days: 30 },
                { label: 'เก่ากว่า 90 วัน', days: 90 },
                { label: 'เก่ากว่า 6 เดือน', days: 180 },
              ].map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  onClick={() => setPresetOlderThanDays(preset.days)}
                  className="px-3 py-1 rounded-lg text-[11px] font-bold bg-white border border-[#eae3cf] text-[#0d3a57] hover:bg-[#fef9ec] cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[#6b8799] mb-1">ตั้งแต่วันที่</label>
                <input
                  type="date"
                  value={pruneStartDate}
                  onChange={(e) => setPruneStartDate(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-bold text-[#0d3a57]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#6b8799] mb-1">ถึงวันที่</label>
                <input
                  type="date"
                  value={pruneEndDate}
                  onChange={(e) => setPruneEndDate(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-bold text-[#0d3a57]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#0d3a57]">
                พบรายการขายในช่วงนี้:{' '}
                <b className="text-[#118cd1]">{matchingLocalOrdersCount.toLocaleString()} รายการ</b>
              </div>
              <button
                type="button"
                disabled={syncingAndPruning || !isOnline || matchingLocalOrdersCount === 0}
                onClick={handleResyncAndPrune}
                className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e78b5] text-white font-bold px-5 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-4 h-4 ${syncingAndPruning ? 'animate-spin' : ''}`} />
                {syncingAndPruning
                  ? `กำลัง Sync ขึ้น ${activeBackendLabel} และคืนความจำ...`
                  : `Sync (${matchingLocalOrdersCount.toLocaleString()} รายการ)`}
              </button>
            </div>
          </div>
        )}

        {cleanupNotice && (
          <div
            className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
              cleanupNotice.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {cleanupNotice.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{cleanupNotice.msg}</span>
          </div>
        )}
      </div>

      {/* ย้ายเครื่อง: ส่งออก / นำเข้าไฟล์ Master Data (.json) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4">
        <div className="flex items-start gap-2.5">
          <HardDrive className="w-5 h-5 text-[#118cd1] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-extrabold text-[#0d3a57]">
              ย้ายเครื่อง / สำรองข้อมูลทั้งหมด (.json)
            </h2>
            <p className="text-xs text-[#6b8799] mt-0.5">
              ดาวน์โหลดข้อมูลทั้งหมด (สูตร, เมนู, รูปภาพ, วัตถุดิบ, Consumables, Price Group, งานออกบูธ, บิล POS, การตั้งค่า และลิงก์ Google Sheet) ออกเป็นไฟล์เดียวเพื่อย้ายเครื่องหรือกู้คืนได้ทันที
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportFullBackup}
            className="inline-flex items-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-4 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
          >
            <Download className="w-4 h-4" />
            สำรองข้อมูลทั้งหมด (Full Backup .json)
          </button>

          <input
            ref={fullBackupFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFullBackup}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fullBackupFileInputRef.current?.click()}
            className="inline-flex items-center gap-2 bg-[#fef9ec] hover:bg-[#e8f5fd] text-[#0d3a57] border border-[#eae3cf] font-extrabold px-4 py-2.5 rounded-xl text-xs transition cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#118cd1]" />
            กู้คืนข้อมูลทั้งหมดจากไฟล์
          </button>
        </div>

        {masterTransferNotice && (
          <div
            className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
              masterTransferNotice.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {masterTransferNotice.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{masterTransferNotice.msg}</span>
          </div>
        )}
      </div>

      {/* ความเป็นส่วนตัวและการจัดการบัญชี (Privacy Policy & Delete Account) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-[#eae3cf] space-y-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[#118cd1] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-lg font-extrabold text-[#0d3a57]">
              ความเป็นส่วนตัวและการจัดการบัญชี
            </h2>
            <p className="text-xs text-[#6b8799] mt-0.5">
              ข้อมูลบัญชีและรายการขายทั้งหมดถูกเก็บไว้ในเครื่องของคุณ (และบน Google Sheet / Supabase ส่วนตัวของคุณหากเชื่อมต่อไว้) ไม่มีการส่งข้อมูลติดตามผู้ใช้ไปยังบุคคลที่สาม
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href="./privacy.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 bg-[#fef9ec] hover:bg-[#e8f5fd] text-[#0d3a57] border border-[#eae3cf] font-bold px-4 py-2.5 rounded-xl text-xs transition"
          >
            <ExternalLink className="w-4 h-4 text-[#118cd1]" />
            นโยบายความเป็นส่วนตัว (Privacy Policy)
          </a>

          <button
            type="button"
            onClick={() => setShowDeleteAccountModal(true)}
            className="inline-flex items-center gap-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-extrabold px-4 py-2.5 rounded-xl text-xs transition cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            ลบบัญชีและล้างข้อมูลในเครื่อง (Delete Account)
          </button>
        </div>
      </div>

      {/* Modal ยืนยันการลบบัญชีและล้างข้อมูลทั้งหมดในเครื่อง */}
      {showDeleteAccountModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => !deletingAccount && setShowDeleteAccountModal(false)}
        >
          <div
            className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-[#eae3cf] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-[#0d3a57]">
                  ยืนยันการลบบัญชีและล้างข้อมูล
                </h3>
                <p className="text-xs text-[#4a6678] leading-relaxed">
                  การดำเนินการนี้จะ<b>ลบบัญชีผู้ใช้งาน รหัสผ่าน และข้อมูลร้านทั้งหมดที่เก็บไว้ในเครื่องนี้</b>อย่างถาวร และพากลับไปหน้าตั้งค่าเริ่มต้นใหม่
                </p>
                <p className="text-[11px] text-[#6b8799]">
                  (ไฟล์ Google Sheet ใน Google Drive ส่วนตัวของคุณจะไม่ถูกลบ)
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setShowDeleteAccountModal(false)}
                className="px-4 py-2 rounded-xl font-bold text-xs text-[#6b8799] hover:bg-slate-100 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleConfirmDeleteAccount}
                className="px-4 py-2 rounded-xl font-extrabold text-xs bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-60"
              >
                {deletingAccount ? 'กำลังลบ...' : 'ยืนยันลบบัญชีถาวร'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal เลือกแพ็กเกจ (UI Preview) */}
      {showPackageModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0d3a57]/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setShowPackageModal(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#eae3cf] overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#0d3a57] to-[#118cd1] px-6 py-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                  <Crown className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h3 className="text-lg font-black">เลือกแพ็กเกจ BoothBook</h3>
                  <p className="text-xs text-white/80">
                    เลือกแพ็กเกจตามจำนวนวันขายจริงและระบบเก็บข้อมูล Cloud ได้ตามสไตล์ร้านคุณ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPackageModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 space-y-6 max-h-[72vh] overflow-y-auto">
              {/* ส่วนที่ 1: จำนวนวันขายจริง (Carousel) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-black text-[#0d3a57]">
                      1. เลือกแพ็กเกจวันขายจริง
                    </h4>
                    <span className="text-[11px] font-bold text-[#6b8799]">
                      คิดตามจำนวนวันขายจริง
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => slideCarousel(boothCarouselRef, 'left')}
                      className="w-7 h-7 rounded-full border border-[#eae3cf] bg-white hover:bg-[#fef9ec] text-[#0d3a57] flex items-center justify-center shadow-2xs cursor-pointer"
                      aria-label="เลื่อนซ้าย"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => slideCarousel(boothCarouselRef, 'right')}
                      className="w-7 h-7 rounded-full border border-[#eae3cf] bg-white hover:bg-[#fef9ec] text-[#0d3a57] flex items-center justify-center shadow-2xs cursor-pointer"
                      aria-label="เลื่อนขวา"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div
                  ref={boothCarouselRef}
                  className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 -mx-1 px-1 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {DAY_PASS_PACKS.map((pack) => {
                    const isSelected = selectedBoothPack === pack.id;
                    return (
                      <div
                        key={pack.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (selectedBoothPack !== pack.id) {
                            setSelectedBoothPack(pack.id);
                            setSelectedBoothQty(1);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (selectedBoothPack !== pack.id) {
                              setSelectedBoothPack(pack.id);
                              setSelectedBoothQty(1);
                            }
                          }
                        }}
                        className={`min-w-[225px] sm:min-w-[240px] shrink-0 snap-start text-left p-4 rounded-2xl border-2 transition cursor-pointer flex flex-col justify-between gap-3 ${
                          isSelected
                            ? 'border-[#118cd1] bg-[#118cd1]/5 shadow-sm'
                            : 'border-[#eae3cf] bg-[#fef9ec]/40 hover:border-[#90d4ec]'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                                pack.highlightBadge
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-white text-[#0d3a57] border-[#eae3cf]'
                              }`}
                            >
                              {pack.badge}
                            </span>
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 ${
                                isSelected
                                  ? 'bg-[#118cd1] border-[#118cd1] text-white'
                                  : 'border-[#cbd5e1] bg-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                            </span>
                          </div>

                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-extrabold text-base text-[#0d3a57]">
                              {pack.label}
                            </span>
                            <span className="text-[11px] font-black text-[#118cd1] bg-[#118cd1]/10 px-2 py-0.5 rounded-md">
                              {pack.daysLabel}
                            </span>
                          </div>

                          <div className="space-y-0.5 text-[11px]">
                            <div className="text-[#6b8799] font-semibold">
                              เฉลี่ยต่อวัน: <b className="text-[#0d3a57]">{pack.avgPerDay}</b>
                            </div>
                            {pack.discount ? (
                              <div className="text-emerald-700 font-extrabold">
                                {pack.discount}
                              </div>
                            ) : (
                              <div className="text-[#6b8799]/70 font-medium">ราคามาตรฐานรายวัน</div>
                            )}
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#eae3cf]/70 space-y-2">
                          <div className="flex items-baseline justify-between">
                            <span className="text-[11px] font-bold text-[#6b8799]">ราคา</span>
                            <span className="text-lg font-black text-[#118cd1]">
                              ฿{pack.price.toLocaleString()}
                            </span>
                          </div>
                          {isSelected && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="flex items-center justify-between gap-2 bg-white border border-[#90d4ec] rounded-xl px-2.5 py-1.5"
                            >
                              <span className="text-[11px] font-bold text-[#0d3a57]">
                                จำนวน ({pack.quota * selectedBoothQty} วัน)
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedBoothQty((q) => Math.max(1, q - 1))}
                                  className="w-6 h-6 rounded-lg bg-[#fef9ec] hover:bg-[#90d4ec]/40 text-[#0d3a57] font-black text-xs flex items-center justify-center cursor-pointer"
                                >
                                  -
                                </button>
                                <span className="w-5 text-center text-xs font-black text-[#118cd1]">
                                  {selectedBoothQty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setSelectedBoothQty((q) => q + 1)}
                                  className="w-6 h-6 rounded-lg bg-[#118cd1] hover:bg-[#0e78b5] text-white font-black text-xs flex items-center justify-center cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ส่วนที่ 2: จำนวนบิล & ระบบเก็บข้อมูล Cloud (Carousel + ข้อดี Database) */}
              <div className="space-y-3 pt-4 border-t border-[#eae3cf]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-black text-[#0d3a57]">
                      2. เลือกโควตาบิลและระบบเก็บข้อมูล Cloud
                    </h4>
                    <span className="text-[11px] font-bold text-emerald-700">
                      Google Sheets ฟรีตลอดชีพ!
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => slideCarousel(storageCarouselRef, 'left')}
                      className="w-7 h-7 rounded-full border border-[#eae3cf] bg-white hover:bg-[#fef9ec] text-[#0d3a57] flex items-center justify-center shadow-2xs cursor-pointer"
                      aria-label="เลื่อนซ้าย"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => slideCarousel(storageCarouselRef, 'right')}
                      className="w-7 h-7 rounded-full border border-[#eae3cf] bg-white hover:bg-[#fef9ec] text-[#0d3a57] flex items-center justify-center shadow-2xs cursor-pointer"
                      aria-label="เลื่อนขวา"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* กล่องบอกข้อดีของ Google Sheets (Release 1 — comment Supabase ออกชั่วคราว) */}
                <div className="grid grid-cols-1 gap-2.5 text-[11px]">
                  <div className="rounded-xl p-3 border bg-emerald-50/90 border-emerald-300">
                    <div className="flex items-center gap-1.5 font-black text-emerald-900 text-xs mb-1">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ข้อดีของ Google Sheets
                    </div>
                    <ul className="space-y-0.5 text-emerald-900/90 list-disc list-inside leading-relaxed">
                      <li>ฟรี! ใช้ Google Drive ของร้านเอง ไม่มีค่าบิลเพิ่ม</li>
                      <li>เปิดดูยอดขาย/แต่งตาราง/ส่งบัญชีในมือถือได้ทันที</li>
                      <li>เหมาะกับขาย 1–2 เครื่อง (ห้ามเผลอลบหัวตารางในชีท)</li>
                    </ul>
                  </div>

                  {/* Release 1: ซ่อนกล่อง Supabase Cloud ชั่วคราว
                  <div className="rounded-xl p-3 border bg-sky-50/40 border-sky-200/70">
                    <div className="flex items-center gap-1.5 font-black text-[#0d3a57] text-xs mb-1">
                      <Database className="w-3.5 h-3.5 text-[#118cd1] shrink-0" />
                      ข้อดีของ Supabase Cloud
                    </div>
                    <ul className="space-y-0.5 text-[#0d3a57]/90 list-disc list-inside leading-relaxed">
                      <li>เร็ว เสถียร ขายพร้อมกันหลายเครื่องช่วงคนแน่นไม่ชนกัน</li>
                      <li>รองรับบิลเยอะหลักหมื่น-แสนบิล กู้คืนข้ามเครื่องไว</li>
                      <li>ปลอดภัย โครงสร้างล็อกไว้ไม่พังเพราะมือลั่นแก้ไฟล์</li>
                    </ul>
                  </div>
                  */}
                </div>

                {/* การ์ดสไลด์เลือกแพ็กเกจ Cloud */}
                <div
                  ref={storageCarouselRef}
                  className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 -mx-1 px-1 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {STORAGE_PLANS.map((plan) => {
                    const isSelected = selectedStoragePlan === plan.id;
                    const isGS = plan.provider === 'Google Sheets';
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => setSelectedStoragePlan(plan.id)}
                        className={`min-w-[215px] sm:min-w-[230px] shrink-0 snap-start text-left p-4 rounded-2xl border-2 transition cursor-pointer flex flex-col justify-between gap-3 ${
                          isSelected
                            ? 'border-[#118cd1] bg-[#118cd1]/5 shadow-sm'
                            : 'border-[#eae3cf] bg-[#fef9ec]/40 hover:border-[#90d4ec]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border ${
                                isGS
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-white border-[#eae3cf] text-[#0d3a57]'
                              }`}
                            >
                              {plan.provider}
                            </span>
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 ${
                                isSelected
                                  ? 'bg-[#118cd1] border-[#118cd1] text-white'
                                  : 'border-[#cbd5e1] bg-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-base text-[#0d3a57]">
                              {plan.label}
                            </span>
                            {plan.badge && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                  plan.price === 0
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-900 border border-amber-300'
                                }`}
                              >
                                {plan.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#6b8799] leading-snug">{plan.desc}</p>
                        </div>

                        <div className="pt-2 border-t border-[#eae3cf]/70 flex items-baseline justify-between">
                          <span className="text-[11px] font-bold text-[#6b8799]">ค่าบริการ</span>
                          <span
                            className={`text-lg font-black ${
                              plan.price === 0 ? 'text-emerald-600' : 'text-[#118cd1]'
                            }`}
                          >
                            {plan.price === 0 ? 'ฟรี' : `+฿${plan.price.toLocaleString()}`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer: สรุปยอดรวม */}
            <div className="bg-[#fef9ec] border-t border-[#eae3cf] px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold text-[#6b8799]">
                  {activeBoothObj.label} × {selectedBoothQty} ({totalAddedDays} วันขายจริง) + {activeStorageObj.provider} ({activeStorageObj.label})
                </div>
                <div className="text-xl font-black text-[#0d3a57]">
                  ยอดรวมทั้งสิ้น: <span className="text-[#118cd1]">฿{totalPackagePrice.toLocaleString()}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPackageModal(false)}
                  className="px-4 py-2.5 rounded-xl font-bold text-xs text-[#6b8799] hover:bg-white cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>
                <button
                  type="button"
                  onClick={handleConfirmMockPackage}
                  className="px-6 py-2.5 rounded-xl font-black text-sm bg-[#118cd1] hover:bg-[#0e78b5] text-white shadow-md transition active:scale-95 cursor-pointer"
                >
                  ซื้อวันเพิ่ม +{totalAddedDays} วัน (฿{totalPackagePrice.toLocaleString()})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}
      {showAddUserModal && (
        <div className="fixed inset-0 bg-[#0d3a57]/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddManagedUser}
            className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl border border-[#eae3cf] space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
                <Users className="w-5 h-5 text-[#118cd1]" />
                เพิ่มผู้ใช้งาน (User) &amp; กำหนดสิทธิ์แท็บ
              </h2>
              <button
                type="button"
                onClick={() => setShowAddUserModal(false)}
                className="p-1.5 rounded-lg text-[#6b8799] hover:text-[#0d3a57] hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ชื่อผู้ใช้งาน *
                </label>
                <input
                  type="text"
                  placeholder="เช่น น้องมายด์ (แคชเชียร์)"
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  อีเมล / Username *
                </label>
                <input
                  type="text"
                  placeholder="เช่น staff@shop.com"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  รหัสผ่าน (Password) *
                </label>
                <input
                  type="password"
                  placeholder="ตั้งรหัสผ่านสำหรับเข้าใช้งาน"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-[#6b8799]">
                    Role *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAddRoleInput((v) => !v)}
                    className="text-[11px] font-extrabold text-[#118cd1] hover:underline cursor-pointer"
                  >
                    + เพิ่ม Role ใหม่
                  </button>
                </div>
                <select
                  value={newUserRole}
                  onChange={(e) => handleNewUserRoleChange(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57] bg-white focus:outline-none focus:border-[#118cd1]"
                >
                  {availableRoles.map((roleName) => (
                    <option key={roleName} value={roleName}>
                      {roleName}
                    </option>
                  ))}
                </select>
                {showAddRoleInput && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="ชื่อ Role ใหม่ เช่น ผู้จัดการ"
                      value={draftRoleName}
                      onChange={(e) => setDraftRoleName(e.target.value)}
                      className="flex-1 border border-[#eae3cf] rounded-lg px-2.5 py-1 text-xs font-semibold focus:outline-none focus:border-[#118cd1]"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomRole}
                      className="px-2.5 py-1 rounded-lg bg-[#118cd1] text-white text-xs font-bold cursor-pointer"
                    >
                      เพิ่ม
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#fef9ec] rounded-xl p-4 border border-[#eae3cf] space-y-2">
              <div className="text-xs font-extrabold text-[#0d3a57]">
                เลือกแท็บที่สามารถมองเห็นได้:
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {ALL_TABS.map((t) => {
                  const checked = newUserTabs.includes(t.key);
                  return (
                    <label
                      key={t.key}
                      className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition select-none ${
                        checked
                          ? 'bg-[#e8f5fd] border-[#118cd1] text-[#0d3a57]'
                          : 'bg-white border-[#eae3cf] text-[#6b8799]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleNewUserTab(t.key)}
                        className="w-4 h-4 accent-[#118cd1] rounded cursor-pointer"
                      />
                      <span className="text-xs font-bold">{t.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddUserModal(false)}
                className="px-4 py-2 rounded-xl font-bold text-xs text-[#6b8799] hover:bg-slate-100 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-5 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> เพิ่มผู้ใช้งาน
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </div>
  );
};
