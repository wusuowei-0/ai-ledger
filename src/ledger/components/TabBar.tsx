import { useNavigate, useLocation } from 'react-router-dom';
import { Home, PieChart, Plus, MessageCircle, User } from 'lucide-react';

const tabs = [
  { path: '/', label: '首页', icon: Home },
  { path: '/stats', label: '统计', icon: PieChart },
  { path: '/add', label: '', icon: Plus, isCenter: true },
  { path: '/chat', label: 'AI助手', icon: MessageCircle },
  { path: '/me', label: '我的', icon: User },
];

export function TabBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-gray-100 shadow-[0_-2px_12px_rgba(0,0,0,0.05)]">
      <div className="max-w-md mx-auto flex items-center justify-around h-16 pb-[env(safe-area-inset-bottom)]">
        {tabs.map(tab => {
          const Icon = tab.icon;
          const active = pathname === tab.path;
          if (tab.isCenter) {
            return (
              <button
                key={tab.path}
                onClick={() => navigate(tab.path)}
                className="flex items-center justify-center w-14 h-14 -mt-6 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-lg shadow-emerald-200 active:scale-95 transition-transform"
                aria-label="记一笔"
              >
                <Icon size={28} strokeWidth={2.5} />
              </button>
            );
          }
          return (
            <button
              key={tab.path}
              onClick={() => navigate(tab.path)}
              className={`flex flex-col items-center justify-center gap-0.5 w-16 h-full transition-colors ${
                active ? 'text-emerald-600' : 'text-gray-400'
              }`}
            >
              <Icon size={22} strokeWidth={active ? 2.4 : 2} />
              <span className="text-[10px] font-medium">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
