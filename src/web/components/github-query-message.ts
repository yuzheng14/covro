import type { GithubQueryFailure, GithubQueryMethod } from '../../shared/github-query';
import { t } from '../i18n';

export function githubQueryError(method: GithubQueryMethod, reason: GithubQueryFailure) {
  switch (reason) {
    case 'rateLimited':
      return t(
        method === 'cli' ? 'updates:githubQueryCliRateLimited' : 'updates:releaseNotesRateLimited',
      );
    case 'cliUnavailable':
      return t('updates:githubQueryCliUnavailable');
    case 'cliNotLoggedIn':
      return t('updates:githubQueryCliNotLoggedIn');
    case 'cliAuthFailed':
      return t('updates:githubQueryCliAuthFailed');
    case 'cliAccessDenied':
      return t('updates:githubQueryCliAccessDenied');
    case 'unavailable':
      return t(method === 'cli' ? 'updates:githubQueryCliFailed' : 'updates:releaseNotesFailed');
  }
}
