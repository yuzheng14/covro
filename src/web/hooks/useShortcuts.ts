import { useSyncExternalStore } from 'react';
import { defaultShortcuts, readShortcuts, shortcutActions, type Shortcuts } from '../lib/shortcuts';

export const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
export const defaults = defaultShortcuts(mac);
const storageKey = 'covro.shortcuts.v1';

function load() {
  try {
    return { bindings: readShortcuts(localStorage.getItem(storageKey), mac), saved: true };
  } catch {
    return { bindings: defaults, saved: false };
  }
}

let snapshot = load();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useShortcuts() {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export function saveShortcuts(bindings: Shortcuts) {
  // Persist only overrides. A missing key follows the platform default, null disables it.
  const changes = shortcutActions.filter((action) => bindings[action] !== defaults[action]);
  try {
    if (changes.length)
      localStorage.setItem(
        storageKey,
        JSON.stringify(Object.fromEntries(changes.map((action) => [action, bindings[action]]))),
      );
    else localStorage.removeItem(storageKey);
    snapshot = { bindings, saved: true };
  } catch {
    snapshot = { bindings, saved: false };
  }
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    snapshot = load();
    listeners.forEach((listener) => listener());
  });
