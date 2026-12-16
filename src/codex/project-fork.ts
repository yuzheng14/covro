import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../shared/errors.js';
import type { Config } from './generated/v2/Config.js';
import type { ThreadForkResponse } from './generated/v2/ThreadForkResponse.js';
import type { ProfileProvenance } from './permissions.js';

// A bare fork can inherit the source's last approval policy and sandbox. Only
// forward permission fields from the target, never instructions or credentials.
export function projectForkPolicy(config: Config) {
  const profile = config.default_permissions;
  if (profile != null && (typeof profile !== 'string' || !profile || config.sandbox_mode != null))
    throw new AppError('PERMISSION_MODE_UNAVAILABLE', '无法确定目标项目的权限配置', 409);
  const approvalPolicy = config.approval_policy ?? 'on-request';
  const approvalsReviewer = config.approvals_reviewer ?? 'user';
  const sandbox = config.sandbox_mode ?? 'read-only';
  const expected =
    profile === ':workspace'
      ? 'workspace-write'
      : profile === ':read-only'
        ? 'read-only'
        : profile === ':danger-full-access'
          ? 'danger-full-access'
          : profile
            ? undefined
            : sandbox;
  return {
    params: {
      approvalPolicy,
      approvalsReviewer,
      ...(profile ? { permissions: profile } : { sandbox }),
    },
    matches(result: ThreadForkResponse & ProfileProvenance) {
      if (
        !isDeepStrictEqual(result.approvalPolicy, approvalPolicy) ||
        result.approvalsReviewer !== approvalsReviewer
      )
        return false;
      if (profile && result.activePermissionProfile?.id !== profile) return false;
      // Named profiles are resolved by Codex. Built-ins also have a known boundary.
      if (!expected) return true;
      switch (expected) {
        case 'read-only':
          return result.sandbox.type === 'readOnly' && !result.sandbox.networkAccess;
        case 'workspace-write': {
          const policy = result.sandbox;
          const workspace = config.sandbox_workspace_write;
          return (
            policy.type === 'workspaceWrite' &&
            (!policy.networkAccess || workspace?.network_access === true) &&
            (!workspace?.exclude_tmpdir_env_var || policy.excludeTmpdirEnvVar) &&
            (!workspace?.exclude_slash_tmp || policy.excludeSlashTmp) &&
            policy.writableRoots.every(
              (root) => root === result.cwd || workspace?.writable_roots?.includes(root),
            )
          );
        }
        case 'danger-full-access':
          return result.sandbox.type === 'dangerFullAccess';
        default:
          return false;
      }
    },
  };
}
