import { useState } from 'react';

function readCollapsed(prefix: string | undefined): Set<string> {
  if (!prefix) return new Set();
  try {
    return new Set(
      Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix) && localStorage.getItem(key) === '1')
        .map((key) => key.slice(prefix.length)),
    );
  } catch {
    return new Set();
  }
}

export function useProjectDisclosure(scope: string | undefined) {
  // A separate key per project lets tabs update different projects independently.
  const prefix = scope ? `covro.sidebar.collapsed:${scope}:` : undefined;
  const [state, setState] = useState(() => ({ prefix, collapsed: readCollapsed(prefix) }));
  if (state.prefix !== prefix) {
    setState({ prefix, collapsed: readCollapsed(prefix) });
  }
  const setCollapsed = (projectId: string, collapsed: boolean) => {
    setState((previous) => {
      const next = new Set(previous.collapsed);
      if (collapsed) next.add(projectId);
      else next.delete(projectId);
      return { prefix, collapsed: next };
    });
    if (!prefix) return;
    try {
      const key = prefix + projectId;
      if (collapsed) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {
      // The disclosure still works for this page in browsers that block storage.
    }
  };
  return { collapsedProjects: state.collapsed, setCollapsed };
}
