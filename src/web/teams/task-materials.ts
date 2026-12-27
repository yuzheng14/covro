import type { TeamTask, TeamResult, TeamInboxItem } from '../../shared/teams';

export function pendingReceipt(item: TeamInboxItem) {
  return (
    item.state === 'pending' ||
    item.state === 'claimed' ||
    item.state === 'needs_info' ||
    (item.state === 'forwarded' && item.kind !== 'result')
  );
}

export interface Material {
  result: TeamResult;
  title: string;
  version: number;
  receipts: TeamInboxItem[];
}

export function taskMaterials(task: TeamTask, results: TeamResult[]) {
  const current = new Map<string, Material>();
  const earlier = new Map<string, Material>();
  const separate: TeamInboxItem[] = [];
  for (const result of results) {
    if (result.taskId === task.id) {
      current.set(result.id, {
        result,
        title: result.title,
        version: result.version,
        receipts: [],
      });
    }
  }
  for (const item of task.inbox ?? []) {
    // The inbox item's own version counts processing events. Only resultVersion
    // identifies a delivery. A missing page must not hide unmatched requests.
    const row = item.kind === 'result' && item.resultId && current.get(item.resultId);
    const version = item.resultVersion;
    if (!row || !version || version < 1 || version > row.version) {
      separate.push(item);
    } else if (version === row.version) {
      row.receipts.push(item);
    } else {
      // A result's revisions are consecutive. Keep an older receipt in the
      // team's handoffs, even if the current version has since gone to the user.
      const key = row.result.id + ':' + version;
      const old = earlier.get(key) ?? {
        result: row.result,
        version,
        title: item.text,
        receipts: [],
      };
      old.receipts.push(item);
      earlier.set(key, old);
    }
  }
  const rows = [...current.values()];
  return {
    forYou: rows.filter((row) => row.result.audience === 'user'),
    handoffs: [...rows.filter((row) => row.result.audience !== 'user'), ...earlier.values()],
    separate,
  };
}
