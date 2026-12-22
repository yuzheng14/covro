import { z } from 'zod';

export const reviewPolicySchema = z.strictObject({
  ready: z.boolean(),
  paused: z.boolean(),
  limit: z.int().min(1).max(999).nullable(),
});
export type ReviewPolicy = z.infer<typeof reviewPolicySchema>;
export const defaultReviewPolicy: ReviewPolicy = { ready: false, paused: false, limit: null };
export type ReviewSkip =
  'paused' | 'limit' | 'stale' | 'disabled' | 'reset' | 'unavailable' | 'interrupted';
export interface ReviewRecord {
  taskId: string;
  title: string;
  at: number;
  trigger: 'ready' | 'inbox';
  status: 'waiting' | 'skipped' | 'dispatching' | 'acknowledged' | 'failed' | 'unknown';
  reason?: ReviewSkip;
}
export interface ReviewReport {
  used: number;
  remaining: number | null;
  resetsAt: number;
  recent?: ReviewRecord[];
}
