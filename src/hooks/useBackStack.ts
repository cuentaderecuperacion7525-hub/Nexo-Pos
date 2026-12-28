import { Dispatch, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';

type BackEntry = {
  id: number;
  priority: number;
  handler: () => boolean;
};

type BackHistoryState = {
  __nexoGuard?: 'root' | 'home' | 'step' | 'exit-guard';
  depth?: number;
  tag?: string;
};

let nextEntryId = 1;
let lastStepPushAt = 0;
const registry: BackEntry[] = [];

function readHistoryState(): BackHistoryState {
  if (typeof window === 'undefined') return {};
  const raw = window.history.state;
  return raw && typeof raw === 'object' ? (raw as BackHistoryState) : {};
}

export function getCurrentBackDepth(): number {
  const depth = readHistoryState().depth;
  return typeof depth === 'number' && Number.isFinite(depth) ? depth : 0;
}

/**
 * Seeds the initial [root(0), home(1)] guard once on startup.
 */
export function initBackHistoryGuard(): void {
  if (typeof window === 'undefined') return;
  const state = readHistoryState();
  if (!state.__nexoGuard) {
    window.history.replaceState({ __nexoGuard: 'root', depth: 0 } satisfies BackHistoryState, '', window.location.href);
    window.history.pushState({ __nexoGuard: 'home', depth: 1 } satisfies BackHistoryState, '', window.location.href);
  } else if (state.__nexoGuard === 'root') {
    window.history.pushState({ __nexoGuard: 'home', depth: 1 } satisfies BackHistoryState, '', window.location.href);
  }
}

/**
 * Pushes a genuine history entry tied to a user action so browsers/WebViews
 * (Chrome/Android History Manipulation Intervention) never skip Back steps.
 */
export function pushBackHistoryStep(tag: string): void {
  if (typeof window === 'undefined') return;
  try {
    const state = readHistoryState();
    // Ensure we always have a root(0) underneath before pushing a step
    if (!state.__nexoGuard) {
      window.history.replaceState({ __nexoGuard: 'root', depth: 0 } satisfies BackHistoryState, '', window.location.href);
      window.history.pushState({ __nexoGuard: 'home', depth: 1 } satisfies BackHistoryState, '', window.location.href);
    } else if (state.__nexoGuard === 'root') {
      window.history.pushState({ __nexoGuard: 'home', depth: 1 } satisfies BackHistoryState, '', window.location.href);
    }
    const nextDepth = getCurrentBackDepth() + 1;
    lastStepPushAt = Date.now();
    window.history.pushState(
      { __nexoGuard: 'step', depth: nextDepth, tag } satisfies BackHistoryState,
      '',
      window.location.href,
    );
  } catch {
    // Ignore restricted history API contexts
  }
}

/**
 * Re-arms the home guard on a real user gesture (pointerdown/click) if a prior
 * Back press at root left the browser sitting on depth 0.
 */
export function rearmBackGuardIfNeeded(): void {
  if (typeof window === 'undefined') return;
  const state = readHistoryState();
  if (state.__nexoGuard === 'root') {
    try {
      window.history.pushState({ __nexoGuard: 'home', depth: 1 } satisfies BackHistoryState, '', window.location.href);
    } catch {
      // Ignore restricted history API contexts
    }
  }
}

/**
 * Pushes a temporary exit-guard entry when showing the double-back-to-exit toast.
 */
export function pushExitGuard(): void {
  if (typeof window === 'undefined') return;
  try {
    lastStepPushAt = Date.now();
    window.history.pushState(
      { __nexoGuard: 'exit-guard', depth: 1 } satisfies BackHistoryState,
      '',
      window.location.href,
    );
  } catch {
    // Ignore restricted history API contexts
  }
}

/**
 * Watches for newly mounted modal overlays (`div.fixed.inset-0`) triggered by user taps
 * and pushes a genuine history entry (deduped against explicit handlers within 120ms)
 * so closing any dialog via Back never consumes an underlying tab or module step.
 */
export function observeOverlayHistory(): () => void {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {};
  }
  const seen = new WeakSet<Element>();
  const isModalOverlay = (el: Element): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    if (!el.matches('div.fixed.inset-0')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
      return false;
    }
    return Boolean(el.querySelector('button:not([disabled])'));
  };

  // Mark any already-mounted overlays so startup never pushes extra entries
  document.querySelectorAll('div.fixed.inset-0').forEach((el) => seen.add(el));

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of Array.from(m.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        const candidates = node.matches('div.fixed.inset-0')
          ? [node]
          : Array.from(node.querySelectorAll('div.fixed.inset-0'));
        for (const el of candidates) {
          if (seen.has(el)) continue;
          seen.add(el);
          if (!isModalOverlay(el)) continue;
          if (Date.now() - lastStepPushAt < 120) continue;
          pushBackHistoryStep('modal:auto');
        }
      }
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

