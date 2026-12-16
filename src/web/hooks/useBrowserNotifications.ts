import { passwordMode } from '../lib/login-session';
import { scopeKey } from '../../shared/workspace-scope';
import { message } from '../i18n/messages';
import { t } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentNotification, AttentionRequest, TurnCompletion } from '../../shared/types';
import { attentionKey } from '../../shared/thread-attention';
import { api } from '../lib/api';
import {
  NotificationDeliveryError,
  prepareNotificationDelivery,
  showBrowserNotification,
} from '../lib/notification-delivery';
import {
  agentDestination,
  notificationURL,
  parseNotificationURL,
  type NotificationTarget,
  type NotificationDestination,
} from '../lib/notification-navigation';
import {
  claimCompletion,
  claimNotification,
  attentionNotification,
  completionNotification,
  notificationAccess,
  notificationsEnabled,
  NOTIFICATIONS_ENABLED_KEY,
} from '../lib/browser-notifications';

type AutomaticAlert = TurnCompletion | AttentionRequest;

interface Options {
  navigationReady: boolean;
  selectedThreadId?: string;
  settledThreadId?: string;
  projectName: (projectId: string) => string | undefined;
  locatingAgent: boolean;
  openThread: (threadId: string, projectId: string, target?: NotificationTarget) => void;
}

