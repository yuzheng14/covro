// Backup IDs have already passed backupIdSchema. A config path is arbitrary
// text, so keep it one literal POSIX shell argument, even when it contains $.
export function backupRestoreCommand(id: string, configPath: string, step: 'preview' | 'confirm') {
  const path = "'" + configPath.replaceAll("'", "'\\''") + "'";
  const confirmation = step === 'confirm' ? ' --confirm ' + id : '';
  return 'covro backup restore ' + id + confirmation + ' --config ' + path;
}
