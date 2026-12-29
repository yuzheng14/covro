import type { Team, TeamMember } from '../../shared/teams.js';
import type { TeamReadiness } from '../../shared/team-setup.js';
import type { InstructionService } from '../instructions.js';

// Pending means the exact layers can be supplied on the first turn. A later
// acknowledgement is distinct from readiness to submit that turn.
export function readiness(
  instructions: Pick<InstructionService, 'effective'>,
  team: Team,
  member: TeamMember,
): TeamReadiness {
  if (!member.available) return { state: 'unavailable' };
  const role = team.memberRoles?.find((r) => r.threadId === member.threadId);
  if (!role?.responsibility) return { state: 'missing_role' };
  try {
    const { threadId, revision, layers, status } = instructions.effective(member.threadId);
    const included = layers.some((l) => l.teamId === team.id && l.scope === 'team');
    const assigned = layers.some(
      (l) =>
        l.scope === 'role' &&
        l.teamId === team.id &&
        l.enabled &&
        l.version === team.version &&
        l.role === role.role &&
        l.content === role.responsibility,
    );
    if (
      threadId === member.threadId &&
      revision &&
      included &&
      assigned &&
      (status === 'pending' || status === 'verified')
    )
      return { state: 'ready', revision, status };
  } catch {
    // A stale workspace or unreadable instruction layer blocks only this member.
  }
  return { state: 'instructions_unavailable', status: 'unavailable' };
}
