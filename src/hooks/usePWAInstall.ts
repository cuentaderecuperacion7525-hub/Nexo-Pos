import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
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

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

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

  return isOnline;
}

export function useAppUpdates() {
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [swRegistration, setSwRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateStage, setUpdateStage] = useState('');

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      setSwRegistration(reg);
      if (reg.waiting) {
        setNeedRefresh(true);
      }
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void reg.update().catch(() => {});
        setLastChecked(
          new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
        );
      }
    },
    onRegisterError(err) {
      console.warn('Registro de actualizaciones omitido:', err);
    },
  });

  const checkForUpdates = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    setChecking(true);
    try {
      let reg = swRegistration;
      if (!reg && 'serviceWorker' in navigator) {
        reg = (await navigator.serviceWorker.getRegistration()) ?? null;
        if (reg) setSwRegistration(reg);
      }
      if (reg) {
        await reg.update();
        if (reg.waiting) {
          setNeedRefresh(true);
        }
      }
      setLastChecked(
        new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
      );
    } catch {
      // Ignore offline check failures silently
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let lastRunMs = 0;
    const MIN_GAP_MS = 20_000;

    const runSilentCheck = async (force = false) => {
      if (!navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastRunMs < MIN_GAP_MS) return;
      lastRunMs = now;
      try {
        const reg = swRegistration ?? (await navigator.serviceWorker.getRegistration()) ?? null;
        if (!reg) return;
        if (!swRegistration) setSwRegistration(reg);
        await reg.update();
        if (reg.waiting) {
          setNeedRefresh(true);
        }
        setLastChecked(
          new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }),
        );
      } catch {
        // Ignore transient network errors
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runSilentCheck();
      }
    };
    const onFocus = () => {
      void runSilentCheck();
    };
    const onOnline = () => {
      void runSilentCheck(true);
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => {
      void runSilentCheck();
    }, 5 * 60 * 1000);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [swRegistration, setNeedRefresh]);

  const applyUpdate = async () => {
    if (updating) return;
    setUpdating(true);
    setUpdateProgress(20);
    setUpdateStage('Preparando actualización...');

    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    const steps = [45, 62, 72, 82];
    let stepIndex = 0;
    let progressTimer: number | undefined;

    try {
      await sleep(160);
      setUpdateProgress(steps[0]);
      setUpdateStage('Activando nueva versión en este dispositivo...');

      progressTimer = window.setInterval(() => {
        stepIndex += 1;
        if (stepIndex < steps.length) {
          setUpdateProgress(steps[stepIndex]);
        }
      }, 180);

      await Promise.race([
        updateServiceWorker(true),
        sleep(2500),
      ]);

      if (progressTimer !== undefined) {
        window.clearInterval(progressTimer);
        progressTimer = undefined;
      }

      setUpdateProgress(90);
      setUpdateStage('Actualizando recursos locales...');
      await sleep(220);

      setUpdateProgress(100);
      setUpdateStage('¡Lista! Reiniciando Nexo Pos...');
      await sleep(320);
    } catch {
      if (progressTimer !== undefined) {
        window.clearInterval(progressTimer);
      }
      setUpdateProgress(100);
      setUpdateStage('Reiniciando Nexo Pos...');
    } finally {
      window.location.reload();
    }
  };

  return {
    needRefresh,
    offlineReady,
    checking,
    updating,
    updateProgress,
    updateStage,
    lastChecked,
    checkForUpdates,
    applyUpdate,
    dismissUpdate: () => setNeedRefresh(false),
  };
}
