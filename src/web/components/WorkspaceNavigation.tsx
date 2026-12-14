import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Moon, PanelLeftClose, PanelLeftOpen, Sun } from 'lucide-react';
import { setTheme, useDarkTheme } from '../lib/theme';
import { t } from '../i18n';
import { overlaySidebarQuery } from '../hooks/useCompactHeader';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import './workspace-navigation.css';

const overlayMatches = () => matchMedia(overlaySidebarQuery).matches;
function subscribeToOverlay(onChange: () => void) {
  const query = matchMedia(overlaySidebarQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useNavigationDrawer() {
  const overlay = useSyncExternalStore(subscribeToOverlay, overlayMatches);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!overlay) setOpen(false);
  }, [overlay]);
  return { overlay, open: overlay && open, setOpen };
}

export function WorkspaceNavigation({
  overlay,
  open,
  onClose,
  drawerTrigger,
  children,
  projectActions,
  appActions,
  settingsAction,
  accountUsage,
  collapsedActions,
}: {
  overlay: boolean;
  open: boolean;
  onClose: () => void;
  drawerTrigger: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  projectActions: ReactNode;
  appActions: ReactNode;
  settingsAction: ReactNode;
  accountUsage: ReactNode;
  collapsedActions: ReactNode;
}) {
  const dark = useDarkTheme();
  const appearance = dark ? t('common:theme_light') : t('common:theme_dark');
  const [expanded, setExpanded] = useState(true);
  const navigation = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      navigation.current
        ?.querySelector<HTMLElement>('.sidebar-close')
        ?.focus({ preventScroll: true });
    } else if (wasOpen.current) {
      const focused = document.activeElement;
      if (
        focused === document.body ||
        !focused?.getClientRects().length ||
        (overlay && navigation.current?.contains(focused))
      ) {
        (overlay ? drawerTrigger.current : toggle.current)?.focus({ preventScroll: true });
      }
    }
    wasOpen.current = open;
  }, [open, overlay, drawerTrigger]);

  function onDrawerKey(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !open ||
      event.nativeEvent.isComposing ||
      event.defaultPrevented ||
      (event.target as HTMLElement).closest('dialog[open]')
    )
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Tab') {
      const controls = [
        ...event.currentTarget.querySelectorAll<HTMLElement>(
          ':is(button, input, select, summary, a[href], [tabindex]):not(:disabled):not([tabindex="-1"])',
        ),
      ].filter((control) => control.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus({ preventScroll: true });
      }
    }
  }

  const toggleLabel = expanded
    ? t('sidebar:close_session_navigation')
    : t('workspace:open_projects_and_sessions');
  return (
    <>
      {open && <div className="sidebar-backdrop" aria-hidden="true" onClick={onClose} />}
      <div
        id="workspace-navigation"
        ref={navigation}
        className="workspace-navigation"
        data-overlay={overlay}
        data-open={open}
        data-expanded={expanded}
        data-rail={(!overlay && !expanded) || undefined}
        inert={overlay && !open}
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
        aria-label={open ? t('sidebar:projects_and_sessions') : undefined}
        onKeyDown={onDrawerKey}
      >
        <ControlHint asChild className="navigation-toggle" side="right" content={toggleLabel}>
          <Button
            ref={toggle}
            size="icon"
            variant="ghost"
            aria-label={toggleLabel}
            aria-expanded={expanded}
            aria-controls="project-navigation"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}
          </Button>
        </ControlHint>
        {children}
        <nav className="navigation-actions sidebar-footer" aria-label={t('sidebar:app_navigation')}>
          <div className="navigation-tools">
            {appActions}
            {projectActions}
          </div>
          <div className="navigation-preferences">
            {settingsAction}
            <ControlHint asChild content={appearance}>
              <Button
                className="navigation-theme"
                variant="ghost"
                size="icon"
                aria-label={`${t('common:appearance')} · ${appearance}`}
                onClick={() => setTheme(dark ? 'light' : 'dark')}
              >
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </Button>
            </ControlHint>
            {accountUsage}
          </div>
          {!overlay && !expanded && collapsedActions}
        </nav>
      </div>
    </>
  );
}
