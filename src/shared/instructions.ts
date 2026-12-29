import { z } from 'zod';

export const MAX_INSTRUCTION_LENGTH = 8000;
export const saveInstructionsSchema = z.strictObject({
  content: z
    .string()
    .max(MAX_INSTRUCTION_LENGTH)
    .refine((text) => !text.includes('\0') && isWellFormedText(text)),
  enabled: z.boolean(),
  expectedVersion: z.int().nonnegative(),
});

// Reject unpaired surrogates rather than silently changing them on SQLite's UTF-8 boundary.
function isWellFormedText(text: string) {
  return !/[\ud800-\udfff]/u.test(text);
}

export type SaveInstructions = z.infer<typeof saveInstructionsSchema>;
export interface InstructionRecord {
  content: string;
  enabled: boolean;
  version: number;
  updatedAt: number | null;
  defaultContent?: string;
}

export interface InstructionLayer extends InstructionRecord {
  scope: 'instance' | 'team' | 'role' | 'session';
  teamId?: string;
  teamName?: string;
  role?: string;
  isDefault?: boolean;
}

export interface EffectiveInstructions {
  threadId: string;
  revision: string;
  status: 'pending' | 'verified' | 'unavailable';
  layers: InstructionLayer[];
}
