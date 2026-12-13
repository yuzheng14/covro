import { useEffect, useEffectEvent } from 'react';
import { isShortcutRelease, shortcutBlocked, shortcutFromEvent } from '../lib/shortcuts';
import { useShortcuts } from './useShortcuts';

/** Keep navigation behind editors' key handlers and out of modal/popup interactions. */
export function useNewSessionShortcut(enabled: boolean, onCreate: () => void) {
  const {
    bindings: { newSession },
  } = useShortcuts();
  const releaseKey = useEffectEvent((event: KeyboardEvent) => isShortcutRelease(event, newSession));
  const create = useEffectEvent((event: KeyboardEvent) => {
    if (
      !enabled ||
      !newSession ||
      shortcutFromEvent(event) !== newSession ||
      shortcutBlocked(event)
    )
      return;
    // The composer explicitly supports switching drafts. Leave search, answers,
    // Shell and other editors alone. The project drawer remains navigable.
    if (
      event.target instanceof Element &&
      event.target.closest(
        'input, textarea, select, [contenteditable], [role="textbox"], [role="searchbox"]',
      ) &&
      !event.target.matches('[data-session-shortcut]')
    )
      return;
    event.preventDefault();
    onCreate();
  });
  useEffect(() => {
    let composing = false;
    let compositionEndedAt = -Infinity;
    const reset = () => {
      composing = false;
      compositionEndedAt = -Infinity;
    };
    const startComposition = () => {
      composing = true;
    };
    const endComposition = () => {
      composing = false;
      compositionEndedAt = performance.now();
    };
    const release = (event: KeyboardEvent) => {
      if (releaseKey(event)) compositionEndedAt = -Infinity;
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.repeat || composing || performance.now() - compositionEndedAt < 100) return;
      create(event);
    };
    document.addEventListener('compositionstart', startComposition, true);
    document.addEventListener('compositionend', endComposition, true);
    document.addEventListener('blur', reset, true);
    document.addEventListener('keyup', release);
    document.addEventListener('keydown', keydown);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('compositionstart', startComposition, true);
      document.removeEventListener('compositionend', endComposition, true);
      document.removeEventListener('blur', reset, true);
      document.removeEventListener('keyup', release);
      document.removeEventListener('keydown', keydown);
      window.removeEventListener('blur', reset);
    };
  }, []);
}
