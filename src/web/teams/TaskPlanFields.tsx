import { Plus, Trash2 } from 'lucide-react';
import type { Team, TeamMilestone, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { label, type TaskDraft } from './board';
import { evidenceLink, taskCaption } from './task-plan';

interface Fields {
  draft: TaskDraft;
  edit: (patch: Partial<TaskDraft>) => void;
}

function TaskPicker({
  value,
  onChange,
  parent,
  tasks,
}: {
  value?: string;
  onChange: (id: string) => void;
  parent?: boolean;
  tasks: { id: string; caption: string }[];
}) {
  const name = label(parent ? 'parentTask' : 'prerequisite');
  return (
    <Select
      value={value ? 'task:' + value : parent ? 'none' : ''}
      onValueChange={(next) => onChange(next === 'none' ? '' : next.slice('task:'.length))}
    >
      <SelectTrigger aria-label={name}>
        <SelectValue placeholder={label('chooseTask')} />
      </SelectTrigger>
      <SelectContent align="start">
        {parent && <SelectItem value="none">{label('noParent')}</SelectItem>}
        {value && !tasks.some((task) => task.id === value) && (
          <SelectItem value={'task:' + value} disabled>
            {label('missingTask')}
          </SelectItem>
        )}
        {tasks.map(({ id, caption }) => (
          <SelectItem key={id} value={'task:' + id}>
            {caption}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Milestone({
  value,
  onChange,
}: {
  value: TeamMilestone;
  onChange: (next: TeamMilestone) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v === 'merged' ? 'merged' : 'published')}>
      <SelectTrigger aria-label={label('milestone')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(['merged', 'published'] as const).map((v) => (
          <SelectItem key={v} value={v}>
            {label(v)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Remove({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button size="icon" variant="ghost" aria-label={name} onClick={onClick}>
      <Trash2 size={16} />
    </Button>
  );
}

export function WaitingOptions({ draft: { options }, edit }: Fields) {
  return (
    <div className="tb-list">
      <div className="tb-bar">
        {label('options')}
        <Button
          variant="ghost"
          size="sm"
          disabled={options.length >= 10}
          onClick={() => edit({ options: [...options, ''] })}
        >
          <Plus size={14} />
          {label('addOption')}
        </Button>
      </div>
      {options.map((option, i) => (
        <div className="tb-option" key={i}>
          <textarea
            rows={1}
            aria-label={label('option', { n: i + 1 })}
            value={option}
            required
            maxLength={300}
            onChange={(e) => edit({ options: options.with(i, e.target.value) })}
          />
          <Remove
            name={label('removeOption')}
            onClick={() => edit({ options: options.toSpliced(i, 1) })}
          />
        </div>
      ))}
    </div>
  );
}

export function TaskPlanFields({
  team,
  task,
  draft,
  edit,
}: Fields & { team: Team; task?: TeamTask }) {
  const { dependencies, evidence } = draft;
  const tasks = team.tasks
    .filter((item) => item.id !== task?.id)
    .map((item) => ({ id: item.id, caption: taskCaption(team, item) }));
  return (
    <>
      {(tasks.length > 0 || draft.parentTaskId) && (
        <label>
          {label('parentTask')}
          <TaskPicker
            tasks={tasks}
            parent
            value={draft.parentTaskId}
            onChange={(id) => edit({ parentTaskId: id || undefined })}
          />
        </label>
      )}
      {(tasks.length > 0 || dependencies.length > 0) && (
        <div className="tb-list">
          <div className="tb-bar">
            {label('dependencies')}
            <Button
              variant="ghost"
              size="sm"
              disabled={dependencies.length >= 100}
              onClick={() =>
                edit({ dependencies: [...dependencies, { taskId: '', milestone: 'merged' }] })
              }
            >
              <Plus size={14} />
              {label('addDependency')}
            </Button>
          </div>
          {dependencies.map((edge, i) => (
            <div className="tb-edge" key={i}>
              <TaskPicker
                tasks={tasks}
                value={edge.taskId}
                onChange={(taskId) =>
                  edit({ dependencies: dependencies.with(i, { ...edge, taskId }) })
                }
              />
              <Milestone
                value={edge.milestone}
                onChange={(milestone) =>
                  edit({ dependencies: dependencies.with(i, { ...edge, milestone }) })
                }
              />
              <Remove
                name={label('removeDependency')}
                onClick={() => edit({ dependencies: dependencies.toSpliced(i, 1) })}
              />
            </div>
          ))}
        </div>
      )}
      <div className="tb-list">
        <div className="tb-bar">
          {label('evidence')}
          <Button
            variant="ghost"
            size="sm"
            disabled={evidence.length >= 100}
            onClick={() => edit({ evidence: [...evidence, { milestone: 'merged', url: '' }] })}
          >
            <Plus size={14} />
            {label('addEvidence')}
          </Button>
        </div>
        {evidence.map((item, i) => (
          <div className="tb-edge" key={i}>
            <input
              type="url"
              required
              aria-label={label('evidenceLink')}
              placeholder={label('evidenceLink')}
              value={item.url}
              maxLength={2048}
              aria-invalid={!!item.url && !evidenceLink(item.url)}
              onChange={(e) =>
                edit({ evidence: evidence.with(i, { ...item, url: e.target.value }) })
              }
            />
            <Milestone
              value={item.milestone}
              onChange={(milestone) => edit({ evidence: evidence.with(i, { ...item, milestone }) })}
            />
            <Remove
              name={label('removeEvidence')}
              onClick={() => edit({ evidence: evidence.toSpliced(i, 1) })}
            />
            <textarea
              aria-label={label('note')}
              placeholder={label('note')}
              rows={1}
              maxLength={2000}
              value={item.note ?? ''}
              onChange={(e) =>
                edit({ evidence: evidence.with(i, { ...item, note: e.target.value }) })
              }
            />
          </div>
        ))}
        {task?.evidence?.some(
          (old) =>
            !evidence.some((item) => item.milestone === old.milestone && item.url === old.url),
        ) &&
          team.tasks.some((other) =>
            other.dependencies?.some((edge) => edge.taskId === task.id),
          ) && <p className="tb-unmet">{label('reviewDownstream')}</p>}
      </div>
    </>
  );
}
