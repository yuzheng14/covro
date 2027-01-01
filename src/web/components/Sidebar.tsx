import type { TeamsStatus } from '../../shared/teams';
import { StandbyMembers, useStandby } from '../teams/StandbyMembers';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { displayMessage } from '../i18n/messages';
import { t, currentLocale } from '../i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { ProjectFolder } from './ProjectFolder';
import { ArrowDownUp, FolderPlus, Search, ArrowLeft, SquarePen, ShieldAlert } from 'lucide-react';
import type { Project, ReorderProjectsInput, ThreadSummary } from '../../shared/types';
import type { ProjectThreads } from '../lib/project-threads';
import { cn } from '../lib/utils';
import { ControlHint } from './ControlHint';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { isActive } from './Status';
import { ThreadLink } from './ThreadLink';
import { ThreadListNavigation } from './ThreadListNavigation';
import { ProjectOrderList } from './ProjectOrderList';
import { GithubRepositoryLink } from './GithubRepositoryLink';
import { UpdateShortcut } from './UpdateShortcut';
import { mac, useShortcuts } from '../hooks/useShortcuts';
import { shortcutLabel } from '../lib/shortcuts';
import { useProjectDisclosure } from '../hooks/useProjectDisclosure';

interface Props {
  teamsStatus?: TeamsStatus;
  archiveView: boolean;
  onArchiveView: (archived: boolean) => void;
  onArchive: (id: string, archived: boolean) => void;
  archiveDisabledReason: (thread: ThreadSummary) => string | undefined;
  onContinue: (thread: ThreadSummary) => void;
  onFork: (thread: ThreadSummary) => void;
  forkDisabledReason: (thread: ThreadSummary) => string | undefined;
  forkActivity: (id: string) => 'fork' | 'continue' | undefined;
  projects: Project[];
  unassignedIndex?: number;
  projectsLoaded: boolean;
  preferenceScope?: string;
  projectId: string;
  onProject: (id: string) => void;
  projectThreads: Record<string, ProjectThreads>;
  selectedId?: string;
  selectedQuestionCount?: number;
  isUnread: (thread: ThreadSummary) => boolean;
  onSetPinned: (threadId: string, pinned: boolean) => Promise<void>;
  onSetUnread: (thread: ThreadSummary, unread: boolean) => Promise<void>;
  onThread: (id: string, projectId: string) => void;
  onMore: (projectId: string, cursor: string) => void;
  onRetry: (projectId: string) => void;
  onRefresh: () => void;
  onCreate: (projectId: string) => void;
  onAddProject: () => void;
  onManageProject: (project: Project) => void;
  canManageProjects: boolean;
  onReorderProjects: (input: ReorderProjectsInput) => Promise<void>;
  creating: (projectId: string) => boolean;
  canCreate: (projectId: string) => boolean;
  offline: boolean;
  open: boolean;
  onClose: () => void;
  onUpdates: () => void;
  appVersion?: string;
  updateAvailable: boolean;
  updating: boolean;
}

