// Use the aria-keyshortcuts spelling everywhere except visible key labels.
export const shortcutActions = ['newSession', 'sendAnswer'] as const;
export type ShortcutAction = (typeof shortcutActions)[number];
export type Shortcuts = Record<ShortcutAction, string | null>;

export function defaultShortcuts(mac: boolean) {
  const primary = mac ? 'Meta' : 'Control';
  return { newSession: primary + '+Alt+N', sendAnswer: primary + '+Enter' };
}

export function shortcutLabel(binding: string, mac: boolean) {
  const names: Record<string, string> = mac
    ? { Control: '⌃', Meta: '⌘', Alt: '⌥', Shift: '⇧' }
    : { Control: 'Ctrl' };
  return binding
    .split('+')
    .map((part) => names[part] ?? part)
    .join(' + ');
}

type Key = Pick<KeyboardEvent, 'key' | 'code'>;
function shortcutKey({ key, code }: Key) {
  // Option and non-Latin layouts can change key even for the default ⌘⌥N.
  if (code === 'Enter' || code === 'NumpadEnter') return 'Enter';
  if (code) return /^(Key[A-Z]|Digit[0-9])$/.test(code) ? code.slice(-1) : '';
  return key === 'Enter' ? key : /^[a-z0-9]$/i.test(key) ? key.toUpperCase() : '';
}

export function shortcutFromEvent(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
) {
  if (!event.metaKey && !event.ctrlKey) return '';
  const key = shortcutKey(event);
  if (!key) return '';
  return [
    event.ctrlKey && 'Control',
    event.metaKey && 'Meta',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

export function isShortcutRelease(event: Key, binding: string | null) {
  return shortcutKey(event) === binding?.split('+').at(-1);
}

// Both actions share the workspace. Never silently steal a binding, even on reset.
export function shortcutProblem(
  action: ShortcutAction,
  value: string,
  mac: boolean,
  bindings?: Shortcuts,
) {
  const conflict = shortcutActions.find((other) => other !== action && bindings?.[other] === value);
  if (conflict) return conflict;
  const match = /^(Control|Meta)\+(Alt\+)?(Shift\+)?([A-Z0-9]|Enter)$/.exec(value);
  if (!match) return 'unsupported';
  const [, primary, alt, shift, key = ''] = match;
  if (!mac && primary === 'Meta') return 'reserved';
  if (key === 'Enter') return action === 'newSession' ? 'composer' : undefined;

  // Leave common tab, window, devtools and editing commands to the browser.
  if (!alt && !shift && '0123456789ACDEFGHIJKLNOPQRSTUVWXYZ'.includes(key)) return 'reserved';
  if (!alt && shift && 'BCDIJNPQRTVWZ'.includes(key)) return 'reserved';
  if (mac) {
    if (!alt && (shift ? '3456' : 'BM').includes(key)) return 'reserved';
    if (alt && (primary === 'Control' || 'CDEHIJLMUW'.includes(key))) return 'reserved';
  } else if (alt && !shift && 'LT'.includes(key)) return 'reserved';
}

export function readShortcuts(raw: string | null, mac: boolean): Shortcuts {
  const defaults = defaultShortcuts(mac);
  if (!raw) return defaults;
  let saved: Partial<Shortcuts>;
  try {
    saved = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!saved || typeof saved !== 'object') return defaults;
  const result: Shortcuts = { ...defaults };
  for (const action of shortcutActions) {
    const value = saved[action];
    if (value === null || (typeof value === 'string' && !shortcutProblem(action, value, mac)))
      result[action] = value;
  }
  return result.newSession && result.newSession === result.sendAnswer ? defaults : result;
}

export function shortcutBlocked(event: KeyboardEvent) {
  return Boolean(
    event.defaultPrevented ||
    event.isComposing ||
    event.key === 'Dead' ||
    event.key === 'Process' ||
    event.keyCode === 229 ||
    event.getModifierState('AltGraph') ||
    (event.target instanceof Element &&
      event.target.closest(
        'dialog[open], [role="dialog"]:not(#workspace-navigation), [role="alertdialog"], [role="combobox"], [inert]',
      )) ||
    document.querySelector(
      '[aria-modal="true"]:not(#workspace-navigation), [role="listbox"], [role="menu"], .file-path-popover',
    ) ||
    // An unsupported pseudo-class invalidates the entire selector on older webviews.
    document.querySelector(CSS.supports('selector(:modal)') ? 'dialog:modal' : 'dialog[open]') ||
    (CSS.supports('selector(:popover-open)') && document.querySelector('[popover]:popover-open')),
  );
}
