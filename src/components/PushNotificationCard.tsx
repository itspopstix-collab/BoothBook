import React, { useEffect, useState } from 'react';
import {
  getPushClientStatus,
  LATEST_RELEASE_BODY,
  LATEST_RELEASE_TITLE,
  PushClientStatus,
  sendBroadcastPushNotification,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
} from '../services/pushNotifications';
import { Bell, BellOff, Send, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';

export const PushNotificationCard: React.FC = () => {
  const [status, setStatus] = useState<PushClientStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [adminKey, setAdminKey] = useState('');
  const [title, setTitle] = useState(LATEST_RELEASE_TITLE);
  const [body, setBody] = useState(LATEST_RELEASE_BODY);
  const [sending, setSending] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const refreshStatus = async () => {
    const st = await getPushClientStatus();
    setStatus(st);
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  const handleToggleSubscribe = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = status?.subscribed
        ? await unsubscribeFromPushNotifications()
        : await subscribeToPushNotifications();
      setNotice({ ok: res.ok, text: res.message });
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminKey.trim() || !title.trim() || !body.trim()) return;
    setSending(true);
    setBroadcastResult(null);
    try {
      const res = await sendBroadcastPushNotification({
        adminKey,
        title,
        body,
        url: '/',
      });
      if (res.ok) {
        setBroadcastResult({
          ok: true,
          text: `ส่งแจ้งเตือนสำเร็จ ${res.sent} / ${res.total} เครื่อง${
            res.pruned ? ` (ลบเครื่องหมดอายุ ${res.pruned})` : ''
          }${res.failed ? ` (ไม่สำเร็จ ${res.failed})` : ''}`,
        });
      } else {
        setBroadcastResult({ ok: false, text: res.error || 'ส่งไม่สำเร็จ' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-extrabold text-[#0d3a57] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#118cd1]" />
            การแจ้งเตือนอัปเดต (Push Notification)
          </h3>
          <p className="text-xs text-[#6b8799]">
            รับแจ้งเตือนบนหน้าจอมือถือที่ Add to Home Screen เมื่อมีอัปเดตใหม่จาก BoothBook
          </p>
        </div>

        <button
          type="button"
          disabled={busy || !status}
          onClick={handleToggleSubscribe}
          className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer disabled:opacity-50 ${
            status?.subscribed
              ? 'bg-slate-100 hover:bg-rose-50 text-[#0d3a57] hover:text-rose-600 border border-[#eae3cf]'
              : 'bg-[#118cd1] hover:bg-[#0e76b2] text-white shadow-xs'
          }`}
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : status?.subscribed ? (
            <BellOff className="w-3.5 h-3.5" />
          ) : (
            <Bell className="w-3.5 h-3.5" />
          )}
          <span>
            {status?.subscribed ? 'ปิดรับแจ้งเตือนเครื่องนี้' : 'เปิดรับการแจ้งเตือน'}
          </span>
        </button>
      </div>

      {status?.support === 'need_ios_homescreen' && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
          📱 บน iPhone / iPad กรุณากดปุ่มแชร์แล้วเลือก <b>Add to Home Screen</b> จากนั้นเปิดแอปจากไอคอนหน้าโฮมเพื่อเปิดรับ Push Notification
        </div>
      )}

      {notice && (
        <div
          className={`p-3 rounded-xl text-xs font-bold border ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Collapsible Admin Broadcast Section */}
      <div className="pt-2 border-t border-[#eae3cf]/70">
        <button
          type="button"
          onClick={() => setShowAdminPanel((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
        >
          {showAdminPanel ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
          <span>ส่งประกาศ Push Notification ถึงทุกเครื่อง (สำหรับแอดมิน)</span>
        </button>

        {showAdminPanel && (
          <form onSubmit={handleSendBroadcast} className="mt-3 space-y-3 p-3.5 rounded-xl bg-[#fef9ec]/60 border border-[#eae3cf]">
            <div>
              <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                Admin Key (PUSH_ADMIN_KEY) *
              </label>
              <input
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="รหัสสำหรับส่งประกาศ"
                className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                หัวข้อแจ้งเตือน *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                ข้อความ *
              </label>
              <textarea
                rows={2}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            {broadcastResult && (
              <div
                className={`p-2.5 rounded-xl text-xs font-bold border ${
                  broadcastResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {broadcastResult.text}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] disabled:opacity-50 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
              >
                {sending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{sending ? 'กำลังส่ง...' : 'ส่งแจ้งเตือนทุกเครื่อง'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
