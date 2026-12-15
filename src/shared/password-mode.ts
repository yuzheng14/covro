export type LoginChange = 'initialize' | 'enable' | 'disable';
export type LoginCheck =
  | { state: 'insecure'; addresses: string[] }
  | { state: 'origins'; addresses: string[] }
  | { state: 'manual' | 'waiting'; enabled: boolean }
  | { state: 'readonly' | 'conflict' | 'busy' | 'unavailable' }
  | { state: 'ready'; action: LoginChange; probe: string; domain: boolean; automatic: boolean };
export type LoginSaved = Extract<LoginCheck, { enabled: boolean }>;
