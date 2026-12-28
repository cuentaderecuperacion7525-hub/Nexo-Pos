import { useEffect, useRef, useState } from 'react';

const AUTO_LOCK_KEY = 'cajaclara_autolock_minutes';
export const AUTO_LOCK_OPTIONS = [0, 5, 15, 30] as const;
export type AutoLockMinutes = (typeof AUTO_LOCK_OPTIONS)[number];

function readStoredMinutes(): AutoLockMinutes {
  try {
    const raw = localStorage.getItem(AUTO_LOCK_KEY);
    if (raw === null) return 15;
    const n = Number(raw);
    return (AUTO_LOCK_OPTIONS as readonly number[]).includes(n) ? (n as AutoLockMinutes) : 15;
  } catch {
    return 15;
  }
}

export function useAutoLockSetting() {
  const [minutes, setMinutesState] = useState<AutoLockMinutes>(() => readStoredMinutes());

  const setMinutes = (next: AutoLockMinutes) => {
    setMinutesState(next);
    try {
      localStorage.setItem(AUTO_LOCK_KEY, String(next));
    } catch {
      // ignore storage quota errors
    }
  };

  return { autoLockMinutes: minutes, setAutoLockMinutes: setMinutes };
}

export function useInactivityLock(
  enabled: boolean,
  minutes: AutoLockMinutes,
  onLock: () => void,
) {
  const lastActivityRef = useRef<number>(Date.now());
  const onLockRef = useRef(onLock);

  useEffect(() => {
    onLockRef.current = onLock;
  }, [onLock]);

  useEffect(() => {
    if (!enabled || minutes <= 0) return;

    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };

    const events: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    for (const ev of events) {
      window.addEventListener(ev, bump, { passive: true });
    }

    const timeoutMs = minutes * 60_000;
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        lastActivityRef.current = Date.now();
        onLockRef.current();
      }
    }, 15_000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, bump);
      }
      window.clearInterval(timer);
    };
  }, [enabled, minutes]);
}
