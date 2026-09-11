import { useEffect, useState } from 'react';
import { X, Share2, PlusSquare, Download } from 'lucide-react';

const DISMISSED_KEY = 'ai-ledger-install-dismissed';

export function InstallPrompt() {
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);
  const [installEvent, setInstallEvent] = useState<any>(null);

  useEffect(() => {
    // 已经是 PWA 全屏模式就不显示
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    if (isStandalone) return;

    const dismissed = localStorage.getItem(DISMISSED_KEY);
    if (dismissed) return;

    const ua = navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);
    setIos(isIos);
    setVisible(true);

    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, '1');
    setVisible(false);
  };

  const install = async () => {
    if (!installEvent) return;
    (installEvent as any).prompt();
    const { outcome } = await (installEvent as any).userChoice;
    if (outcome === 'accepted') {
      setVisible(false);
    }
    setInstallEvent(null);
  };

  if (!visible) return null;

  return (
    <div className="fixed top-0 left-0 right-0 z-[60] bg-emerald-500 text-white text-sm px-4 py-3 shadow-md">
      <div className="max-w-md mx-auto flex items-start gap-3">
        <div className="flex-1 leading-relaxed">
          <div className="font-medium">添加到主屏幕，获得最佳体验</div>
          <div className="text-emerald-50 text-xs mt-0.5">
            {ios ? (
              <span className="flex items-center gap-1">
                点击浏览器 <Share2 size={12} /> 分享按钮，再选择"添加到主屏幕" <PlusSquare size={12} />
              </span>
            ) : installEvent ? (
              <span>点击右侧按钮安装到桌面/主屏幕</span>
            ) : (
              <span>请用浏览器菜单中的"添加到主屏幕"功能</span>
            )}
          </div>
        </div>
        {installEvent && !ios && (
          <button
            onClick={install}
            className="shrink-0 flex items-center gap-1 bg-white text-emerald-600 px-3 py-1.5 rounded-lg text-xs font-medium active:bg-emerald-50"
          >
            <Download size={14} /> 安装
          </button>
        )}
        <button
          onClick={dismiss}
          className="shrink-0 text-emerald-100 hover:text-white p-1"
          aria-label="关闭"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
