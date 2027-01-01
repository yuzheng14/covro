import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  FlaskConical,
  Folder,
  Network,
  Plug,
  RotateCw,
  ArrowUpCircle,
  Bot,
  ChevronRight,
  DatabaseBackup,
  Gauge,
  Languages,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  FileText,
  FolderLock,
} from 'lucide-react';
import { Experiments } from '../teams/Experiments';
import type { Teams } from '../teams/useTeams';
import { t } from '../i18n';
import { useTheme, setTheme, type Theme } from '../lib/theme';
import type { SystemInfo } from '../../shared/types';
import type { BrowserNotifications } from '../hooks/useBrowserNotifications';
import { Button } from './ui/button';
import { LanguageSelect } from './LanguageSelect';
import { passwordMode } from '../lib/login-session';
import { SignInSettings } from './PasswordMode';
import { GlobalDefaultsDialog } from './GlobalDefaultsDialog';
import { InstructionEditor } from '../instructions/InstructionEditor';
import { GlobalInstructionsEditor } from './GlobalInstructionsEditor';
import { AccountUsage } from './AccountUsage';
import { ShortcutSettings } from './ShortcutSettings';
import { NotificationSettings } from './NotificationSettings';
import { GatewaySettings } from './GatewaySettings';
import { McpReload } from './McpReload';
import { PreviewAccessEditor } from './PreviewAccessEditor';
import { BackupSettings } from './BackupSettings';
import { SettingsNavigationContext, SettingsSurface } from './SettingsSurface';
import { UpdateSettings } from './UpdateSettings';
import type { Updates } from '../hooks/useUpdates';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';

export type SettingsCategory =
  'general' | 'ai' | 'account' | 'security' | 'service' | 'updates' | 'experiments';
const detailTitles = {
  instructions: 'sidebar:instructions_edit',
  instanceInstructions: 'instructions:instance',
  network: 'common:service_settings',
  paths: 'common:service_settings',
  advanced: 'common:service_settings',
  restart: 'settings:restart_title',
  mcp: 'settings:mcp_title',
  backups: 'backups:title',
  previewAccess: 'settings:previewAccess',
};
type Detail = keyof typeof detailTitles;
export interface SettingsPage {
  category?: SettingsCategory;
  detail?: Detail;
  returnTo?: SettingsCategory;
}
const categories = [
  { id: 'general', icon: SlidersHorizontal },
  { id: 'ai', icon: Bot },
  { id: 'account', icon: Gauge },
  { id: 'security', icon: ShieldCheck },
  { id: 'service', icon: Server },
  { id: 'experiments', icon: FlaskConical },
  { id: 'updates', icon: ArrowUpCircle },
] as const;
function categoryTitle(category: SettingsCategory) {
  return category === 'experiments'
    ? t('teams:experiments')
    : t(`sidebar:settings_category_${category}`);
}
interface Props {
  teams: Teams;
  system?: SystemInfo;
  threadId?: string;
  offline?: boolean;
  notifications: BrowserNotifications;

