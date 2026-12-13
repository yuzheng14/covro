import { Switch } from './ui/switch';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';

import { Bell } from 'lucide-react';
import type { BrowserNotifications } from '../hooks/useBrowserNotifications';
import { Button } from './ui/button';

export function NotificationSettings({ notifications }: { notifications: BrowserNotifications }) {
  const { enabled, access, requesting, error, ready, initializing, testing, testResult } =
    notifications;
  const active = enabled && access === 'granted';
  const status = {
    default: t('notifications:permission_not_granted'),
    granted: t('notifications:permission_granted'),
    denied: t('notifications:blocked_by_browser'),
    unsupported: t('notifications:unsupported_browser'),
    insecure: t('notifications:secure_connection_required'),
  }[access];
  const unavailable = !['default', 'granted'].includes(access);
  return (
    <section
      className="notification-dialog settings-section"
      aria-labelledby="notification-dialog-title"
    >
      <div className="notification-control">
        <div>
          <strong id="notification-dialog-title">
            <Bell size={16} aria-hidden />
            {t('notifications:browser_notifications')}
          </strong>
          <span role="status">
            {requesting ? t('notifications:waiting_for_permission') : status} ·{' '}
            {active
              ? error || (!ready && !initializing)
                ? t('notifications:delivery_unavailable')
                : initializing
                  ? t('notifications:preparing_delivery')
                  : t('common:on')
              : t('common:off')}
          </span>
        </div>
        <Switch
          aria-labelledby="notification-dialog-title"
          checked={active}
          aria-describedby="notification-permission-help"
          disabled={requesting || (unavailable && !enabled)}
          onCheckedChange={() => void notifications.toggle()}
        />
      </div>
      <p>{t('notifications:events_description')}</p>
      <p id="notification-permission-help" className="notification-help">
        {access === 'denied'
          ? t('notifications:allow_notifications_in_the_browser_s_site_settings')
          : access === 'insecure'
            ? t('notifications:use_https_localhost_or_127_0_0_1')
            : access === 'unsupported'
              ? t('notifications:use_a_desktop_browser_that_supports_system_notifications')
              : t('notifications:permission_is_requested_only_when_you_click_enable')}
      </p>
      {enabled && access === 'granted' && (
        <Button
          variant="secondary"
          size="sm"
          disabled={!ready || initializing || testing}
          onClick={() => void notifications.test()}
        >
          {t('notifications:send_test_notification')}
        </Button>
      )}
      {testResult && !error && (
        <p className="notification-help" role="status">
          {displayMessage(testResult)}
        </p>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {displayMessage(error)}
        </p>
      )}
      <section className="notification-background" aria-labelledby="notification-background-title">
        <h3 id="notification-background-title">
          {t('notifications:background_notifications_and_sleeping_tabs')}
        </h3>
        <p>{t('notifications:keep_this_page_and_browser_open_background_tabs')}</p>
        <details>
          <summary>{t('notifications:keep_this_site_active')}</summary>
          <ul>
            <li>
              {t('notifications:chrome_settings_performance_always_keep_these_sites_active')}
              <a
                href="https://support.google.com/chrome/answer/12929150?hl=zh-Hans"
                target="_blank"
                rel="noreferrer"
              >
                {t('notifications:settings_instructions')}
              </a>
            </li>
            <li>
              {t('notifications:edge_settings_system_and_performance_performance_always_keep')}
              <a
                href="https://support.microsoft.com/edge/learn-about-performance-features-in-microsoft-edge"
                target="_blank"
                rel="noreferrer"
              >
                {t('notifications:settings_instructions')}
              </a>
            </li>
          </ul>
          <p>{t('notifications:configure_this_manually_in_the_browser_names_may')}</p>
        </details>
      </section>
    </section>
  );
}