export function useBrowserNotifications(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const mounted = useRef(false);
  const [enabled, setEnabled] = useState(notificationsEnabled);
  const [access, setAccess] = useState(notificationAccess);
  const [requesting, setRequesting] = useState(false);
  const requestInFlight = useRef(false);
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string>();
  const opening = useRef<string>(undefined);
  const [destination, setDestination] = useState<NotificationDestination>();
  const [agentNotifications, setAgentNotifications] = useState<AgentNotification[]>([]);

  const deliveryError = useCallback((problem: unknown) => {
    if (!mounted.current) return;
    const reason = problem instanceof NotificationDeliveryError ? problem.reason : 'delivery';
    setError(message(`notifications:delivery_error_${reason}`));
    setTestResult(undefined);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const refresh = () => {
      setEnabled(notificationsEnabled());
      setAccess(notificationAccess());
    };
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === NOTIFICATIONS_ENABLED_KEY) refresh();
    };
    const navigate = (value: unknown) => {
      const next = parseNotificationURL(value);
      if (next) setDestination(next);
      return next;
    };
    const fromURL = () => {
      const next = navigate(window.location.href);
      if (next && !passwordMode && next.target?.kind !== 'agent')
        history.replaceState(history.state, '', window.location.pathname + window.location.search);
    };
    const clicked = (event: MessageEvent) => {
      const worker = event.source as ServiceWorker | null;
      if (
        worker?.scriptURL === new URL('/notification-worker.js', window.location.origin).href &&
        event.origin === window.location.origin &&
        event.data?.type === 'covro-notification-click'
      )
        navigate(event.data.url);
    };
    navigator.serviceWorker?.addEventListener('message', clicked);
    window.addEventListener('hashchange', fromURL);
    fromURL();
    window.addEventListener('storage', sync);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mounted.current = false;
      navigator.serviceWorker?.removeEventListener('message', clicked);
      window.removeEventListener('hashchange', fromURL);
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    if (!destination || !options.navigationReady) return;
    // Keep only the identifiers until paging finishes, including across a login or reload.
    const { target } = destination;
    const agent = target?.kind === 'agent';
    if (agent) {
      const id = target.id;
      setAgentNotifications((current) => current.filter((notice) => notice.id !== id));
      history.replaceState(history.state, '', notificationURL(destination));
    }
    if (passwordMode || agent) opening.current = destination.threadId;
    setDestination(undefined);
    if (agent || latest.current.projectName(destination.projectId))
      latest.current.openThread(destination.threadId, destination.projectId, destination.target);
  }, [destination, options.navigationReady]);

  useEffect(() => {
    // A 401 can unmount the workspace between selecting the thread and reading its content.
    // Consume the fragment only after that read settles or the user navigates elsewhere.
    const id = opening.current;
    if (!id || destination || options.locatingAgent) return;
    const link = parseNotificationURL(window.location.href);
    if (
      link?.target?.kind !== 'agent' &&
      options.selectedThreadId === id &&
      options.settledThreadId !== id
    )
      return;
    opening.current = undefined;
    if (link?.threadId === id)
      history.replaceState(history.state, '', window.location.pathname + window.location.search);
  }, [destination, options.selectedThreadId, options.settledThreadId, options.locatingAgent]);

  useEffect(() => {
    let active = true;
    setReady(false);
    if (!enabled || access !== 'granted') {
      setInitializing(false);
      return;
    }
    setInitializing(true);
    void prepareNotificationDelivery()
      .then(() => {
        if (active) setReady(true);
      })
      .catch((problem: unknown) => {
        if (active) deliveryError(problem);
      })
      .finally(() => {
        if (active) setInitializing(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, access, deliveryError]);

  const toggle = async () => {
    if (requestInFlight.current) return;
    setError(undefined);
    setTestResult(undefined);
    const current = notificationAccess();
    setAccess(current);
    if (enabled) {
      try {
        localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, '0');
        setEnabled(false);
      } catch {
        setError(
          message('notifications:cannot_save_notification_settings_allow_browser_storage_for'),
        );
      }
      return;
    }
    if (!['default', 'granted'].includes(current)) return;
    requestInFlight.current = true;
    setRequesting(true);
    try {
      // Called directly from the user's click, before any asynchronous work.
      const permission = current === 'default' ? await Notification.requestPermission() : current;
      if (!mounted.current) return;
      setAccess(permission);
      if (permission === 'granted') {
        await prepareNotificationDelivery();
        if (!mounted.current) return;
        if (notificationAccess() !== 'granted') throw new NotificationDeliveryError('permission');
        localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, '1');
        setEnabled(true);
      }
    } catch (problem) {
      if (problem instanceof NotificationDeliveryError) deliveryError(problem);
      else if (mounted.current)
        setError(
          message(
            'notifications:cannot_enable_notifications_check_notification_permissions_and_site',
          ),
        );
    } finally {
      requestInFlight.current = false;
      if (mounted.current) setRequesting(false);
    }
  };

  // A mute during worker startup, cross-tab arbitration or attention revalidation
  // cancels this delivery even if notifications are turned back on before it finishes.
  const pending = useRef(new Set<AutomaticAlert>());
  const cancelAutomatic = useCallback((threadId: string) => {
    for (const alert of pending.current)
      if (alert.threadId === threadId) pending.current.delete(alert);
  }, []);

  const show = useCallback(
    (
      title: string,
      options: NotificationOptions,
      destination?: NotificationDestination,
      source?: AutomaticAlert | 'agent',
    ) =>
      showBrowserNotification(
        title,
        options,
        destination,
        () => {
          if (destination) setDestination(destination);
        },
        deliveryError,
        () =>
          mounted.current &&
          notificationsEnabled() &&
          notificationAccess() === 'granted' &&
          (!source || source === 'agent' || pending.current.has(source)) &&
          (!destination ||
            (source === 'agent' && !latest.current.navigationReady) ||
            Boolean(latest.current.projectName(destination.projectId))),
      ),
    [deliveryError],
  );

  const notifyAutomatic = useCallback(
    async (alert: AutomaticAlert) => {
      // The event carries the preference at publication, even for an unseen or very fast thread.
      if (alert.notificationsMuted || !notificationsEnabled() || notificationAccess() !== 'granted')
        return;
      const projectId = scopeKey(alert.projectId);
      if (!latest.current.projectName(projectId)) return;
      pending.current.add(alert);
      try {
        await prepareNotificationDelivery();
        if (!pending.current.has(alert)) return;
        if ('target' in alert) {
          const key = attentionKey(alert);
          if (!(await claimNotification(key))) return;
          const requests = await api.threadAttention(alert.threadId);
          if (!requests.some((entry) => attentionKey(entry) === key)) return;
        } else if (!(await claimCompletion(alert.threadId, alert.turnId))) return;
        const name = latest.current.projectName(projectId);
        if (!name || !mounted.current || !pending.current.has(alert)) return;
        const notification =
          'target' in alert
            ? attentionNotification(alert, name)
            : completionNotification(alert, name);
        await show(
          notification.title,
          notification.options,
          {
            threadId: alert.threadId,
            projectId,
            ...('target' in alert && { target: alert.target }),
          },
          alert,
        );
      } catch (problem) {
        if (!pending.current.has(alert)) return;
        if (problem instanceof NotificationDeliveryError) deliveryError(problem);
        else if (mounted.current)
          setError(
            message('notifications:cannot_show_notifications_or_save_deduplication_records_check'),
          );
      } finally {
        pending.current.delete(alert);
      }
    },
    [show, deliveryError],
  );

  const test = async () => {
    if (testing || !notificationsEnabled() || notificationAccess() !== 'granted') return;
    setError(undefined);
    setTestResult(undefined);
    setTesting(true);
    try {
      const sent = await show(t('notifications:test_notification'), {
        body: t('notifications:test_description'),
      });
      if (sent && mounted.current) setTestResult(message('notifications:test_submitted'));
    } catch (problem) {
      deliveryError(problem);
    } finally {
      if (mounted.current) setTesting(false);
    }
  };

  const notifyAgent = useCallback(
    async (notification: AgentNotification) => {
      try {
        // Give the visible page the first chance to display the notice.
        if (document.hidden) await new Promise((resolve) => setTimeout(resolve, 200));
        if (!mounted.current) return;
        const tag = JSON.stringify(['agent-notification', notification.id]);
        if (!(await claimNotification(tag)) || !mounted.current) return;
        setAgentNotifications((current) => [...current.slice(-4), notification]);
        if (!notificationsEnabled() || notificationAccess() !== 'granted') return;
        const project = notification.projectName ?? t('common:unassigned');
        const source = [project, notification.threadTitle].filter(Boolean).join(' · ');
        await show(
          notification.title,
          { body: `${source}\n${notification.message}`, tag },
          agentDestination(notification),
          'agent',
        );
      } catch (problem) {
        if (problem instanceof NotificationDeliveryError) deliveryError(problem);
        else if (mounted.current)
          setError(
            message('notifications:cannot_show_notifications_or_save_deduplication_records_check'),
          );
      }
    },
    [show, deliveryError],
  );

  const dismissAgentNotification = (id: string) =>
    setAgentNotifications((current) => current.filter((notification) => notification.id !== id));

  const openAgentNotification = (notification: AgentNotification) => {
    setDestination(agentDestination(notification));
  };

  return {
    pendingDestination: destination,
    navigate: setDestination,
    dismissThreadNotices: (id: string) =>
      setAgentNotifications((current) => current.filter((notice) => notice.threadId !== id)),
    enabled,
    access,
    requesting,
    error,
    ready,
    initializing,
    testing,
    testResult,
    toggle,
    test,
    notifyAutomatic,
    cancelAutomatic,
    notifyAgent,
    agentNotifications,
    dismissAgentNotification,
    openAgentNotification,
  };
}

export type BrowserNotifications = ReturnType<typeof useBrowserNotifications>;
