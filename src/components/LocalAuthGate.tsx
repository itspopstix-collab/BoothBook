import React, { useState } from 'react';
import { AppTabKey, ManagedAppUser, UserProfile } from '../types';
import { loadAppState, saveAppState } from '../services/storage';
import { hashPassword, isHashedPassword, verifyPassword } from '../services/passwordHash';
import { Lock, LogIn, ShieldCheck, User, UserPlus } from 'lucide-react';

const ACTIVE_USER_STORAGE_KEY = 'boothbook_active_user_v1';

const ALL_APP_TABS: AppTabKey[] = [
  'pos',
  'events',
  'warehouse',
  'recipes',
  'price_groups',
  'reports',
  'settings',
];

function readStoredUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed && parsed.id && parsed.username) return parsed;
  } catch {
    // ignore
  }
  return null;
}

export const LocalAuthGate: React.FC<{
  children: (profile: UserProfile, onLogout: () => void) => React.ReactNode;
}> = ({ children }) => {
  const [activeUser, setActiveUser] = useState<UserProfile | null>(() => readStoredUser());
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // First-time Admin (Owner) setup state
  const [setupName, setSetupName] = useState('Admin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const appState = loadAppState();
  const managedUsers = appState.settings.users || [];
  const hasAdminOrOwner = managedUsers.some(
    (u) => u.isAdmin || (u.role.toLowerCase() === 'owner' && Boolean(u.password))
  );

  const persistLogin = (profile: UserProfile) => {
    try {
      localStorage.setItem(ACTIVE_USER_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // ignore
    }
    setActiveUser(profile);
    setErrorMsg(null);
    setIdentifier('');
    setPassword('');
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
    } catch {
      // ignore
    }
    setActiveUser(null);
    setErrorMsg(null);
  };

  const handleFirstTimeAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = setupName.trim();
    const email = setupEmail.trim();
    if (!name || !email) {
      setErrorMsg('กรุณากรอกชื่อและอีเมล / Username สำหรับ Admin');
      return;
    }
    if (!setupPassword || setupPassword.length < 4) {
      setErrorMsg('กรุณาตั้งรหัสผ่านอย่างน้อย 4 ตัวอักษร');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setErrorMsg('รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }

    const hashedPassword = await hashPassword(setupPassword);
    const adminUser: ManagedAppUser = {
      id: 'usr-admin-' + Date.now(),
      name,
      email,
      password: hashedPassword,
      role: 'Owner',
      isAdmin: true,
      allowedTabs: ALL_APP_TABS,
      createdAt: new Date().toISOString().slice(0, 10),
    };

    const latest = loadAppState();
    saveAppState({
      ...latest,
      settings: {
        ...latest.settings,
        users: [...(latest.settings.users || []), adminUser],
      },
    });

    persistLogin({
      id: adminUser.id,
      email: adminUser.email,
      username: adminUser.name,
      role: 'owner',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input = identifier.trim().toLowerCase();
    if (!input) {
      setErrorMsg('กรุณากรอกอีเมลหรือ Username');
      return;
    }

    const latestState = loadAppState();
    const latestUsers = latestState.settings.users || [];
    const matched = latestUsers.find(
      (u) =>
        u.email.trim().toLowerCase() === input ||
        u.name.trim().toLowerCase() === input
    );

    if (!matched) {
      setErrorMsg('ไม่พบชื่อผู้ใช้งานนี้ในระบบ');
      return;
    }

    const valid = await verifyPassword(password, matched.password);
    if (!valid) {
      setErrorMsg('รหัสผ่านไม่ถูกต้อง');
      return;
    }

    // Auto-upgrade legacy plaintext password to salted PBKDF2-SHA256 hash on login
    if (matched.password && !isHashedPassword(matched.password)) {
      const upgradedHash = await hashPassword(password);
      saveAppState({
        ...latestState,
        settings: {
          ...latestState.settings,
          users: latestUsers.map((u) =>
            u.id === matched.id ? { ...u, password: upgradedHash } : u
          ),
        },
      });
    }

    persistLogin({
      id: matched.id,
      email: matched.email,
      username: matched.name,
      role: matched.role.toLowerCase() === 'staff' ? 'staff' : 'owner',
    });
  };

  if (activeUser) {
    return <>{children(activeUser, handleLogout)}</>;
  }

  return (
    <div className="min-h-screen bg-[#fef9ec] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl p-6 sm:p-8 shadow-lg border border-[#eae3cf] space-y-6">
        <div className="text-center space-y-2">
          <div className="h-12 w-12 rounded-2xl bg-[#118cd1] text-white font-black text-lg flex items-center justify-center mx-auto shadow-sm">
            BB
          </div>
          <h1 className="text-xl font-black text-[#0d3a57]">
            {appState.settings.shopName || 'BoothBook'}
          </h1>
          <p className="text-xs text-[#6b8799]">
            {!hasAdminOrOwner
              ? 'ตั้งค่าบัญชี Admin (เจ้าของร้าน) สำหรับเข้าใช้งานครั้งแรก'
              : 'เข้าสู่ระบบเพื่อใช้งานตามสิทธิ์ผู้ใช้งานที่ตั้งค่าไว้'}
          </p>
        </div>

        {!hasAdminOrOwner ? (
          <form onSubmit={handleFirstTimeAdminSetup} className="space-y-3.5">
            <div className="bg-[#e8f5fd] border border-[#118cd1]/30 rounded-xl p-3 flex items-start gap-2.5 text-xs text-[#0d3a57]">
              <ShieldCheck className="w-4 h-4 text-[#118cd1] shrink-0 mt-0.5" />
              <span>
                บัญชี Admin นี้จะได้รับสิทธิ์เข้าถึงทุกเมนูแบบเต็ม และไม่สามารถลบหรือปิดสิทธิ์ได้
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ชื่อผู้ใช้งาน (Admin) *
              </label>
              <input
                type="text"
                placeholder="เช่น Admin หรือ ชื่อเจ้าของร้าน"
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                required
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                อีเมล หรือ Username สำหรับ Login *
              </label>
              <input
                type="text"
                placeholder="เช่น admin@shop.com หรือ admin"
                value={setupEmail}
                onChange={(e) => setSetupEmail(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ตั้งรหัสผ่าน (Password) *
              </label>
              <input
                type="password"
                placeholder="อย่างน้อย 4 ตัวอักษร"
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ยืนยันรหัสผ่าน *
              </label>
              <input
                type="password"
                placeholder="กรอกรหัสผ่านอีกครั้ง"
                value={setupConfirmPassword}
                onChange={(e) => setSetupConfirmPassword(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-black py-3 rounded-xl text-sm shadow-sm transition cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              สร้างบัญชี Admin &amp; เข้าใช้งาน
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                อีเมล หรือ ชื่อผู้ใช้งาน
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-[#6b8799] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="เช่น admin@shop.com หรือ ชื่อผู้ใช้งาน"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl pl-9 pr-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                รหัสผ่าน (Password)
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6b8799] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  placeholder="กรอกรหัสผ่าน"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl pl-9 pr-3 py-2.5 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold text-center">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-black py-3 rounded-xl text-sm shadow-sm transition cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              เข้าสู่ระบบ
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
