import { describe, expect, it } from 'vitest';
import {
  defaultShortcuts,
  isShortcutRelease,
  readShortcuts,
  shortcutFromEvent,
  shortcutLabel,
  shortcutProblem,
} from '../../src/web/lib/shortcuts';

describe('shortcut normalization', () => {
  it('keeps physical letters and digits stable across layouts and modifier order', () => {
    const event = {
      key: '˜',
      code: 'KeyN',
      ctrlKey: false,
      metaKey: true,
      altKey: true,
      shiftKey: false,
    };
    expect(shortcutFromEvent(event)).toBe('Meta+Alt+N');
    expect(shortcutFromEvent({ ...event, key: '!', code: 'Digit1', shiftKey: true })).toBe(
      'Meta+Alt+Shift+1',
    );
    expect(shortcutFromEvent({ ...event, key: 'n', code: '' })).toBe('Meta+Alt+N');
    expect(shortcutFromEvent({ ...event, key: 'Enter', code: 'NumpadEnter', altKey: false })).toBe(
      'Meta+Enter',
    );
    expect(isShortcutRelease({ key: 'н', code: 'KeyY' }, 'Control+Alt+Y')).toBe(true);
    expect(isShortcutRelease({ key: 'Enter', code: 'Enter' }, null)).toBe(false);
    expect(shortcutLabel('Meta+Alt+Shift+Y', true)).toBe('⌘ + ⌥ + ⇧ + Y');
    expect(shortcutLabel('Control+Shift+Enter', false)).toBe('Ctrl + Shift + Enter');
  });

  it.each([true, false])(
    'rejects duplicates, editing, browser and unsafe navigation chords (mac=%s)',
    (mac) => {
      const defaults = defaultShortcuts(mac);
      const primary = mac ? 'Meta' : 'Control';
      expect(shortcutProblem('newSession', defaults.newSession, mac, defaults)).toBeUndefined();
      expect(shortcutProblem('sendAnswer', defaults.newSession, mac, defaults)).toBe('newSession');
      expect(shortcutProblem('newSession', defaults.sendAnswer, mac, defaults)).toBe('sendAnswer');
      expect(shortcutProblem('newSession', primary + '+Shift+Enter', mac)).toBe('composer');
      expect(shortcutProblem('sendAnswer', primary + '+Shift+Enter', mac)).toBeUndefined();
      for (const key of [
        'N',
        'W',
        'R',
        'I',
        'P',
        '1',
        '0',
        'C',
        'X',
        'V',
        'Z',
        'Shift+T',
        'Shift+N',
      ])
        expect(shortcutProblem('sendAnswer', primary + '+' + key, mac)).toBe('reserved');
      for (const key of ['', 'Enter', 'a', 'Shift+Enter', 'Alt+X', 'Control+Meta+A', 'Control+Tab'])
        expect(shortcutProblem('sendAnswer', key, mac)).toBe('unsupported');
    },
  );

  it('distinguishes absence from unbinding and rejects corrupt, unsafe or conflicting preferences', () => {
    const defaults = defaultShortcuts(false);
    for (const raw of [
      null,
      'not json',
      'null',
      '[]',
      '{"newSession":true}',
      '{"sendAnswer":"Control+V"}',
      '{"newSession":"Meta+Alt+Y"}',
      '{"sendAnswer":"Control+Alt+N"}',
    ])
      expect(readShortcuts(raw, false)).toEqual(defaults);
    expect(readShortcuts('{"newSession":null,"sendAnswer":"Control+Alt+N"}', false)).toEqual({
      newSession: null,
      sendAnswer: 'Control+Alt+N',
    });
    expect(readShortcuts('{"sendAnswer":null,"unknown":"Control+Alt+S"}', true)).toEqual({
      ...defaultShortcuts(true),
      sendAnswer: null,
    });
  });
});
