import { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { ThemeConfig } from '../data/themes';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone ===
        true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>Mode hors ligne — Reconnectez-vous pour les mises en FCFA.</span>
    </div>
  );
}

interface PWAInstallModalButtonProps {
  theme: ThemeConfig;
  apkDownloadUrl: string;
}

export function PWAInstallButton({
  theme,
  apkDownloadUrl,
}: PWAInstallModalButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setModalOpen(true);
  };

  if (isInstalled && !apkDownloadUrl) return null;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap min-h-[44px] ${theme.buttonSecondaryClass}`}
      >
        <Download className="w-4 h-4" aria-hidden="true" />
        <span>Télécharger l’app</span>
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D16] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-modal-title"
        >
          <div
            className={`w-full max-w-md rounded-2xl border p-6 space-y-5 ${theme.cardClass}`}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="Icône officielle INDUFUKU"
                  className="w-12 h-12 rounded-xl border border-black/10"
                />
                <div>
                  <h2
                    id="pwa-modal-title"
                    className="font-display text-xl font-bold"
                  >
                    Installer INDUFUKU
                  </h2>
                  <p className={`text-xs ${theme.textSecondaryClass}`}>
                    Application Web Progressive (Android, iPhone &amp; PC)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fermer"
                className={`p-2 rounded-lg cursor-pointer ${theme.buttonSecondaryClass}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className={`rounded-xl border p-4 text-sm space-y-2 ${theme.cardMutedClass}`}>
                <p className="font-semibold">Installation sur iPhone / iPad (Safari) :</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>Appuie sur le bouton <strong>Partager</strong> dans la barre Safari.</li>
                  <li>Fais défiler et sélectionne <strong>Sur l’écran d’accueil</strong>.</li>
                  <li>Confirme en touchant <strong>Ajouter</strong>.</li>
                </ol>
              </div>
            ) : (
              <div className={`rounded-xl border p-4 text-sm space-y-2 ${theme.cardMutedClass}`}>
                <p className="font-semibold">Installation directe sur Android / Chrome :</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>Ouvre le menu du navigateur (<strong>⋮</strong>).</li>
                  <li>Choisis <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.</li>
                </ol>
              </div>
            )}

            {apkDownloadUrl ? (
              <a
                href={apkDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-colors ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                <Smartphone className="w-4 h-4" aria-hidden="true" />
                <span>Télécharger l’APK Android officiel</span>
              </a>
            ) : (
              <div className={`text-xs ${theme.textSecondaryClass}`}>
                Le packaging Android APK (Capacitor) est configuré dans{' '}
                <code className="font-mono">capacitor.config.json</code>. L’administrateur peut renseigner l’URL de l’APK signé hébergé dès sa compilation sur SDK Android.
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
