export const githubQueryMethods = ['direct', 'cli'] as const;
export type GithubQueryMethod = (typeof githubQueryMethods)[number];

export type GithubQueryFailure =
  | 'unavailable'
  | 'rateLimited'
  | 'cliUnavailable'
  | 'cliNotLoggedIn'
  | 'cliAuthFailed'
  | 'cliAccessDenied';

export interface GithubQuerySettings {
  method: GithubQueryMethod;
}

export type GithubQueryProbe = GithubQuerySettings & { reason?: GithubQueryFailure };
