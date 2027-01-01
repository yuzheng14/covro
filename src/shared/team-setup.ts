import type { Team } from './teams.js';

export interface TeamReadiness {
  state: 'ready' | 'unavailable' | 'missing_role' | 'instructions_unavailable';
  revision?: string;
  status?: 'pending' | 'verified' | 'unavailable';
}

export interface TeamSetup {
  enabled: boolean;
  teams: Team[];
}

export type MemberStartup = 'standby' | 'assigned' | 'queued' | 'failed' | 'pending';
export interface StandbyMember {
  projectId: string;
  threadId: string;
  title: string;
  teamName: string;
  role: string | null;
  startup: MemberStartup;
}