export function Sidebar(props: Props) {
  const { bindings } = useShortcuts();
  const standby = useStandby(props.offline || props.archiveView ? undefined : props.teamsStatus);
  const [search, setSearch] = useState('');
  const [collapsedSearchGroups, setCollapsedSearchGroups] = useState(new Set<string>());
  const { collapsedProjects, setCollapsed } = useProjectDisclosure(props.preferenceScope);
  const toggledControl = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // A sticky heading can leave the viewport when a long list above the scroll position shrinks.
    toggledControl.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    toggledControl.current = null;
  }, [collapsedProjects, collapsedSearchGroups]);
  const updateSearch = (value: string) => {
    setSearch(value);
    setCollapsedSearchGroups(new Set());
  };
  const [ordering, setOrdering] = useState(false);
  const orderButton = useRef<HTMLButtonElement>(null);
  const current = props.projects.find((project) => project.id === props.projectId);
  const creating = props.creating(props.projectId);
  const shortcut = bindings.newSession;
  const query = search.trim().toLocaleLowerCase();
  const scopes: (Pick<Project, 'id' | 'name' | 'rootPath' | 'available'> & {
    project?: Project;
  })[] = props.projects.map((project) => ({ ...project, project }));
  scopes.splice(props.unassignedIndex ?? scopes.length, 0, {
    id: UNASSIGNED_SCOPE,
    name: t('common:unassigned'),
    rootPath: '',
    available: true,
  });
  const groups = scopes.flatMap((project) => {
    const state = props.projectThreads[project.id];
    const matchesProject = `${project.name} ${project.rootPath}`
      .toLocaleLowerCase()
      .includes(query);
    const rows = state?.data ?? [];
    const threads = matchesProject
      ? rows
      : rows.filter((thread) => thread.title.toLocaleLowerCase().includes(query));
    return matchesProject || threads.length > 0 ? [{ project, state, threads }] : [];
  });
  return (
    <div className="project-navigation" id="project-navigation">
      <aside
        className={cn('sidebar', props.open && 'sidebar-open')}
        aria-label={t('sidebar:projects_and_sessions')}
      >
        <div className="sidebar-header">
          <div className="brand">
            <div className="brand-mark">
              <img src="/covro.svg" alt="" width="28" height="28" />
            </div>
            <UpdateShortcut
              onUpdates={props.onUpdates}
              appVersion={props.appVersion}
              updateAvailable={props.updateAvailable}
              updating={props.updating}
            />
            <Button
              className="mobile-only sidebar-close"
              variant="ghost"
              size="icon"
              aria-label={t('sidebar:close_navigation')}
              onClick={props.onClose}
            >
              <Icon name="close" />
            </Button>
          </div>
          <ControlHint asChild content={current?.name ?? t('common:unassigned')}>
            <Button
              className="sidebar-new-session"
              disabled={creating || !props.canCreate(props.projectId)}
              aria-keyshortcuts={shortcut ?? undefined}
              onClick={() => props.onCreate(props.projectId)}
            >
              <SquarePen size={17} aria-hidden="true" />
              <span>{creating ? t('sidebar:creating') : t('sidebar:new_session')}</span>
              {shortcut && (
                <kbd aria-hidden="true">
                  {shortcutLabel(shortcut, mac).replaceAll(' + ', mac ? ' ' : '+')}
                </kbd>
              )}
            </Button>
          </ControlHint>
          <div className="project-search">
            <Search size={17} aria-hidden="true" />
            <label className="sr-only" htmlFor="project-search">
              {t('sidebar:projects_and_sessions')}
            </label>
            <input
              id="project-search"
              type="search"
              aria-label={t('sidebar:search_projects_and_loaded_sessions')}
              aria-describedby="sidebar-search-summary"
              placeholder={t('sidebar:search_placeholder')}
              value={search}
              disabled={ordering}
              onChange={(event) => updateSearch(event.target.value)}
            />
            <span id="sidebar-search-summary" className="sr-only" role="status">
              {query
                ? t('sidebar:search_results_groups', { v0: groups.length, count: groups.length })
                : t('sidebar:all_sessions_projects', {
                    v0: props.projects.length,
                    count: props.projects.length,
                  })}
            </span>
          </div>
        </div>
        <ThreadListNavigation
          locale={currentLocale()}
          context={`${props.archiveView}:${query}:${ordering}`}
          rows={props.projectThreads}
        >
          {!ordering && (
            <div className="sidebar-toolbar">
              <div
                className="archive-switch"
                role="group"
                aria-label={t('sidebar:session_list_scope')}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('common:sessions')}
                  aria-pressed={!props.archiveView}
                  onClick={() => props.onArchiveView(false)}
                >
                  {props.archiveView && <ArrowLeft size={15} aria-hidden="true" />}
                  {t('common:sessions')}
                </Button>
                <ControlHint asChild content={t('sidebar:archived_sessions')}>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('sidebar:archived_sessions')}
                    aria-pressed={props.archiveView}
                    onClick={() => props.onArchiveView(true)}
                  >
                    <Icon name="archive" size={16} />
                  </Button>
                </ControlHint>
              </div>
              <ControlHint content={t('sidebar:reorder_projects')}>
                <Button
                  ref={orderButton}
                  variant="ghost"
                  size="icon"
                  aria-label={t('sidebar:reorder_projects')}
                  disabled={!props.canManageProjects || scopes.length < 2}
                  onClick={() => {
                    updateSearch('');
                    setOrdering(true);
                  }}
                >
                  <ArrowDownUp size={14} aria-hidden="true" />
                </Button>
              </ControlHint>
              <ControlHint asChild content={t('sidebar:refresh_session_list')}>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('sidebar:refresh_session_list')}
                  onClick={props.onRefresh}
                  disabled={!props.projectsLoaded}
                >
                  <Icon name="refresh" size={15} />
                </Button>
              </ControlHint>

              <ControlHint content={t('common:add_project')}>
                <Button
                  className="add-project"
                  aria-label={t('common:add_project')}
                  variant="ghost"
                  size="icon"
                  onClick={props.onAddProject}
                  disabled={!props.canManageProjects}
                >
                  <FolderPlus size={17} aria-hidden="true" />
                </Button>
              </ControlHint>
            </div>
          )}
          {props.archiveView && !ordering && (
            <h2 className="sidebar-archive-heading">{t('sidebar:archived_sessions')}</h2>
          )}
          {ordering && (
            <ProjectOrderList
              projects={scopes}
              disabled={!props.canManageProjects}
              onReorder={(ids) =>
                props.onReorderProjects({
                  projectIds: ids.filter((id) => id !== UNASSIGNED_SCOPE),
                  unassignedIndex: ids.indexOf(UNASSIGNED_SCOPE),
                })
              }
              onClose={() => {
                setOrdering(false);
                requestAnimationFrame(() => orderButton.current?.focus());
              }}
            />
          )}
          {(ordering ? [] : groups).map(({ project, state, threads }) => {
            const collapsed = (query ? collapsedSearchGroups : collapsedProjects).has(project.id);
            const pendingMembers =
              !collapsed && !query && project.project?.available
                ? standby.filter(
                    (m) =>
                      m.projectId === project.id &&
                      !threads.some((thread) => thread.id === m.threadId),
                  )
                : [];
            const listId = `project-thread-list-${project.id}`;
            const disclosureLabel = t(
              collapsed ? 'sidebar:expand_project_sessions' : 'sidebar:collapse_project_sessions',
              { v0: project.name },
            );
            let activeCount = 0;
            let pending = 0;
            if (collapsed) {
              for (const entry of state?.data ?? []) {
                if (isActive(entry.status)) activeCount++;
                const questions =
                  entry.id === props.selectedId ? props.selectedQuestionCount : undefined;
                pending +=
                  entry.pendingActionCount + (questions ?? entry.pendingQuestionCount ?? 0);
              }
            }
            const createLabel = props.creating(project.id)
              ? t('sidebar:creating')
              : project.project
                ? t('sidebar:new_session')
                : t('sidebar:new_unassigned_session');
            const shortcut =
              props.projectId === project.id && !props.creating(project.id)
                ? bindings.newSession
                : null;
            return (
              <section
                key={project.id}
                className="project-group"
                aria-label={project.name}
                data-project-id={project.project?.id}
                data-scope-id={project.id}
                data-collapsed={collapsed || undefined}
              >
                <h2 className="project-heading">
                  <ControlHint asChild content={project.name}>
                    <button
                      className="project-link"
                      onClick={() => props.onProject(project.id)}
                      aria-current={props.projectId === project.id ? 'true' : undefined}
                    >
                      <ProjectFolder projectId={project.project?.id} />
                      <span>{project.name}</span>
                      {pending > 0 ? (
                        <span
                          className="project-activity project-pending"
                          role="img"
                          aria-label={t('sidebar:pending_requests', {
                            count: pending,
                            v0: pending,
                          })}
                        >
                          <ShieldAlert size={14} aria-hidden="true" />
                          {pending}
                        </span>
                      ) : (
                        activeCount > 0 && (
                          <span
                            className="project-activity"
                            aria-label={t('sidebar:active_sessions', {
                              count: activeCount,
                              v0: activeCount,
                            })}
                          >
                            {activeCount}
                          </span>
                        )
                      )}
                    </button>
                  </ControlHint>
                  <ControlHint asChild content={disclosureLabel} align="start">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="project-disclosure"
                      aria-label={disclosureLabel}
                      aria-expanded={!collapsed}
                      aria-controls={listId}
                      onClick={(event) => {
                        toggledControl.current = event.currentTarget;
                        if (query) {
                          const next = new Set(collapsedSearchGroups);
                          if (collapsed) next.delete(project.id);
                          else next.add(project.id);
                          setCollapsedSearchGroups(next);
                        } else {
                          setCollapsed(project.id, !collapsed);
                        }
                      }}
                    >
                      <Icon name="down" size={13} />
                    </Button>
                  </ControlHint>
                  {project.project?.available && props.canManageProjects && (
                    <GithubRepositoryLink
                      key={project.project.canonicalRoot}
                      project={project.project}
                    />
                  )}
                  <ControlHint
                    content={
                      shortcut ? `${createLabel} · ${shortcutLabel(shortcut, mac)}` : createLabel
                    }
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={createLabel}
                      aria-keyshortcuts={shortcut ?? undefined}
                      onClick={() => props.onCreate(project.id)}
                      disabled={!props.canCreate(project.id) || props.creating(project.id)}
                    >
                      <Icon name={props.creating(project.id) ? 'loader' : 'plus'} size={15} />
                    </Button>
                  </ControlHint>
                  {project.project && (
                    <ControlHint content={t('common:manage_project')}>
                      <Button
                        className="project-manage"
                        variant="ghost"
                        size="icon"
                        aria-label={t('sidebar:manage_project', { v0: project.name })}
                        onClick={() => props.onManageProject(project.project!)}
                        disabled={!props.canManageProjects}
                      >
                        <Icon name="settings" size={15} />
                      </Button>
                    </ControlHint>
                  )}
                </h2>
                {!project.available && (
                  <p className="inline-error project-error" role="status">
                    {t('common:project_directory_unavailable')}
                  </p>
                )}
                <div className="thread-list" id={listId} hidden={collapsed}>
                  {pendingMembers.length > 0 && <StandbyMembers members={pendingMembers} />}
                  {!collapsed &&
                    threads.map((entry) => (
                      <ThreadLink
                        key={entry.id}
                        query={query}
                        thread={
                          entry.id === props.selectedId && props.selectedQuestionCount !== undefined
                            ? { ...entry, pendingQuestionCount: props.selectedQuestionCount }
                            : entry
                        }
                        selected={entry.id === props.selectedId}
                        unread={props.isUnread(entry)}
                        onSetPinned={(pinned) => props.onSetPinned(entry.id, pinned)}
                        onSetUnread={(unread) => props.onSetUnread(entry, unread)}
                        offline={props.offline}
                        onArchive={() => props.onArchive(entry.id, !entry.archived)}
                        archiveDisabledReason={props.archiveDisabledReason(entry)}
                        onContinue={() => props.onContinue(entry)}
                        onFork={() => props.onFork(entry)}
                        forkDisabledReason={props.forkDisabledReason(entry)}
                        forkActivity={props.forkActivity(entry.id)}
                        onSelect={() => {
                          props.onThread(entry.id, project.id);
                          props.onClose();
                        }}
                      />
                    ))}
                  {!collapsed &&
                    project.available &&
                    !state?.loading &&
                    !state?.error &&
                    threads.length === 0 && (
                      <p className="sidebar-empty">
                        {query
                          ? t('sidebar:no_matches_among_loaded_sessions')
                          : props.archiveView
                            ? t('sidebar:no_archived_sessions_yet')
                            : t('sidebar:no_sessions_yet_create_one_to_get_started')}
                      </p>
                    )}
                  {!collapsed && state && (
                    <div className="thread-pagination" aria-live="polite" aria-busy={state.loading}>
                      {Boolean(state.unverified?.length) && (
                        <p className="sidebar-pagination-status" role="status">
                          {state.error
                            ? t('sidebar:local_list_sync_failed_browsing_is_still_available')
                            : state.loading
                              ? t('sidebar:showing_local_list_syncing_in_background')
                              : t('sidebar:some_local_entries_are_not_synced_load_more')}
                        </p>
                      )}
                      {state.loading || state.error || state.nextCursor ? (
                        <ControlHint content={displayMessage(state.error)}>
                          <Button
                            variant="ghost"
                            className={cn('load-more', state.error && 'load-more-error')}
                            size="sm"
                            disabled={state.loading}
                            aria-describedby={
                              state.error ? `thread-pagination-error-${project.id}` : undefined
                            }
                            onClick={() => {
                              if (state.error) props.onRetry(project.id);
                              else if (state.nextCursor) props.onMore(project.id, state.nextCursor);
                            }}
                          >
                            {state.loading
                              ? state.appending
                                ? t('sidebar:loading_more_sessions')
                                : t('sidebar:syncing_sessions')
                              : state.error
                                ? t('sidebar:load_failed_retry')
                                : t('sidebar:load_more_sessions')}
                          </Button>
                        </ControlHint>
                      ) : state.loaded && state.data.length > 0 && !query ? (
                        <p className="sr-only">{t('sidebar:all_sessions_loaded')}</p>
                      ) : null}
                      {state.error && (
                        <span className="sr-only" id={`thread-pagination-error-${project.id}`}>
                          {displayMessage(state.error)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
          {!ordering && groups.length === 0 && (
            <p className="sidebar-empty">
              {query
                ? t('sidebar:no_matching_projects_or_loaded_sessions')
                : props.projectsLoaded
                  ? t('sidebar:no_sessions_yet')
                  : t('sidebar:loading_projects')}
            </p>
          )}
        </ThreadListNavigation>
      </aside>
    </div>
  );
}
