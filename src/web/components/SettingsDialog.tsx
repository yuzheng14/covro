import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Folder,
  Network,
  RotateCw,
  ArrowUpCircle,
  Bot,
  ChevronRight,
  DatabaseBackup,
  Gauge,
  Languages,
  Server,
  Settings,
  SlidersHorizontal,
  FileText,
  FolderLock,
} from 'lucide-react';
import { changeLocale, currentLocale, t } from '../i18n';
import { localeNames, supportedLocales, type Locale } from '../i18n/locales';
import { useTheme, setTheme, type Theme } from '../lib/theme';
import type { SystemInfo } from '../../shared/types';
import type { BrowserNotifications } from '../hooks/useBrowserNotifications';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { GlobalDefaultsDialog } from './GlobalDefaultsDialog';
import { GlobalInstructionsEditor } from './GlobalInstructionsEditor';
import { AccountUsage } from './AccountUsage';
import { ShortcutSettings } from './ShortcutSettings';
import { NotificationSettings } from './NotificationSettings';
import { GatewaySettings } from './GatewaySettings';
import { PreviewAccessEditor } from './PreviewAccessEditor';
import { BackupSettings } from './BackupSettings';
import { SettingsNavigationContext, SettingsSurface } from './SettingsSurface';
import { UpdateSettings } from './UpdateSettings';
import type { Updates } from '../hooks/useUpdates';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';

export type SettingsCategory = 'general' | 'ai' | 'account' | 'service' | 'updates';
type Detail =
  'instructions' | 'network' | 'paths' | 'advanced' | 'restart' | 'backups' | 'previewAccess';
export interface SettingsPage {
  category?: SettingsCategory;
  detail?: Detail;
  returnTo?: SettingsCategory;
}
const categories = [
  { id: 'general', icon: SlidersHorizontal },
  { id: 'ai', icon: Bot },
  { id: 'account', icon: Gauge },
  { id: 'service', icon: Server },
  { id: 'updates', icon: ArrowUpCircle },
] as const;
interface Props {
  system?: SystemInfo;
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
  const content = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const title =
    detail === 'previewAccess'
      ? t('settings:previewAccess')
      : detail === 'instructions'
        ? t('sidebar:instructions_edit')
        : detail === 'backups'
          ? t('backups:title')
          : detail === 'restart'
            ? t('settings:restart_title')
            : detail
              ? t('common:service_settings')
              : t(`sidebar:settings_category_${category}`);
  const backLabel = detail
    ? t(`sidebar:settings_category_${page?.returnTo ?? category}`)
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
    if (!open) return;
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
        aria-label={label}
        onClick={() => navigate({ category, detail: target })}
      >
        <EntryIcon size={19} aria-hidden="true" />
        <span>
          <strong>{target === 'instructions' ? 'AGENTS.md' : label}</strong>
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
          {categories.map(({ id, icon: CategoryIcon }) => (
            <Button
              key={id}
              data-settings-category={id}
              variant="ghost"
              aria-current={category === id ? 'page' : undefined}
              onClick={() => navigate({ category: id })}
            >
              <CategoryIcon size={18} aria-hidden="true" />
              <span>{t(`sidebar:settings_category_${id}`)}</span>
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
            {!open || showIndex || showUpdates ? null : detail === 'instructions' ? (
              <GlobalInstructionsEditor
                disabled={props.offline ?? false}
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
                    <Select
                      value={currentLocale()}
                      onValueChange={(value) => void changeLocale(value as Locale)}
                    >
                      <SelectTrigger aria-label={t('common:language')} data-value={currentLocale()}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {supportedLocales.map((locale) => (
                          <SelectItem key={locale} value={locale} lang={locale}>
                            {localeNames[locale]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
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
                >
                  <section
                    className="settings-section"
                    aria-labelledby="settings-instructions-title"
                  >
                    <h4 id="settings-instructions-title">{t('sidebar:instructions_edit')}</h4>
                    {entry(
                      t('sidebar:instructions_edit'),
                      t('sidebar:settings_instructions_help'),
                      'instructions',
                      FileText,
                    )}
                  </section>
                </GlobalDefaultsDialog>
              </>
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
