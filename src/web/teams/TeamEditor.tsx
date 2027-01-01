import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, Crown, ShieldCheck, X } from 'lucide-react';
import type { Team, TeamMember, TeamSource } from '../../shared/teams';
import type { Project } from '../../shared/types';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { HttpError } from '../lib/api';
import { defaultReviewPolicy } from '../../shared/team-reviews';
import { ReviewSettings } from './ReviewSettings';
import { InstructionEditor } from '../instructions/InstructionEditor';
import { MemberRole, missingRole } from './MemberRole';
import { SessionName, SessionPicker } from './SessionPicker';
import type { TeamsClient } from './client';

interface Props {
  assignees?: string[];
  initial?: Team;
  latest?: Team;
  projects: Project[];
  projectId: string;
  client: TeamsClient;
  onClose: (teamId?: string) => void;
  onSource: (source: TeamSource) => Promise<boolean>;
}

export function TeamEditor({
  initial,
  assignees,
  latest,
  projects,
  projectId,
  client,
  onClose,
  onSource,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initial?.name ?? '');
  const [leader, setLeader] = useState(initial?.leaderThreadId);
  const [selected, setSelected] = useState(initial?.members ?? []);
  const [residents, setResidents] = useState(
    () => new Set(initial?.members.filter((m) => m.resident).map((m) => m.threadId)),
  );
  function markResident(id: string, value: boolean) {
    setResidents((previous) => {
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
    setError(undefined);
  }
  const [autoReview, setAutoReview] = useState(initial?.autoReview ?? false);
  const initialPolicy = initial?.reviewPolicy ?? defaultReviewPolicy;
  const [policy, setPolicy] = useState(initialPolicy);
  const policyChanged =
    policy.ready !== initialPolicy.ready ||
    policy.paused !== initialPolicy.paused ||
    policy.limit !== initialPolicy.limit;
  const [rulesOpen, setRulesOpen] = useState(false);
  const [roles, setRoles] = useState(initial?.memberRoles ?? []);
  const incompleteRole = roles.some(missingRole);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const stale = initial && initial.version !== latest?.version;
  const roster = selected.map(
    (m) =>
      latest?.members.find(
        (entry) => entry.threadId === m.threadId && entry.projectId === m.projectId,
      ) ?? m,
  );
  const unavailable = roster.some((m) => !m.available);
  const assignedRemoved =
    assignees?.some((id) => !roster.some((m) => m.threadId === id)) ??
    latest?.tasks.some(
      (task) => task.assigneeThreadId && !roster.some((m) => m.threadId === task.assigneeThreadId),
    );
  const blocked = saving || !name.trim() || !leader || !!stale || unavailable || incompleteRole;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function add(member: TeamMember) {
    if (!leader) setLeader(member.threadId);
    setSelected([...roster, member]);
    setError(undefined);
  }
  function remove(id: string) {
    markResident(id, false);
    setSelected(roster.filter((m) => m.threadId !== id));
    setRoles(roles.filter((entry) => entry.threadId !== id));
    if (id === leader) setLeader(undefined);
    setError(undefined);
  }
  async function save() {
    if (blocked || !leader) return;
    const memberRoles = roles
      .filter((r) => r.role.trim())
      .map(({ threadId, role, responsibility }) => ({
        threadId,
        role: role.trim(),
        ...(responsibility?.trim() && { responsibility: responsibility.trim() }),
      }));
    const change = {
      ...((memberRoles.length || initial?.memberRoles?.length) && { memberRoles }),
      ...(initial
        ? { type: 'updateTeam' as const, teamId: initial.id, expectedVersion: initial.version }
        : { type: 'createTeam' as const }),
      ...(autoReview !== (initial?.autoReview ?? false) && { autoReview }),
      ...(policyChanged && autoReview && { reviewPolicy: policy }),
      residentThreadIds: roster.filter((m) => residents.has(m.threadId)).map((m) => m.threadId),
      name: name.trim(),
      leaderThreadId: leader,
      memberThreadIds: roster.filter((m) => m.threadId !== leader).map((m) => m.threadId),
    };
    // A missing response is not permission to create a second team.
    const body = JSON.stringify(change);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setSaving(true);
    setError(undefined);
    try {
      const receipt = await client.command({ ...change, requestKey: attempt.current.key });
      if (dialog.current?.open) onClose(receipt.teamId);
    } catch (problem) {
      setError(
        problem instanceof HttpError && problem.status === 403
          ? 'teams:checkMembers'
          : 'teams:saveFailed',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      className="teams-editor"
      ref={dialog}
      aria-labelledby="teams-edit-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <header>
          <h2 id="teams-edit-title">{t(initial ? 'teams:manage' : 'teams:create')}</h2>
          <Button
            size="icon"
            variant="ghost"
            disabled={saving}
            aria-label={t('common:close')}
            onClick={() => onClose()}
          >
            <X size={18} />
          </Button>
        </header>
        <fieldset disabled={saving} className="teams-fields">
          <label>
            {t('teams:name')}
            <input
              maxLength={100}
              required
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(undefined);
              }}
            />
          </label>
          {initial && !stale && (
            <Button
              className="ui-row teams-rules"
              aria-haspopup="dialog"
              variant="ghost"
              onClick={() => setRulesOpen(true)}
            >
              <strong>{t('instructions:rules')}</strong>
              <ChevronRight size={16} aria-hidden />
            </Button>
          )}
          {!stale && (
            <ReviewSettings
              teamId={initial?.id}
              enabled={autoReview}
              value={policy}
              onChange={(next, enabled) => {
                setAutoReview(enabled);
                setPolicy(next);
                setError(undefined);
              }}
            />
          )}
          <div className="teams-columns">
            <div className="teams-roster">
              <h3>{t('teams:roster')}</h3>
              <p>{t('instructions:roleHint')}</p>
              {!leader && <p>{t(roster.length ? 'teams:pickLeader' : 'teams:firstLeader')}</p>}
              {roster.map((member) => {
                const { threadId, projectId } = member;
                const project =
                  projectId === null
                    ? t('common:unassigned')
                    : (projects.find((p) => p.id === projectId)?.name ?? projectId);
                const label = member.available
                  ? member.title || t('sidebar:untitled_session')
                  : t('teams:unavailable');
                return (
                  <Fragment key={threadId}>
                    <div className="teams-member" data-available={member.available}>
                      <label className="teams-role" title={t('teams:leader')}>
                        <input
                          type="radio"
                          name="leader"
                          checked={leader === threadId}
                          disabled={!member.available}
                          aria-label={t('teams:makeLeader', { name: label })}
                          onChange={() => {
                            setLeader(threadId);
                            setError(undefined);
                          }}
                        />
                        <Crown size={16} aria-hidden />
                      </label>
                      <SessionName
                        member={member}
                        peers={roster}
                        project={project}
                        leader={leader === threadId}
                      />
                      {member.available &&
                        initial?.members.some((m) => m.threadId === threadId) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('teams:open', { name: label })}
                            onClick={async () => {
                              if (!(await onSource({ threadId, projectId })))
                                setError('teams:unavailable');
                            }}
                          >
                            <ArrowUpRight size={16} />
                          </Button>
                        )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('teams:remove', { name: label })}
                        onClick={() => remove(threadId)}
                      >
                        <X size={16} />
                      </Button>
                    </div>
                    <div className="teams-duty-row">
                      {member.available && (
                        <MemberRole
                          previous={initial?.memberRoles?.find((r) => r.threadId === threadId)}
                          value={
                            roles.find((r) => r.threadId === threadId) ?? { threadId, role: '' }
                          }
                          onChange={(next) => {
                            setRoles([...roles.filter((r) => r.threadId !== threadId), next]);
                            setError(undefined);
                          }}
                        />
                      )}
                      <Button
                        className="teams-resident"
                        size="sm"
                        variant="ghost"
                        aria-pressed={residents.has(threadId)}
                        aria-label={t('teamRoles:residentMember', { name: label })}
                        title={t('teamRoles:residentHint')}
                        disabled={!member.available}
                        onClick={() => markResident(threadId, !residents.has(threadId))}
                      >
                        <ShieldCheck size={15} aria-hidden />
                        {t('teamRoles:resident')}
                      </Button>
                    </div>
                  </Fragment>
                );
              })}
            </div>
            <SessionPicker
              disabled={saving}
              projects={projects}
              projectId={projectId}
              roster={roster}
              onAdd={add}
            />
          </div>
        </fieldset>
        <footer>
          {stale ? (
            <div role="alert">{t('teams:stale')}</div>
          ) : unavailable ? (
            <div role="alert">{t('teams:checkMembers')}</div>
          ) : incompleteRole ? (
            <div role="alert">{t('teamRoles:missing')}</div>
          ) : error ? (
            <div role="alert">{t(error)}</div>
          ) : (
            assignedRemoved && <div role="status">{t('teams:removed')}</div>
          )}
          <Button variant="secondary" disabled={saving} onClick={() => onClose()}>
            {t('common:cancel')}
          </Button>
          <Button type="submit" disabled={blocked}>
            {t(initial ? 'teams:save' : 'teams:create')}
          </Button>
        </footer>
      </form>
      {rulesOpen && initial && (
        <InstructionEditor
          scope="team"
          name={initial.name}
          teamId={initial.id}
          offline={false}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </dialog>
  );
}