/**
 * Registers a LIFO back-navigation handler. Higher priority runs first;
 * among equal priorities, the most recently mounted handler runs first.
 */
export function useBackHandler(
  handler: () => boolean,
  priority = 10,
  enabled = true,
  pushHistoryOnEnable?: string,
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    if (pushHistoryOnEnable) {
      pushBackHistoryStep(pushHistoryOnEnable);
    }
    const entry: BackEntry = {
      id: nextEntryId++,
      priority,
      handler: () => handlerRef.current(),
    };
    registry.push(entry);
    return () => {
      const idx = registry.findIndex((item) => item.id === entry.id);
      if (idx >= 0) registry.splice(idx, 1);
    };
  }, [priority, enabled, pushHistoryOnEnable]);
}

/**
 * Dispatches a back request to registered handlers within a priority range.
 * Returns true if any handler consumed the action.
 */
export function dispatchBackRequest(minPriority = -Infinity, maxPriority = Infinity): boolean {
  const ordered = registry
    .filter((entry) => entry.priority >= minPriority && entry.priority <= maxPriority)
    .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.id - a.id));
  for (const entry of ordered) {
    if (entry.handler()) return true;
  }
  return false;
}

/**
 * Drop-in replacement for useState on internal module tabs/sub-menus.
 * Tracks visited values in a LIFO stack AND pushes a real history step on each
 * tab change so Android/Chrome Back never skips steps.
 */
export function useBackTabState<T>(
  initialValue: T,
  priority = 10,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setRawValue] = useState<T>(initialValue);
  const valueRef = useRef<T>(initialValue);
  const stackRef = useRef<T[]>([initialValue]);
  valueRef.current = value;

  const setValue: Dispatch<SetStateAction<T>> = useCallback((action) => {
    const prev = valueRef.current;
    const next = typeof action === 'function' ? (action as (curr: T) => T)(prev) : action;
    if (Object.is(next, prev)) return;
    const stack = stackRef.current;
    if (stack[stack.length - 1] !== next) {
      stack.push(next);
      if (stack.length > 20) stack.splice(0, stack.length - 20);
      pushBackHistoryStep(`tab:${String(next)}`);
    }
    valueRef.current = next;
    setRawValue(next);
  }, []);

  useBackHandler(() => {
    const stack = stackRef.current;
    if (stack.length <= 1) return false;
    stack.pop();
    const prev = stack[stack.length - 1];
    valueRef.current = prev;
    setRawValue(prev);
    return true;
  }, priority);

  return [value, setValue];
}

function isElementVisible(el: Element): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Fallback that closes the topmost visible fixed modal overlay (`fixed inset-0`)
 * when Back is pressed and no explicit handler consumed it.
 */
export function tryCloseTopmostOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  const overlays = Array.from(document.querySelectorAll('div.fixed.inset-0')).filter((el) => {
    if (!isElementVisible(el)) return false;
    if (window.getComputedStyle(el).pointerEvents === 'none') return false;
    const hasButton = el.querySelector('button:not([disabled])');
    return Boolean(hasButton);
  });

  if (overlays.length === 0) return false;

  const ranked = overlays
    .map((el, domIndex) => {
      const zRaw = window.getComputedStyle(el).zIndex;
      const z = Number.isFinite(Number(zRaw)) ? Number(zRaw) : 0;
      return { el, z, domIndex };
    })
    .sort((a, b) => (b.z !== a.z ? b.z - a.z : b.domIndex - a.domIndex));

  const topOverlay = ranked[0].el;
  const buttons = Array.from(topOverlay.querySelectorAll('button:not([disabled])')) as HTMLButtonElement[];

  const labeledClose = buttons.find((btn) => {
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.toLowerCase();
    return label.includes('cerrar') || label.includes('cancelar') || label.includes('close');
  });
  if (labeledClose) {
    labeledClose.click();
    return true;
  }

  const textClose = buttons.find((btn) => {
    const text = (btn.textContent || '').trim().toLowerCase();
    return (
      text === 'cerrar' ||
      text === 'cancelar' ||
      text === 'entendido' ||
      text === 'volver' ||
      text === 'regresar' ||
      text === 'listo'
    );
  });
  if (textClose) {
    textClose.click();
    return true;
  }

  const iconClose = buttons.find((btn) => {
    const text = (btn.textContent || '').trim();
    if (text.length > 0) return false;
    return Boolean(btn.querySelector('svg.lucide-x'));
  });
  if (iconClose) {
    iconClose.click();
    return true;
  }

  return false;
}
