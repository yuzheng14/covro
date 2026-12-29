import { z } from 'zod';
import { teamSourceSchema, type Team } from './teams.js';

const id = teamSourceSchema.shape.threadId;
export const teamAuthorizationSchema = z.strictObject({
  threadId: id,
  projectId: id,
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((value) => !value.includes('\0'))
    .nullable(),
});

export interface TeamAuthorization {
  projectId: string;
  name: string;
  expiresAt: number;
}

export interface TeamReadiness {
  state: 'ready' | 'unavailable' | 'missing_role' | 'instructions_unavailable';
  revision?: string;
  status?: 'pending' | 'verified' | 'unavailable';
}

export interface TeamSetup {
  enabled: boolean;
  authorization: TeamAuthorization | null;
  teams: Team[];
}
