// A display reference identifies a task. Neither the marker nor a historical
// tool result can attest to its current name, schedule or state.
export function parseAutomationReference(source: string): string | undefined {
  const match = /^\uE200genui\uE202[ \t]*(\{[^\r\n\uE200\uE201]*\})[ \t]*\uE201$/.exec(source);
  if (!match?.[1] || match[1].length > 4096) return;
  try {
    const payload = JSON.parse(match[1]) as Record<string, unknown>;
    if (Object.keys(payload).length !== 1) return;
    const display = payload.display_automation;
    if (!display || typeof display !== 'object' || !('automation_id' in display)) return;
    const id = display.automation_id;
    if (typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(id)) return id;
  } catch {
    return;
  }
}
