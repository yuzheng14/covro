import { useId, useRef } from 'react';
import { FolderInput, LoaderCircle, Mail, MailOpen, Pin, PinOff } from 'lucide-react';
import type { ThreadSummary } from '../../shared/types';
import { t } from '../i18n';
import { Icon } from './Icon';
import { useCopyThreadId } from './ThreadId';
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from './ui/context-menu';
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from './ui/dropdown-menu';

const menus = {
  context: { Content: ContextMenuContent, Item: ContextMenuItem, Separator: ContextMenuSeparator },
  dropdown: {
    Content: DropdownMenuContent,
    Item: DropdownMenuItem,
    Separator: DropdownMenuSeparator,
  },
};

interface Props {
  kind: keyof typeof menus;
  label: string;
  thread: ThreadSummary;
  unread: boolean;
  saving: boolean;
  offline: boolean;
  forkActivity?: 'fork' | 'continue';
  forkDisabledReason?: string;
  archiveDisabledReason?: string;
  pinning: boolean;
  onTogglePin: () => void;
  onToggleRead: () => void;
  onFork: () => void;
  onContinue: () => void;
  onArchive: () => void;
  onDetails: () => void;
  restoreTrigger: () => void;
}

// Both portals use this row's live summary and callbacks, including after an overview reorders it.
export function ThreadMenu(props: Props) {
  const { Content, Item, Separator } = menus[props.kind];
  const { unread, saving, offline, thread, forkDisabledReason, archiveDisabledReason } = props;
  const { feedback, copy } = useCopyThreadId(thread.id);
  const interactedOutside = useRef(false);
  const forkHint = useId();
  const archiveHint = useId();
  const forking = props.forkActivity === 'fork';
  const continuing = props.forkActivity === 'continue';
  const spinner = <LoaderCircle size={16} className="thread-status-spinning" aria-hidden />;

  // Native dialogs remember the previously focused element. Give them the durable trigger
  // instead of a menu item that disappears in the same render.
  function openDialog(open: () => void) {
    props.restoreTrigger();
    open();
  }

  return (
    <Content
      aria-label={props.label}
      data-thread-menu={thread.id}
      onInteractOutside={() => {
        interactedOutside.current = true;
      }}
      onCloseAutoFocus={(event) => {
        // Radix closes asynchronously. Leave a new focus owner alone and never scroll a
        // moved trigger back into view after a reorder or a deliberate list scroll.
        event.preventDefault();
        if (!interactedOutside.current && document.activeElement === document.body)
          props.restoreTrigger();
      }}
    >
      <Item
        disabled={offline || saving}
        aria-busy={saving}
        aria-description={
          offline ? t('workspace:available_when_the_connection_recovers') : undefined
        }
        onSelect={props.onToggleRead}
      >
        {saving ? (
          spinner
        ) : unread ? (
          <MailOpen size={16} aria-hidden />
        ) : (
          <Mail size={16} aria-hidden />
        )}
        {unread ? t('sidebar:mark_read') : t('sidebar:mark_unread')}
      </Item>
      {!thread.archived && thread.projectId !== null && (
        <Item
          disabled={offline || props.pinning}
          aria-busy={props.pinning}
          onSelect={props.onTogglePin}
        >
          {props.pinning ? (
            spinner
          ) : thread.pinnedAt === undefined ? (
            <Pin size={16} aria-hidden />
          ) : (
            <PinOff size={16} aria-hidden />
          )}
          {thread.pinnedAt === undefined ? t('sidebar:pin') : t('sidebar:unpin')}
        </Item>
      )}
      <Separator />
      <Item
        aria-describedby={forkHint}
        aria-busy={forking}
        disabled={Boolean(forkDisabledReason)}
        onSelect={props.onFork}
      >
        {forking ? spinner : <Icon name="fork" size={16} />}
        {forking ? t('common:confirming_fork') : t('sidebar:fork_session')}
      </Item>
      <Item
        className="thread-continue"
        aria-describedby={forkDisabledReason ? forkHint : undefined}
        aria-busy={continuing}
        disabled={Boolean(forkDisabledReason)}
        onSelect={() => openDialog(props.onContinue)}
      >
        {continuing ? spinner : <FolderInput size={16} aria-hidden />}
        {continuing ? t('sidebar:continue_pending') : t('sidebar:continue_in_project')}
      </Item>
      <p id={forkHint} className={forkDisabledReason ? 'thread-menu-note' : 'sr-only'}>
        {forkDisabledReason ?? t('sidebar:fork_session_copy_saved_history_both_sessions_can')}
      </p>
      <Separator />
      <Item
        aria-label={t('sidebar:copy_thread_id')}
        onSelect={(event) => {
          event.preventDefault();
          void copy();
        }}
      >
        <Icon name={feedback === 'copied' ? 'check' : 'copy'} size={16} />
        {t('sidebar:copy_thread_id')}
        {feedback === 'copied' && (
          <span role="status" className="thread-menu-copied">
            {t('common:copied')}
          </span>
        )}
      </Item>
      {feedback === 'failed' && (
        <p role="status" className="thread-menu-note">
          {t('sidebar:copy_failed_open_details')}
        </p>
      )}
      <Item onSelect={() => openDialog(props.onDetails)}>
        <Icon name="info" size={16} />
        {t('sidebar:session_details')}
      </Item>
      <Separator />
      <Item
        aria-describedby={archiveDisabledReason ? archiveHint : undefined}
        disabled={Boolean(archiveDisabledReason)}
        onSelect={props.onArchive}
      >
        <Icon name={thread.archived ? 'unarchive' : 'archive'} size={16} />
        {thread.archived ? t('common:unarchive') : t('sidebar:archive_session')}
      </Item>
      {archiveDisabledReason && (
        <p id={archiveHint} className="thread-menu-note">
          {archiveDisabledReason}
        </p>
      )}
    </Content>
  );
}
