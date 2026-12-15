import { GitBranch, GitCommitHorizontal, Files, TextCursorInput, Check } from 'lucide-react';
import './changes-review.css';
import { useState } from 'react';
import type { ReviewTarget } from '../../shared/types';
import { t } from '../i18n';
import { CommandDialog } from './CommandDialog';
import { Button } from './ui/button';

export function ReviewTargetDialog({
  open,
  onChoose,
  disabled,
}: {
  open: boolean;
  disabled: boolean;
  onChoose: (target?: ReviewTarget) => void;
}) {
  const [kind, setKind] = useState<ReviewTarget['type']>('uncommittedChanges');
  const [branch, setBranch] = useState('');
  const [sha, setSha] = useState('');
  const [instructions, setInstructions] = useState('');
  return (
    <CommandDialog
      className="review-targets"
      open={open}
      title={t('commands:reviewTarget')}
      onClose={() => onChoose()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          onChoose(
            kind === 'baseBranch'
              ? { type: kind, branch: branch.trim() }
              : kind === 'commit'
                ? { type: kind, sha: sha.trim() }
                : kind === 'custom'
                  ? { type: kind, instructions: instructions.trim() }
                  : { type: kind },
          );
        }}
      >
        <fieldset className="review-options">
          <legend className="sr-only">{t('commands:reviewTarget')}</legend>
          {(
            [
              ['uncommittedChanges', 'reviewUncommitted', Files],
              ['baseBranch', 'reviewBranch', GitBranch],
              ['commit', 'reviewCommit', GitCommitHorizontal],
              ['custom', 'reviewCustom', TextCursorInput],
            ] as const
          ).map(([value, label, Icon]) => (
            <label key={value} data-selected={kind === value}>
              <input
                className="sr-only"
                type="radio"
                name="scope"
                value={value}
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              <Icon size={18} aria-hidden="true" />
              <span>{t(`commands:${label}`)}</span>
              {kind === value && <Check size={16} aria-hidden="true" />}
            </label>
          ))}
        </fieldset>
        {kind === 'baseBranch' && (
          <label className="project-field">
            <span>{t('commands:branchName')}</span>
            <input
              required
              maxLength={256}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              autoComplete="off"
            />
          </label>
        )}
        {kind === 'commit' && (
          <label className="project-field">
            <span>Commit SHA</span>
            <input
              required
              pattern="[a-fA-F0-9]{7,64}"
              maxLength={64}
              value={sha}
              onChange={(e) => setSha(e.target.value)}
              autoComplete="off"
            />
          </label>
        )}
        {kind === 'custom' && (
          <label className="project-field">
            <span>{t('commands:reviewInstructions')}</span>
            <textarea
              required
              maxLength={100000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
        )}
        <div className="project-dialog-actions">
          <Button type="button" variant="ghost" onClick={() => onChoose()}>
            {t('commands:cancelDialog')}
          </Button>
          <Button
            type="submit"
            disabled={
              disabled ||
              (kind === 'custom' && !instructions.trim()) ||
              (kind === 'baseBranch' && !branch.trim()) ||
              (kind === 'commit' && !sha.trim())
            }
          >
            {t('commands:startReview')}
          </Button>
        </div>
      </form>
    </CommandDialog>
  );
}
