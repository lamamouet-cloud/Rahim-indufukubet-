import { useState } from 'react';
import {
  Bell,
  Bot,
  Coins,
  Dices,
  Home,
  Radio,
  Search,
  Ticket,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import { GameScreen, NotificationRecord, ThemeId } from '../types/game';
import { formatFcfa } from '../utils/phonetics';

interface TopBarProps {
  theme: ThemeConfig;
  activeScreen: GameScreen;
  availableFcfa: number;
  isAdmin: boolean;
  casinoAuthorized: boolean;
  searchQuery: string;
  slipCount: number;
  liveCount?: number;
  notifications?: NotificationRecord[];
  unreadCount?: number;
  onMarkNotificationsRead?: (id?: string) => void;
  onSearchChange: (q: string) => void;
  onToggleDarkLight: (next: ThemeId) => void;
  onNavigate: (screen: GameScreen) => void;
  onOpenRecharge: () => void;
  onOpenAiAssistant?: () => void;
}

export function TopBar({
  theme,
  activeScreen,
  availableFcfa,
  isAdmin,
  casinoAuthorized,
  searchQuery,
  slipCount,
  liveCount = 0,
  notifications = [],
  unreadCount = 0,
  onMarkNotificationsRead,
  onSearchChange,
  onNavigate,
  onOpenRecharge,
  onOpenAiAssistant,
}: TopBarProps) {
  const [notifOpen, setNotifOpen] = useState(false);

  const menuItems: Array<{
    id: GameScreen;
    label: string;
    badge?: number;
    isLive?: boolean;
  }> = [
    { id: 'HOME', label: 'Accueil' },
    { id: 'LIVE', label: 'Live', badge: liveCount, isLive: true },
    { id: 'SPORTS', label: 'Sports' },
    ...(casinoAuthorized
      ? [{ id: 'CASINO' as GameScreen, label: 'Casino' }]
      : []),
    { id: 'ARCADE', label: 'Mini-Jeux' },
    { id: 'FIFA', label: 'FIFA / Esports' },
    { id: 'LOBBY', label: 'Jeux' },
    { id: 'DUEL', label: 'Duels' },
    { id: 'COMMUNITY', label: 'Communauté' },
  ];

  const isGameActive = (id: GameScreen) =>
    activeScreen === id ||
    (id === 'FIFA' && activeScreen === 'ESPORTS') ||
    (id === 'LOBBY' &&
      (activeScreen === 'PLAYING' || activeScreen === 'SUMMARY'));

  return (
    <header className="sticky top-0 z-30 bg-[#FFFFFF] text-[#111827] border-b border-[#E5E7EB]">
      {/* Ligne 1 : Marque bloc rouge pur + Recherche + Actions solides */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('HOME')}
          className="inline-flex items-center gap-2 bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] px-2.5 py-1 rounded-lg font-display text-base sm:text-xl font-extrabold italic tracking-tight whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <img
            src="/assets/aistudio/1796900528521_a1c4715b.jpg"
            alt="Logo INDUFUKUBET"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-md object-cover bg-[#090D16] shrink-0"
          />
          <span>INDUFUKUBET</span>
        </button>

        {/* Barre de recherche solide */}
        <div className="order-3 sm:order-2 w-full sm:w-auto sm:flex-1 sm:max-w-md relative">
          <Search
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-[#6B7280]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Rechercher un match, équipe ou ligue..."
            aria-label="Rechercher un match, une équipe ou une ligue"
            className="w-full rounded-full bg-[#F1F2F4] border border-[#E5E7EB] pl-9 pr-8 py-1.5 sm:py-2 text-xs sm:text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D91B24]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Effacer la recherche"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Actions droite solides (sans transparence) */}
        <div className="order-2 sm:order-3 flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={() => onNavigate('WALLET')}
            title="Ouvrir mon portefeuille FCFA"
            className={`px-3 py-2 rounded-lg text-[11px] sm:text-sm font-mono-tabular font-extrabold whitespace-nowrap cursor-pointer min-h-[38px] transition-colors ${
              activeScreen === 'WALLET' || activeScreen === 'WITHDRAW'
                ? 'bg-[#D91B24] text-[#FFFFFF]'
                : 'bg-[#111827] hover:bg-[#1F2937] text-[#FFFFFF]'
            }`}
          >
            {formatFcfa(availableFcfa)}
          </button>

          <button
            type="button"
            onClick={onOpenRecharge}
            className="inline-flex items-center gap-1 px-3 sm:px-3.5 py-2 rounded-lg bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] text-[11px] sm:text-sm font-extrabold whitespace-nowrap cursor-pointer min-h-[38px] transition-colors"
          >
            <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Déposer</span>
          </button>

          {onOpenAiAssistant && (
            <button
              type="button"
              onClick={onOpenAiAssistant}
              title="Assistant Paris IA"
              aria-label="Ouvrir l'Assistant Paris IA"
              className="px-2.5 py-2 rounded-lg bg-[#FFFFFF] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827] cursor-pointer min-h-[38px] inline-flex items-center gap-1.5"
            >
              <Bot className="w-4 h-4 shrink-0 text-[#D91B24]" aria-hidden="true" />
              <span className="hidden md:inline text-xs font-bold whitespace-nowrap">
                Assistant IA
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label="Notifications"
            title="Notifications"
            className="relative p-2 rounded-lg bg-[#FFFFFF] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827] cursor-pointer min-h-[38px] min-w-[38px] flex items-center justify-center"
          >
            <Bell className="w-4 h-4" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#D91B24] text-[#FFFFFF] text-[10px] font-mono-tabular font-bold flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 top-12 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-[#FFFFFF] border border-[#E5E7EB] p-3.5 shadow-xl z-50 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#111827]">
                <span>Notifications ({unreadCount} non lue(s))</span>
                <div className="flex items-center gap-2">
                  {unreadCount > 0 && onMarkNotificationsRead && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationsRead()}
                      className="underline font-semibold text-[#D91B24] cursor-pointer"
                    >
                      Tout lire
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="text-[#4B5563] hover:text-[#111827] cursor-pointer"
                    aria-label="Fermer les notifications"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {notifications.length === 0 ? (
                <p className="text-xs py-2 text-[#4B5563]">
                  Aucune notification pour le moment.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                  {notifications.slice(0, 15).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        if (!n.readAt) onMarkNotificationsRead?.(n.id);
                      }}
                      className={`w-full text-left rounded-xl border p-2.5 text-xs space-y-0.5 cursor-pointer ${
                        !n.readAt ? theme.accentSoftClass : theme.cardMutedClass
                      }`}
                    >
                      <div className="font-bold">{n.title}</div>
                      <div className="text-[#374151]">{n.message}</div>
                      <div className="text-[10px] text-[#6B7280] font-mono-tabular">
                        {new Date(n.createdAt).toLocaleString('fr-FR')}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Ligne 2 : Pilules de navigation solides (Noir actif / Blanc inactif) */}
      <div className="border-t border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 flex items-center justify-between gap-3">
          <nav
            aria-label="Navigation principale"
            className="flex items-center gap-2 py-2 overflow-x-auto no-scrollbar w-full lg:w-auto"
          >
            {menuItems.map((item) => {
              const active = isGameActive(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[36px] ${
                    active
                      ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                      : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
                  }`}
                >
                  {item.isLive && (
                    <span className="w-5 h-5 rounded-full bg-[#D91B24] text-[#FFFFFF] inline-flex items-center justify-center shrink-0">
                      <Radio className="w-3 h-3" aria-hidden="true" />
                    </span>
                  )}
                  <span>{item.label}</span>
                  {item.isLive && typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#D91B24] text-[#FFFFFF] text-[10px] font-mono-tabular font-extrabold leading-none">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onNavigate('ADMIN')}
              className={`lg:hidden px-3.5 py-1.5 rounded-full border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[36px] ${
                activeScreen === 'ADMIN'
                  ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                  : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB]'
              }`}
            >
              {isAdmin ? 'Admin' : 'Accès Admin'}
            </button>
          </nav>

          <div className="hidden lg:flex items-center gap-2 text-xs font-bold shrink-0 py-2">
            <button
              type="button"
              onClick={() => onNavigate('COUPON')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border cursor-pointer transition-colors min-h-[36px] whitespace-nowrap ${
                activeScreen === 'COUPON'
                  ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                  : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
              }`}
            >
              <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mes coupons ({slipCount})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('HISTORY')}
              className={`px-3.5 py-1.5 rounded-full border cursor-pointer transition-colors min-h-[36px] whitespace-nowrap ${
                activeScreen === 'HISTORY'
                  ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                  : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
              }`}
            >
              Historique
            </button>
            <button
              type="button"
              onClick={() => onNavigate('PROFILE')}
              className={`px-3.5 py-1.5 rounded-full border cursor-pointer transition-colors min-h-[36px] whitespace-nowrap ${
                activeScreen === 'PROFILE'
                  ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                  : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
              }`}
            >
              Profil
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ADMIN')}
              className={`px-3.5 py-1.5 rounded-full border cursor-pointer transition-colors min-h-[36px] whitespace-nowrap ${
                activeScreen === 'ADMIN'
                  ? 'bg-[#111827] text-[#FFFFFF] border-[#111827]'
                  : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#F3F4F6]'
              }`}
            >
              {isAdmin ? 'Admin' : 'Administration'}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}

interface MobileBottomNavProps {
  theme: ThemeConfig;
  activeScreen: GameScreen;
  slipCount: number;
  liveCount?: number;
  onNavigate: (screen: GameScreen) => void;
}

export function MobileBottomNav({
  activeScreen,
  slipCount,
  liveCount = 0,
  onNavigate,
}: MobileBottomNavProps) {
  const items: Array<{
    id: GameScreen;
    label: string;
    icon: typeof Home;
    badge?: number;
    isLive?: boolean;
  }> = [
    { id: 'HOME', label: 'Accueil', icon: Home },
    { id: 'LIVE', label: 'Live', icon: Radio, badge: liveCount, isLive: true },
    { id: 'ARCADE', label: 'Jeux', icon: Dices },
    { id: 'COMMUNITY', label: 'Social', icon: Users },
    { id: 'COUPON', label: 'Coupons', icon: Ticket, badge: slipCount },
    { id: 'PROFILE', label: 'Profil', icon: UserIcon },
  ];

  return (
    <nav
      aria-label="Navigation mobile"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-[#181C24] text-[#FFFFFF] border-t border-[#2A303D] grid grid-cols-6"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active =
          activeScreen === item.id ||
          (item.id === 'HOME' &&
            (activeScreen === 'SPORTS' ||
              activeScreen === 'FIFA' ||
              activeScreen === 'ESPORTS'));
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold cursor-pointer ${
              active
                ? item.isLive
                  ? 'text-[#F87171]'
                  : 'text-[#FACC15]'
                : 'text-[#D1D5DB]'
            }`}
          >
            <div className="relative">
              <Icon className="w-4 h-4" aria-hidden="true" />
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span
                  className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-mono-tabular font-extrabold flex items-center justify-center ${
                    item.isLive
                      ? 'bg-[#FACC15] text-[#111827]'
                      : 'bg-[#D91B24] text-[#FFFFFF]'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </div>
            <span className="truncate max-w-full px-1">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
