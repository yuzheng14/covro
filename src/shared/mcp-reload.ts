export type McpReloadRequest = { threadId?: string };
export type McpReloadServerState =
  | 'connected'
  | 'starting'
  | 'notStarted'
  | 'authenticationRequired'
  | 'failed'
  | 'cancelled'
  | 'disabled'
  | 'unknown';
export type McpReloadResult = {
  status: 'reloaded' | 'unverified' | 'partial' | 'failed' | 'timeout' | 'unsupported';
  servers: { name: string; status: McpReloadServerState }[];
};