  page?: SettingsPage;
  onPageChange: (page?: SettingsPage) => void;
  backupsAvailable?: boolean;
  updates: Updates;
}
export function SettingsTrigger({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <ControlHint asChild content={t('sidebar:settings')} side="right" suppressed={open}>
      <Button
        className="sidebar-settings-trigger navigation-action"
        variant="ghost"
        size="icon"
        aria-label={t('sidebar:settings')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onOpen}
      >
        <Settings size={18} aria-hidden="true" />
        <span className="navigation-label">{t('sidebar:settings')}</span>
      </Button>
    </ControlHint>
  );
}
export function SettingsDialog({ page, onPageChange, ...props }: Props) {
  const open = Boolean(page);
  const [lastCategory, setLastCategory] = useState<SettingsCategory>('general');
  const category = page?.category ?? lastCategory;
  const detail = page?.detail;
  const mobileIndex = !page?.category;
  const [updatesVisited, setUpdatesVisited] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const guard = useRef<(() => void) | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  const showIndex = compact && mobileIndex && !detail;
  const showUpdates = open && !showIndex && category === 'updates' && !detail;
  const showReload = open && detail === 'mcp';
  const content = useRef<HTMLDivElement>(null);
  const previousDetail = useRef<Detail>(undefined);
  const theme = useTheme();
  const title = detail ? t(detailTitles[detail]) : categoryTitle(category);
  const backLabel = detail
    ? categoryTitle(page?.returnTo ?? category)
    : t('sidebar:settings_categories');
  useEffect(() => {
    if (page?.category) setLastCategory(page.category);
    else if (open && !compact) onPageChange({ category });
  }, [page?.category, open, compact, category, onPageChange]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [open]);
  useEffect(() => {
    const previous = previousDetail.current;
    previousDetail.current = open ? detail : undefined;
    if (!open) return;
    if (category === 'ai' && previous && !detail && !showIndex) {
      const entry = content.current?.querySelector<HTMLButtonElement>(
        `[data-settings-detail="${previous}"]`,
      );
      if (entry) {
        entry.focus({ preventScroll: true });
        entry.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    content.current?.scrollTo(0, 0);
    if (!showIndex) content.current?.focus({ preventScroll: true });
    else dialog.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  }, [open, category, detail, showIndex]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = dialog.current;
    if (!open || !compact || !viewport || !element) return;
    const measure = () => {
      const scaled = viewport.scale !== 1;
      const height = scaled ? '100dvh' : viewport.height + 'px';
      const changed = height !== element.style.getPropertyValue('--settings-height');
      element.style.setProperty('--settings-height', height);
      element.style.setProperty('--settings-top', scaled ? '0px' : viewport.offsetTop + 'px');
      const editor = document.activeElement;
      if (
        changed &&
        editor instanceof HTMLElement &&
        editor.matches('input, textarea') &&
        element.contains(editor)
      )
        editor.scrollIntoView({ block: 'nearest' });
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      element.style.removeProperty('--settings-height');
      element.style.removeProperty('--settings-top');
    };
  }, [open, compact]);
  useEffect(() => {
    if (showUpdates) setUpdatesVisited(true);
  }, [showUpdates]);
  function navigate(next?: SettingsPage) {
    if (next?.category === category && !detail && !next.detail && !showIndex) return;
    pending.current = () => onPageChange(next);
    if (guard.current) guard.current();
    else finishNavigation();
  }
  function finishNavigation() {
    const action = pending.current;
    pending.current = null;
    if (action) action();
    else onPageChange();
  }
  function back() {
    navigate(detail ? { category: page?.returnTo ?? category } : {});
  }
  function entry(label: string, description: string, target: Detail, EntryIcon: typeof Bot) {
    return (
      <Button
        variant="ghost"
        className="settings-entry"
        data-settings-detail={target}
        aria-label={label}
        onClick={() => navigate({ category, detail: target })}
      >
        <EntryIcon size={19} aria-hidden="true" />
        <span>
          <strong>{target === 'instructions' ? label + ' · AGENTS.md' : label}</strong>
          <small>{description}</small>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </Button>
    );
  }
  return (
    <SettingsSurface
      ref={dialog}
      className="project-dialog sidebar-settings-dialog"
      aria-labelledby="sidebar-settings-title"
      data-mobile-index={mobileIndex && !detail}
      data-index={showIndex}
      onCancel={(event) => {
        event.preventDefault();
        navigate();
      }}
    >
      <header className="settings-heading">
        <h2 id="sidebar-settings-title">{t('sidebar:settings')}</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('common:close')}
          onClick={() => navigate()}
        >
          <Icon name="close" size={17} />
        </Button>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('sidebar:settings_categories')}>
          {categories
            .filter(
              ({ id }) => id !== 'security' || passwordMode || props.system?.authMode === 'local',
            )
            .map(({ id, icon: CategoryIcon }) => (
              <Button
                key={id}
                data-settings-category={id}
                variant="ghost"
                aria-current={category === id ? 'page' : undefined}
                onClick={() => navigate({ category: id })}
              >
                <CategoryIcon size={18} aria-hidden="true" />
                <span>{categoryTitle(id)}</span>
                <ChevronRight className="settings-mobile-chevron" size={16} aria-hidden="true" />
              </Button>
            ))}
        </nav>
        <div className="settings-content" ref={content} tabIndex={-1}>
          {!showIndex && (
            <div className="settings-page-heading">
              {(compact || detail) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="settings-back"
                  aria-label={backLabel}
                  onClick={back}
                >
                  <ArrowLeft size={17} aria-hidden="true" />
                  {!compact && backLabel}
                </Button>
              )}
              <h3>{title}</h3>
            </div>
          )}
          <SettingsNavigationContext.Provider value={guard}>
            {/* Keep requests, selections and receipts alive once the update page has been visited. */}
            {(updatesVisited || showUpdates) && (
              <UpdateSettings
                updates={props.updates}
                visible={showUpdates}
                onOpenPaths={() =>
                  navigate({ category: 'service', detail: 'paths', returnTo: 'updates' })
                }
              />
            )}
            <McpReload
              visible={showReload}
              threadId={props.threadId}
              system={props.system}
              offline={props.offline}
            />
            {!open || showIndex || showUpdates || showReload ? null : detail === 'instructions' ? (
              <GlobalInstructionsEditor
                disabled={props.offline ?? false}
                onClose={finishNavigation}
              />
            ) : detail === 'instanceInstructions' ? (
              <InstructionEditor
                scope="instance"
                offline={Boolean(props.offline)}
                onClose={finishNavigation}
              />
            ) : detail === 'network' ||
              detail === 'advanced' ||
              detail === 'restart' ||
              detail === 'paths' ? (
              <GatewaySettings
                onClose={finishNavigation}
                connected={!props.offline}
                initialSection={detail}
                focusBinary={page?.returnTo === 'updates'}
              />
            ) : detail === 'previewAccess' ? (
              <PreviewAccessEditor onClose={finishNavigation} />
            ) : detail === 'backups' ? (
              <BackupSettings onClose={finishNavigation} />
            ) : category === 'general' ? (
              <>
                <div className="settings-pane-heading">
                  <p>{t('sidebar:settings_browser_scope')}</p>
                </div>
                <section className="settings-section" aria-labelledby="settings-interface-title">
                  <h4 id="settings-interface-title">{t('common:appearance')}</h4>
                  <div
                    className="settings-themes"
                    role="radiogroup"
                    aria-labelledby="settings-interface-title"
                  >
                    {(['light', 'dark', 'system'] as const).map((value) => (
                      <label key={value} data-theme-choice={value}>
                        <input
                          type="radio"
                          name="appearance"
                          checked={theme === value}
                          onChange={() => setTheme(value as Theme)}
                        />
                        <span aria-hidden="true" />
                        {t(`common:theme_${value}`)}
                      </label>
                    ))}
                  </div>
                  <label className="language-selector">
                    <Languages size={18} aria-hidden="true" />
                    <span>{t('common:language')}</span>
                    <LanguageSelect />
                  </label>
                </section>
                <ShortcutSettings />
                <NotificationSettings notifications={props.notifications} />
              </>
            ) : category === 'ai' ? (
              <>
                <GlobalDefaultsDialog
                  disabled={Boolean(props.offline || !props.system?.ready)}
                  codexEpoch={props.system?.codexEpoch}
                  onClose={finishNavigation}
                />
                <section
                  className="settings-section ai-instructions"
                  aria-labelledby="settings-instructions-title"
                >
                  <h4 id="settings-instructions-title">{t('instructions:title')}</h4>
                  <div className="ui-card">
                    {entry(
                      t('instructions:instance'),
                      t('instructions:instanceHint'),
                      'instanceInstructions',
                      Server,
                    )}
                    {entry(
                      t('sidebar:instructions_edit'),
                      t('instructions:globalHint'),
                      'instructions',
                      FileText,
                    )}
                  </div>
                </section>
              </>
            ) : category === 'security' ? (
              <SignInSettings
                onClose={finishNavigation}
                network={() =>
                  navigate({ category: 'service', detail: 'network', returnTo: 'security' })
                }
              />
            ) : category === 'experiments' ? (
              <Experiments teams={props.teams} offline={Boolean(props.offline)} />
            ) : category === 'account' ? (
              <AccountUsage
                system={props.system}
                offline={props.offline ?? false}
                onClose={finishNavigation}
              />
            ) : (
              <>
                <section className="settings-section" aria-labelledby="settings-server-title">
                  <h4 id="settings-server-title">{t('common:service_settings')}</h4>
                  {entry(
                    t('settings:network_and_access'),
                    t('settings:networkHint'),
                    'network',
                    Network,
                  )}
                  {entry(t('settings:pathsTask'), t('settings:pathsHint'), 'paths', Folder)}
                  {entry(
                    t('settings:previewAccess'),
                    t('settings:previewAccessHint'),
                    'previewAccess',
                    FolderLock,
                  )}
                  {entry(
                    t('settings:advanced_settings'),
                    t('settings:limitsHint'),
                    'advanced',
                    SlidersHorizontal,
                  )}
                </section>
                <section className="settings-section" aria-labelledby="settings-data-title">
                  <h4 id="settings-data-title">{t('settings:maintenance')}</h4>
                  {entry(t('settings:mcp_title'), t('settings:mcp_hint'), 'mcp', Plug)}
                  {entry(
                    t('settings:restart_title'),
                    t('settings:restart_description'),
                    'restart',
                    RotateCw,
                  )}
                  {props.backupsAvailable &&
                    entry(
                      t('backups:title'),
                      t('sidebar:settings_backups_help'),
                      'backups',
                      DatabaseBackup,
                    )}
                </section>
                <div className="sidebar-settings-execution">
                  <Server size={17} aria-hidden="true" />
                  <div>
                    <strong>{t('sidebar:runs_on_server')}</strong>
                    <p>{t('sidebar:code_and_credentials_stay_on_the_computer_running')}</p>
                  </div>
                </div>
              </>
            )}
          </SettingsNavigationContext.Provider>
        </div>
      </div>
    </SettingsSurface>
  );
}
