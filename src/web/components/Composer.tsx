import { fileToken, literalMessage, type FileReference } from '../../shared/file-references';
import { fileTrigger, useFileSearch } from '../lib/file-references';
import { FileReferenceMenu } from './FileReferenceMenu';
import { filterSkills, type SkillMetadata, type SkillReference } from '../../shared/skills';
import { skillTrigger, selectedReferences } from '../lib/skill-references';
import { editBindings, replaceReferenceRange } from '../lib/input-references';
import { QuoteSelection } from './QuoteSelection';
import { ReferenceInput } from './ReferenceInput';
import { SkillReferenceMenu } from './SkillReferenceMenu';
import { useSkills } from '../lib/skills';
import { SkillsBrowser } from './SkillsBrowser';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { errorMessage } from '../lib/error-message';
import { message, displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import { useEffect, useLayoutEffect, useId, useRef, useState, type ClipboardEvent } from 'react';
import { emptyDraft, imagePasteError, readImage, type MessageDraft } from '../lib/image-paste';
import type { ModelInfo, Settings, ThreadView } from '../../shared/types';
import { isActive } from './Status';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { modelSelection, type SaveModelDefaults } from '../lib/settings';
import { SettingsPanel } from './SettingsPanel';
import { SlashCommandMenu } from './SlashCommandMenu';
import {
  filterSlashCommands,
  parseSlashCommand,
  validateSlashCommand,
  type SlashCommand,
  type SlashCommandResult,
} from '../lib/slash-commands';
import { ControlHint } from './ControlHint';
import type { SentDraft } from '../lib/conversation-drafts';
import { useUpgradeReloadState } from '../lib/upgrade-reload';
import { ComposerResizeHandle } from './ComposerResizeHandle';
import { usesMobileInput } from '../lib/mobile-input';
import { ArrowUp, CircleStop, Paperclip } from 'lucide-react';
import { useRuntimeDefaults } from '../hooks/useRuntimeDefaults';
import type { AttachmentOwner, MediaAttachment } from '../../shared/attachments';
import {
  attachmentAccept,
  mediaBlock,
  mediaKind,
  mediaLimit,
  type DraftMedia,
} from '../lib/media-attachments';
import { useDraftMedia } from '../hooks/useDraftMedia';
import { AttachmentImage, ImagePreviewProvider } from './ImagePreview';
import { DraftMediaChip } from './MediaAttachments';
import { IMAGE_TYPES } from '../../shared/images';

interface Props {
  offline: boolean;
  focusRequest?: number;
  skillsRequest?: number;
  commands: SlashCommand[];
  thread?: ThreadView;
  threadLoading?: boolean;
  draftKey: string;
  draftCreationId: string;
  skillsUnavailable?: string;
  sentDrafts: Record<string, SentDraft>;
  projectId?: string;
  runtimeKey?: string;
  settings: Settings;
  models: ModelInfo[];
  onSettings: (settings: Settings) => void;
  onLiveSettings: (settings: import('../../shared/types').LiveSettings) => void;
  liveSettingsPending: boolean;
  onSaveModelDefaults: SaveModelDefaults;
  savingModelDefaults: boolean;
  onSend: (
    text: string,
    steer: boolean,
    images?: string[],
    skills?: SkillReference[],
    files?: FileReference[],
    attachments?: MediaAttachment[],
  ) => Promise<boolean>;
  onInterrupt: () => void;
  onResume: () => void;
  canResume: boolean;
  resumeAttempted: boolean;
  disabled: boolean;
  canInterrupt: boolean;
  submitting: boolean;
  interrupting: boolean;
  resuming: boolean;
  canFork: boolean;
  forking: boolean;
  onFork: () => void;
}
export function Composer(props: Props) {
  const mobileInput = usesMobileInput(navigator);
  const [drafts, setDrafts] = useState<Record<string, MessageDraft>>({});
  const draftsRef = useRef(drafts);
  const shortcutId = useId();
  const composingRef = useRef(false);
  useUpgradeReloadState(
    'composer',
    () => {
      if (
        composingRef.current ||
        Object.values(draftsRef.current).some(
          (draft) =>
            draft.images.some((image) => !image.dataUrl) ||
            draft.media?.some((item) => item.state === 'uploading' || item.state === 'checking'),
        )
      )
        throw new Error(t('composer:an_update_will_load_automatically_once_typing_or'));
      return draftsRef.current;
    },
    (saved) => {
      draftsRef.current = { ...saved, ...draftsRef.current };
      setDrafts(draftsRef.current);
    },
  );
  const compositionEndedAtRef = useRef(-Infinity);
  const sendingRef = useRef(new Set<string>());
  type SubmissionSnapshot = Omit<MessageDraft, 'media'> & { media?: Pick<DraftMedia, 'id'>[] };
  const submittedDrafts = useRef(new Map<string, SubmissionSnapshot>());
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const picker = useRef<((files: File[]) => void) | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const input = fileInputRef.current;
    const reset = () => {
      picker.current = undefined;
    };
    input?.addEventListener('cancel', reset);
    return () => input?.removeEventListener('cancel', reset);
  }, []);
  const imageFiles = useRef(new Map<string, File>());
  useEffect(() => {
    if (props.focusRequest) textareaRef.current?.focus();
  }, [props.focusRequest]);
  const inputId = useId();
  const menuId = useId();
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState({ key: '', text: '', selectedIndex: 0, dismissed: false });
  const [feedback, setFeedback] = useState<Record<string, SlashCommandResult>>({});
  const [commandPending, setCommandPending] = useState<string[]>([]);
  const [caret, setCaret] = useState({ key: '', start: 0, end: 0 });
  const [skillMenu, setSkillMenu] = useState({ identity: '', selected: 0, dismissed: false });
  const skillMenuId = useId();
  const fileMenuId = useId();
  const [fileMenu, setFileMenu] = useState({ identity: '', selected: 0, dismissed: false });
  const [composing, setComposing] = useState(false);
  const skillCaret = useRef<{ key: string; text: string; position: number } | undefined>(undefined);
  const key = props.draftKey;
  const skillsScope = JSON.stringify([props.projectId, props.thread?.id, key]);
  const [skillsOpen, setSkillsOpen] = useState<string>();
  useEffect(() => {
    if (props.skillsRequest) setSkillsOpen(skillsScope);
  }, [props.skillsRequest]);
  const draft = drafts[key] ?? emptyDraft;
  // The textarea is reused across sessions. Restore the range only for the exact
  // draft we left, without focusing it or opening a mobile keyboard on navigation.
  const selections = useRef(
    new WeakMap<MessageDraft, [number, number, HTMLTextAreaElement['selectionDirection']]>(),
  );
  useLayoutEffect(() => {
    const range = selections.current.get(draft);
    if (range) textareaRef.current?.setSelectionRange(...range);
  }, [draft]);
  function rememberSelection(input: HTMLTextAreaElement) {
    if (draft.text && draft.text === input.value) {
      selections.current.set(draft, [
        input.selectionStart,
        input.selectionEnd,
        input.selectionDirection,
      ]);
    }
  }
  const defaults = useRuntimeDefaults(
    props.thread?.managed || props.threadLoading ? undefined : props.projectId,
    props.runtimeKey,
  );
  const owner: AttachmentOwner = props.thread
    ? { threadId: props.thread.id }
    : {
        creationId: props.draftCreationId,
        projectId: props.projectId === UNASSIGNED_SCOPE ? null : (props.projectId ?? null),
      };
  const locked = props.submitting || props.disabled || Boolean(props.threadLoading);
  const uploads = useDraftMedia(draftsRef, updateDraft, key, owner, locked);
  const media = draft.media ?? [];
  useLayoutEffect(() => {
    const pending = skillCaret.current;
    if (!pending || pending.key !== key || pending.text !== draft.text) return;
    skillCaret.current = undefined;
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(pending.position, pending.position);
  }, [key, draft.text]);
  const trigger = caret.key === key ? skillTrigger(draft.text, caret.start, caret.end) : undefined;
  const skillIdentity = JSON.stringify([skillsScope, draft.text, caret.start, caret.end]);
  const skillMenuOpen = Boolean(
    trigger &&
    focused &&
    !parseSlashCommand(draft.text) &&
    !draft.files?.some((file) => trigger.start >= file.start && trigger.start < file.end) &&
    !(skillMenu.identity === skillIdentity && skillMenu.dismissed),
  );
  const skills = useSkills(
    (skillsOpen === skillsScope || skillMenuOpen) && props.projectId && !props.threadLoading
      ? {
          projectId: props.projectId === UNASSIGNED_SCOPE ? null : props.projectId,
          ...(props.thread ? { threadId: props.thread.id } : { draftId: props.draftCreationId }),
        }
      : undefined,
    props.runtimeKey,
  );
  const fileTarget =
    caret.key === key ? fileTrigger(draft.text, caret.start, caret.end) : undefined;
  const fileIdentity = JSON.stringify([
    skillsScope,
    props.runtimeKey,
    draft.text,
    caret.start,
    caret.end,
  ]);
  const fileMenuOpen = Boolean(
    fileTarget &&
    focused &&
    !composing &&
    !parseSlashCommand(draft.text) &&
    !draft.files?.some((file) => fileTarget!.start >= file.start && fileTarget!.start < file.end) &&
    !(fileMenu.identity === fileIdentity && fileMenu.dismissed),
  );
  const fileUnavailable = props.offline
    ? t('composer:files_offline')
    : props.skillsUnavailable
      ? t('composer:files_not_ready')
      : undefined;
  const fileSearch = useFileSearch(
    fileMenuOpen && !fileUnavailable && props.projectId && !props.threadLoading
      ? {
          projectId: props.projectId === UNASSIGNED_SCOPE ? null : props.projectId,
          ...(props.thread ? { threadId: props.thread.id } : { draftId: props.draftCreationId }),
          query: fileTarget!.search,
        }
      : undefined,
    fileIdentity,
  );
  const fileMatches = fileSearch.result?.paths ?? [];
  const fileSelected = Math.min(
    fileMenu.identity === fileIdentity ? fileMenu.selected : 0,
    Math.max(0, fileMatches.length - 1),
  );
  function chooseFile(path: string) {
    if (!fileTarget || !fileSearch.result || composingRef.current || fileUnavailable) return;
    if ((draft.files?.length ?? 0) >= 32) {
      setFeedback((previous) => ({
        ...previous,
        [key]: { message: t('composer:files_limit'), error: true },
      }));
      return;
    }
    const token = fileToken(path);
    const next =
      draft.text.slice(0, fileTarget.start) + token + ' ' + draft.text.slice(fileTarget.end);
    if (next.length > 100000) return;
    const position = fileTarget.start + token.length + 1;
    skillCaret.current = { key, text: next, position };
    updateDraft(key, (previous) => ({
      ...previous,
      text: next,
      skills: replaceReferenceRange(
        previous.text,
        fileTarget.start,
        fileTarget.end,
        token + ' ',
        previous.skills,
      ).bindings,
      files: [
        ...replaceReferenceRange(
          previous.text,
          fileTarget.start,
          fileTarget.end,
          token + ' ',
          previous.files,
        ).bindings,
        {
          path,
          cwd: fileSearch.result!.cwd,
          start: fileTarget.start,
          end: fileTarget.start + token.length,
        },
      ],
    }));
    setCaret({ key, start: position, end: position });
    setFileMenu({ identity: fileIdentity, selected: 0, dismissed: true });
  }
  const consumedReceipts = useRef(new WeakSet<SentDraft>());
  useEffect(() => {
    for (const sent of Object.values(props.sentDrafts)) {
      if (consumedReceipts.current.has(sent)) continue;
      consumedReceipts.current.add(sent);
      const submitted = submittedDrafts.current.get(sent.key);
      if (
        (!sent.recovery ||
          (submitted?.images.length === (sent.images?.length ?? 0) &&
            submitted.images.every((image, index) => image.dataUrl === sent.images?.[index]))) &&
        JSON.stringify(submitted?.media?.map((item) => item.id) ?? []) ===
          JSON.stringify(sent.attachments?.map((item) => item.id) ?? []) &&
        submittedDrafts.current.get(sent.key)?.text.replace(/^(\s*)\/\//, '$1/') === sent.text &&
        JSON.stringify(selectedReferences(submittedDrafts.current.get(sent.key)?.skills)) ===
          JSON.stringify(sent.skills ?? []) &&
        JSON.stringify(
          literalMessage(
            submittedDrafts.current.get(sent.key)?.text ?? '',
            submittedDrafts.current.get(sent.key)?.files,
          ).files ?? [],
        ) === JSON.stringify(sent.files ?? [])
      )
        clearSubmittedDraft(sent.key);
    }
  }, [props.sentDrafts]);
  useEffect(() => {
    composingRef.current = false;
    setComposing(false);
    compositionEndedAtRef.current = -Infinity;
    setMenu({ key: '', text: '', selectedIndex: 0, dismissed: false });
  }, [key]);
  const skillMatches = filterSkills(
    skills.catalog?.skills.filter(
      (skill) =>
        skill.enabled && !skills.catalog?.errors.some((error) => error.path === skill.path),
    ) ?? [],
    trigger?.search ?? '',
  );
  const skillSelected = Math.min(
    skillMenu.identity === skillIdentity ? skillMenu.selected : 0,
    Math.max(0, skillMatches.length - 1),
  );
  function chooseSkill(skill: SkillMetadata) {
    if (!trigger || !skills.catalog || composingRef.current) return;
    const token = `$${skill.name}`;
    const next = draft.text.slice(0, trigger.start) + token + ' ' + draft.text.slice(trigger.end);
    if (next.length > 100000) return;
    skillCaret.current = { key, text: next, position: trigger.start + token.length + 1 };
    updateDraft(key, (previous) => ({
      ...previous,
      text: next,
      files: replaceReferenceRange(
        previous.text,
        trigger.start,
        trigger.end,
        token + ' ',
        previous.files,
      ).bindings,
      skills: [
        ...replaceReferenceRange(
          previous.text,
          trigger.start,
          trigger.end,
          token + ' ',
          previous.skills,
        ).bindings,
        {
          name: skill.name,
          path: skill.path,
          cwd: skills.catalog!.cwd,
          start: trigger.start,
          end: trigger.start + token.length,
        },
      ],
    }));
    const position = trigger.start + token.length + 1;
    setCaret({ key, start: position, end: position });
    setSkillMenu({ identity: skillIdentity, selected: 0, dismissed: true });
  }
  const { text, images } = draft;
  const slash = parseSlashCommand(text);
  const matches = filterSlashCommands(props.commands, text);
  const currentMenu = menu.key === key && menu.text === text ? menu : undefined;
  const selectedIndex = Math.min(currentMenu?.selectedIndex ?? 0, Math.max(0, matches.length - 1));
  const menuOpen = Boolean(slash && focused && !currentMenu?.dismissed);
  const selectedCommand = menuOpen
    ? matches[selectedIndex]
    : props.commands.find((command) => command.name === slash?.name);
  const executingCommand = commandPending.includes(key);
  const inputHint = mobileInput
    ? slash
      ? t('composer:tap_to_run_command_enter_for_new_line')
      : t('composer:tap_to_send_enter_for_new_line')
    : slash
      ? t('composer:enter_to_run_command_esc_to_close_menu')
      : t('composer:enter_to_send_shift_enter_for_a_new');
  function selectCommand(index: number) {
    setMenu({ key, text, selectedIndex: index, dismissed: false });
  }
  function dismissMenu() {
    setMenu({ key, text, selectedIndex, dismissed: true });
  }
  async function executeCommand(command?: SlashCommand) {
    if (sendingRef.current.has(key) || composingRef.current) return;
    const current = draftsRef.current[key] ?? emptyDraft;
    const parsed = parseSlashCommand(current.text);
    if (!parsed) return;
    // Selection completes the name only. Arguments must still be validated and never discarded.
    const input = command
      ? `/${command.name}${parsed.arguments ? ` ${parsed.arguments}` : ''}`
      : current.text;
    const problem =
      current.media?.length || current.rejected?.length
        ? t('composer:media_slash')
        : current.files?.length
          ? t('composer:files_slash')
          : current.skills?.length
            ? t('composer:skills_slash')
            : current.images.length
              ? t('composer:slash_commands_cannot_include_images_remove_the_images')
              : validateSlashCommand(input, props.commands);
    if (problem) {
      setFeedback((previous) => ({ ...previous, [key]: { message: problem, error: true } }));
      return;
    }
    const chosen = props.commands.find((entry) => entry.name === parseSlashCommand(input)?.name);
    if (!chosen) return;
    sendingRef.current.add(key);
    setCommandPending((previous) => [...previous, key]);
    setFeedback((previous) => ({
      ...previous,
      [key]: { message: message('composer:running', { v0: chosen.name }) },
    }));
    dismissMenu();
    try {
      const result = await chosen.run(parseSlashCommand(input)?.arguments);
      setFeedback((previous) => ({ ...previous, [key]: result, [result.draftKey ?? key]: result }));
      if (!result.error) {
        updateDraft(key, (previous) => ({
          ...previous,
          text: previous.text === current.text ? '' : previous.text,
        }));
      }
    } catch (error) {
      setFeedback((previous) => ({
        ...previous,
        [key]: {
          error: true,
          message:
            error instanceof Error
              ? error.message
              : message('composer:command_failed_please_try_again'),
        },
      }));
    } finally {
      sendingRef.current.delete(key);
      setCommandPending((previous) => previous.filter((entry) => entry !== key));
    }
  }
  function updateDraft(draftKey: string, update: (draft: MessageDraft) => MessageDraft) {
    const next = {
      ...draftsRef.current,
      [draftKey]: update(draftsRef.current[draftKey] ?? emptyDraft),
    };
    draftsRef.current = next;
    setDrafts(next);
  }
  function clearSubmittedDraft(draftKey: string) {
    const sent = submittedDrafts.current.get(draftKey);
    if (!sent) return;
    submittedDrafts.current.delete(draftKey);
    sent.images.forEach((image) => imageFiles.current.delete(image.id));
    updateDraft(draftKey, (previous) => ({
      text:
        previous.text === sent.text &&
        previous.skills === sent.skills &&
        previous.files === sent.files
          ? ''
          : previous.text,
      skills:
        previous.text === sent.text &&
        previous.skills === sent.skills &&
        previous.files === sent.files
          ? []
          : previous.skills,
      files:
        previous.text === sent.text &&
        previous.skills === sent.skills &&
        previous.files === sent.files
          ? []
          : previous.files,
      media: previous.media?.filter((item) => !sent.media?.some((entry) => entry.id === item.id)),
      rejected: previous.rejected,
      images: previous.images.filter(
        (image) => !sent.images.some((entry) => entry.id === image.id),
      ),
      error: previous.error === sent.error ? undefined : previous.error,
    }));
  }
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (event.defaultPrevented) return;
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return;
    // Plain text continues through the browser's native paste and IME handling.
    event.preventDefault();
    addFiles(files, {
      text: event.clipboardData.getData('text/plain'),
      start: event.currentTarget.selectionStart,
      end: event.currentTarget.selectionEnd,
    });
  }
  function addFiles(selected: File[], pasted?: { text: string; start: number; end: number }) {
    if (!selected.length) return;
    const draftKey = key;
    const files: File[] = [];
    const addedMedia: DraftMedia[] = [];
    const rejected: string[] = [];
    const existing = draftsRef.current[key]?.media ?? [];
    for (const file of selected) {
      const kind = mediaKind(file);
      if (props.thread?.archived || props.threadLoading || !(props.thread || props.projectId)) {
        rejected.push(message('composer:media_unavailable', { v0: file.name }));
      } else if (IMAGE_TYPES.includes(file.type) && file.size > 0) {
        files.push(file);
      } else if (kind) {
        const item: DraftMedia = {
          id: crypto.randomUUID(),
          owner,
          file,
          kind,
          state: 'uploading',
          progress: 0,
        };
        const problem = mediaLimit([...existing, ...addedMedia, item]);
        if (problem)
          rejected.push(message('composer:rejected_file', { v0: file.name, v1: problem }));
        else addedMedia.push(item);
      } else {
        rejected.push(
          message('composer:rejected_file', {
            v0: file.name,
            v1: IMAGE_TYPES.includes(file.type)
              ? imagePasteError([file])
              : message('composer:media_formats'),
          }),
        );
      }
    }
    const added = files.map((file) => ({
      id: crypto.randomUUID(),
      name: file.name || t('composer:pasted_image'),
      size: file.size,
    }));
    updateDraft(draftKey, (previous) => ({
      ...previous,
      files: pasted?.text
        ? editBindings(
            previous.text,
            (
              previous.text.slice(0, pasted.start) +
              pasted.text +
              previous.text.slice(pasted.end)
            ).slice(0, 100000),
            previous.files,
            Math.min(pasted.start + pasted.text.length, 100000),
          )
        : previous.files,
      skills: pasted?.text
        ? editBindings(
            previous.text,
            (
              previous.text.slice(0, pasted.start) +
              pasted.text +
              previous.text.slice(pasted.end)
            ).slice(0, 100000),
            previous.skills,
            Math.min(pasted.start + pasted.text.length, 100000),
          )
        : previous.skills,
      text: pasted?.text
        ? (
            previous.text.slice(0, pasted.start) +
            pasted.text +
            previous.text.slice(pasted.end)
          ).slice(0, 100000)
        : previous.text,
      rejected,
      media: [...existing, ...addedMedia],
      images: [...previous.images, ...added],
    }));
    addedMedia.forEach(uploads.start);
    files.forEach((file, index) => {
      const id = added[index]!.id;
      imageFiles.current.set(id, file);
      loadImage(draftKey, id, file);
    });
  }
  function loadImage(draftKey: string, id: string, file: File) {
    updateDraft(draftKey, (previous) => ({
      ...previous,
      error: undefined,
      images: previous.images.map((image) =>
        image.id === id ? { ...image, failed: false } : image,
      ),
    }));
    void readImage(file).then(
      (dataUrl) => {
        imageFiles.current.delete(id);
        updateDraft(draftKey, (previous) => ({
          ...previous,
          images: previous.images.map((image) => (image.id === id ? { ...image, dataUrl } : image)),
        }));
      },
      () =>
        updateDraft(draftKey, (previous) =>
          previous.images.some((image) => image.id === id)
            ? {
                ...previous,
                images: previous.images.map((image) =>
                  image.id === id ? { ...image, failed: true } : image,
                ),
                error: t('composer:image_read_failed'),
              }
            : previous,
        ),
    );
  }
  const active = Boolean(
    props.thread?.managed &&
    isActive(props.thread.status) &&
    props.thread.capacityRetry?.status !== 'waiting',
  );
  const skillSteeringBlocked = active && Boolean(draft.skills?.length);
  const external = props.thread && !props.thread.managed && !props.thread.archived;
  const resumeError = external ? props.thread?.resumeError : undefined;
  const occupied = resumeError?.code === 'THREAD_IN_USE';
  const runtime = props.thread ? props.thread.runtimeSettings : defaults.value;
  const selection = modelSelection(props.settings, runtime, props.models);
  const blocked = mediaBlock(media, runtime, active ? undefined : props.settings.model);
  function canSubmit(entry: MessageDraft) {
    return Boolean(
      (entry.text.trim() || entry.images.length || entry.media?.length) &&
      !entry.rejected?.length &&
      !entry.images.some((image) => !image.dataUrl) &&
      !entry.media?.some((item) => !uploads.ready(item)),
    );
  }
  const canSend = Boolean(
    (props.thread || props.projectId) &&
    !props.threadLoading &&
    !external &&
    canSubmit(draft) &&
    !blocked &&
    (active || !selection.invalidEffort) &&
    !skillSteeringBlocked &&
    !props.disabled &&
    !props.submitting,
  );
  async function send() {
    if (composingRef.current) return;
    // Every submission path, including the button and a dismissed menu, uses this dispatcher.
    if (slash) {
      await executeCommand(menuOpen ? matches[selectedIndex] : undefined);
      return;
    }
    if (!canSend || sendingRef.current.has(key)) return;
    const current = draftsRef.current[key] ?? emptyDraft;
    if (!canSubmit(current)) return;
    sendingRef.current.add(key);
    submittedDrafts.current.set(key, {
      ...current,
      media: current.media?.map(({ id }) => ({ id })),
    });
    const sent = current.text;
    const sentImages = current.images;
    const outgoing = literalMessage(sent, current.files);
    try {
      if (
        await props.onSend(
          outgoing.text,
          active,
          sentImages.length ? sentImages.map((image) => image.dataUrl!) : undefined,
          current.skills?.length ? selectedReferences(current.skills) : undefined,
          outgoing.files?.length ? outgoing.files : undefined,
          current.media?.length ? current.media.map((item) => item.receipt!) : undefined,
        )
      )
        clearSubmittedDraft(key);
    } finally {
      sendingRef.current.delete(key);
    }
  }
  return (
    <div className="composer-region" data-mobile-input={mobileInput || undefined}>
      {skillsOpen === skillsScope && (
        <SkillsBrowser
          key={skillsScope}
          skills={skills}
          unavailable={props.skillsUnavailable}
          onClose={() => setSkillsOpen(undefined)}
        />
      )}
      {props.submitting && (
        <p className="composer-resume-status" role="status">
          <Icon name="refresh" size={14} />
          {props.thread
            ? t('composer:submitting_message')
            : t('composer:creating_a_session_and_sending_the_first_message')}
        </p>
      )}
      {external && props.resuming && (
        <p className="composer-resume-status" role="status">
          <Icon name="refresh" size={14} />
          {t('composer:resuming_session')}
        </p>
      )}
      {external && props.resumeAttempted && !props.resuming && !resumeError && props.canResume && (
        <Button size="sm" variant="secondary" onClick={props.onResume}>
          {t('composer:retry_resume')}
        </Button>
      )}
      {resumeError && !props.resuming && (
        <div className="session-resume-notice" role="status">
          <strong>
            {occupied
              ? t('composer:this_session_is_in_use_by_another_process')
              : t('composer:unable_to_resume_session')}
          </strong>
          <p>
            {occupied
              ? t('composer:fork_saved_history_to_continue_or_retry_once')
              : displayMessage(errorMessage(resumeError))}
          </p>
          {!occupied && (
            <details className="raw-details">
              <summary>{t('common:technical_details')}</summary>
              <pre>{resumeError.message}</pre>
            </details>
          )}
          {occupied && (
            <Button size="sm" variant="secondary" disabled={!props.canFork} onClick={props.onFork}>
              <Icon name="fork" size={14} />
              {props.forking ? t('common:confirming_fork') : t('common:fork_into_a_new_session')}
            </Button>
          )}
          <Button size="sm" disabled={!props.canResume} onClick={props.onResume}>
            {t('composer:retry_resume')}
          </Button>
        </div>
      )}
      <div
        className="composer-box"
        data-dragging={dragging || undefined}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          setDragging(false);
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {props.thread &&
          !props.thread.archived &&
          !props.threadLoading &&
          !composing &&
          !parseSlashCommand(text) && (
            <QuoteSelection
              key={key}
              room={100000 - text.length - (text ? 2 : 0)}
              onQuote={(quote) => {
                const next = text ? text + '\n\n' + quote : quote;
                skillCaret.current = { key, text: next, position: next.length };
                updateDraft(key, (previous) => ({ ...previous, text: next }));
              }}
            />
          )}
        <ComposerResizeHandle textareaRef={textareaRef} inputId={inputId} />
        {feedback[key] && (
          <p className="slash-feedback" role={feedback[key].error ? 'alert' : 'status'}>
            {displayMessage(feedback[key].message)}
          </p>
        )}
        {menuOpen && (
          <SlashCommandMenu
            mobileInput={mobileInput}
            id={menuId}
            commands={matches}
            selectedIndex={selectedIndex}
            onSelect={selectCommand}
            onExecute={(command) => {
              textareaRef.current?.focus();
              void executeCommand(command);
            }}
          />
        )}
        {fileMenuOpen && (
          <FileReferenceMenu
            id={fileMenuId}
            search={fileSearch}
            selected={fileSelected}
            unavailable={fileUnavailable}
            emptyQuery={!fileTarget?.search}
            onSelect={(selected) =>
              setFileMenu({ identity: fileIdentity, selected, dismissed: false })
            }
            onChoose={chooseFile}
          />
        )}
        {skillMenuOpen && (
          <SkillReferenceMenu
            id={skillMenuId}
            skills={skills}
            matches={skillMatches}
            selected={skillSelected}
            unavailable={props.skillsUnavailable}
            onSelect={(selected) =>
              setSkillMenu({ identity: skillIdentity, selected, dismissed: false })
            }
            onChoose={chooseSkill}
          />
        )}
        {skillSteeringBlocked && (
          <p className="slash-feedback" role="status">
            {t('composer:skills_steer_unsupported')}
          </p>
        )}
        {media.length > 0 && (
          <ul className="draft-media-list" aria-label={t('composer:media_draft')}>
            {media.map((item) => (
              <DraftMediaChip
                key={item.id}
                item={item}
                locked={
                  locked &&
                  !!submittedDrafts.current.get(key)?.media?.some((entry) => entry.id === item.id)
                }
                onRetry={() => uploads.retry(item)}
                onRemove={() => {
                  uploads.remove(item);
                  textareaRef.current?.focus();
                }}
              />
            ))}
          </ul>
        )}
        {media.length > 0 && !blocked && (
          <p className="media-notice">{t('composer:media_notice')}</p>
        )}
        {blocked && (
          <p className="media-block" role="status">
            {t(blocked)}
          </p>
        )}
        {draft.rejected?.length ? (
          <div role="alert" className="composer-image-error composer-rejected">
            {draft.rejected.map((reason, index) => (
              <div key={index}>{displayMessage(reason)}</div>
            ))}
            <button
              type="button"
              onClick={() => {
                updateDraft(key, (draft) => ({ ...draft, rejected: undefined }));
                textareaRef.current?.focus();
              }}
            >
              {t('composer:remove_rejected')}
            </button>
          </div>
        ) : null}
        {images.length > 0 && (
          <ImagePreviewProvider key={key}>
            <ul className="composer-images" aria-label={t('composer:images_to_send')}>
              {images.map((image, index) => (
                <li key={image.id}>
                  {image.dataUrl ? (
                    <AttachmentImage
                      dataUrl={image.dataUrl}
                      label={t('composer:image_to_send', { v0: index + 1 })}
                    />
                  ) : image.failed ? (
                    <button
                      type="button"
                      className="composer-image-retry"
                      onClick={() => {
                        const file = imageFiles.current.get(image.id);
                        if (file) loadImage(key, image.id, file);
                      }}
                    >
                      {t('composer:retry_image')}
                    </button>
                  ) : (
                    <span role="status">{t('common:loading_2')}</span>
                  )}
                  <ControlHint asChild content={image.name}>
                    <span className="composer-image-name">{image.name}</span>
                  </ControlHint>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('composer:remove_image', { v0: index + 1 })}
                    onClick={() => {
                      imageFiles.current.delete(image.id);
                      updateDraft(key, (previous) => ({
                        ...previous,
                        error: undefined,
                        images: previous.images.filter((entry) => entry.id !== image.id),
                      }));
                    }}
                  >
                    <Icon name="close" size={13} />
                  </Button>
                </li>
              ))}
            </ul>
          </ImagePreviewProvider>
        )}
        {draft.error && (
          <p className="composer-image-error" role="alert">
            {displayMessage(draft.error)}
          </p>
        )}
        <ReferenceInput
          data-session-shortcut=""
          draftKey={key}
          skills={draft.skills}
          files={draft.files}
          id={inputId}
          ref={textareaRef}
          enterKeyHint={mobileInput ? 'enter' : undefined}
          aria-describedby={shortcutId}
          aria-label={active ? t('composer:additional_instructions') : t('composer:task_content')}
          aria-haspopup="listbox"
          aria-controls={
            fileMenuOpen ? fileMenuId : skillMenuOpen ? skillMenuId : menuOpen ? menuId : undefined
          }
          aria-autocomplete="list"
          aria-activedescendant={
            fileMenuOpen && fileMatches[fileSelected]
              ? `${fileMenuId}-${fileSelected}`
              : skillMenuOpen && skillMatches[skillSelected]
                ? `${skillMenuId}-${skillSelected}`
                : menuOpen && matches[selectedIndex]
                  ? `${menuId}-${matches[selectedIndex].name}`
                  : undefined
          }
          value={text}
          readOnly={Boolean(props.thread?.archived)}
          placeholder={
            props.thread?.archived
              ? t('composer:unarchive_to_continue_the_conversation')
              : active
                ? t('composer:add_requirements_or_adjust_direction')
                : t('composer:describe_a_task_paste_an_image_or_type')
          }
          maxLength={100000}
          onChange={(event, restoredSkills, restoredFiles) => {
            updateDraft(key, (previous) => ({
              ...previous,
              text: event.target.value,
              files:
                restoredFiles ??
                editBindings(
                  previous.text,
                  event.target.value,
                  previous.files,
                  event.target.selectionStart,
                ),
              skills:
                restoredSkills ??
                editBindings(
                  previous.text,
                  event.target.value,
                  previous.skills,
                  event.target.selectionStart,
                ),
            }));
            setCaret({ key, start: event.target.selectionStart, end: event.target.selectionEnd });
            setSkillMenu({ identity: '', selected: 0, dismissed: false });
            setFileMenu({ identity: '', selected: 0, dismissed: false });
            setMenu({ key, text: event.target.value, selectedIndex: 0, dismissed: false });
            setFeedback((previous) => {
              const next = { ...previous };
              delete next[key];
              return next;
            });
          }}
          onSelect={(event) => {
            rememberSelection(event.currentTarget);
            setCaret({
              key,
              start: event.currentTarget.selectionStart,
              end: event.currentTarget.selectionEnd,
            });
          }}
          onPaste={paste}
          onFocus={() => setFocused(true)}
          onCompositionStart={() => {
            composingRef.current = true;
            setComposing(true);
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            setComposing(false);
            compositionEndedAtRef.current = performance.now();
          }}
          onBlur={(event) => {
            rememberSelection(event.currentTarget);
            setFocused(false);
            composingRef.current = false;
            setComposing(false);
            compositionEndedAtRef.current = -Infinity;
          }}
          onKeyDown={(event) => {
            // A hovered Tooltip consumes Escape during document capture. The
            // focused editor must still close its own Slash menu on that key.
            if (
              event.defaultPrevented &&
              !((menuOpen || skillMenuOpen || fileMenuOpen) && event.key === 'Escape')
            )
              return;
            // Let the browser insert newlines, including immediately after an IME
            // commit. Mobile Enter must never reach the submission dispatcher.
            if (mobileInput && event.key === 'Enter') return;
            if (
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229 ||
              composingRef.current
            )
              return;
            // Some IMEs end composition before the confirming Enter keydown.
            // Keyup releases this guard; the time limit also allows mouse commits.
            if (performance.now() - compositionEndedAtRef.current < 100) {
              if (event.key === 'Enter' && !event.shiftKey) event.preventDefault();
              return;
            }
            if (
              fileMenuOpen &&
              !event.shiftKey &&
              !event.altKey &&
              !event.metaKey &&
              !event.ctrlKey
            ) {
              if (event.key === 'Escape') {
                event.preventDefault();
                setFileMenu({ identity: fileIdentity, selected: fileSelected, dismissed: true });
                return;
              }
              if (fileMatches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                setFileMenu({
                  identity: fileIdentity,
                  selected:
                    (fileSelected + (event.key === 'ArrowDown' ? 1 : -1) + fileMatches.length) %
                    fileMatches.length,
                  dismissed: false,
                });
                return;
              }
              if (fileMatches.length && (event.key === 'Enter' || event.key === 'Tab')) {
                event.preventDefault();
                if (!event.repeat) chooseFile(fileMatches[fileSelected]!);
                return;
              }
            }
            if (
              skillMenuOpen &&
              !event.shiftKey &&
              !event.altKey &&
              !event.metaKey &&
              !event.ctrlKey
            ) {
              if (event.key === 'Escape') {
                event.preventDefault();
                setSkillMenu({ identity: skillIdentity, selected: skillSelected, dismissed: true });
                return;
              }
              if (skillMatches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                setSkillMenu({
                  identity: skillIdentity,
                  selected:
                    (skillSelected + (event.key === 'ArrowDown' ? 1 : -1) + skillMatches.length) %
                    skillMatches.length,
                  dismissed: false,
                });
                return;
              }
              if (skillMatches.length && (event.key === 'Enter' || event.key === 'Tab')) {
                event.preventDefault();
                if (!event.repeat) chooseSkill(skillMatches[skillSelected]!);
                return;
              }
            }
            if (menuOpen && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (matches.length)
                  selectCommand(
                    (selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) %
                      matches.length,
                  );
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                dismissMenu();
                return;
              }
            }
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            if (event.repeat) return;
            void send();
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter') compositionEndedAtRef.current = -Infinity;
          }}
          rows={1}
        />
        {mobileInput && <p className="composer-input-hint sr-only">{inputHint}</p>}
        <SettingsPanel
          defaults={defaults}
          offline={props.offline}
          attachmentControl={
            <ControlHint content={t('composer:add_attachments')}>
              <Button
                type="button"
                className="composer-attach"
                variant="ghost"
                size="sm"
                aria-label={t('composer:add_attachments')}
                disabled={
                  props.disabled ||
                  Boolean(props.thread?.archived) ||
                  Boolean(props.threadLoading) ||
                  props.submitting ||
                  props.resuming ||
                  props.forking ||
                  !(props.thread || props.projectId)
                }
                onClick={() => {
                  picker.current = addFiles;
                  fileInputRef.current?.click();
                }}
              >
                <Paperclip size={19} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </ControlHint>
          }
          settings={props.settings}
          selection={selection}
          onChange={props.onSettings}
          onLiveSettings={props.onLiveSettings}
          liveSettingsPending={props.liveSettingsPending}
          onSaveModelDefaults={props.onSaveModelDefaults}
          savingModelDefaults={props.savingModelDefaults}
          thread={props.thread}
          projectId={props.projectId}
          runtimeKey={props.runtimeKey}
          threadLoading={props.threadLoading}
          disabled={
            props.disabled ||
            Boolean(props.threadLoading) ||
            props.submitting ||
            props.resuming ||
            props.forking
          }
        >
          {active && (
            <ControlHint className="composer-interrupt" content={t('composer:interrupt')}>
              <Button
                aria-label={props.interrupting ? t('composer:requesting') : t('composer:interrupt')}
                variant="secondary"
                size="sm"
                onClick={props.onInterrupt}
                disabled={!props.canInterrupt || props.interrupting}
              >
                <CircleStop size={21} strokeWidth={1.75} aria-hidden="true" />
                <span className="sr-only">
                  {props.interrupting ? t('composer:requesting') : t('composer:interrupt')}
                </span>
              </Button>
            </ControlHint>
          )}
          <ControlHint id={shortcutId} className="composer-submit" content={inputHint}>
            <Button
              size="sm"
              aria-label={
                slash
                  ? executingCommand
                    ? t('composer:running_command')
                    : t('common:run_command')
                  : props.submitting
                    ? t('common:submitting')
                    : active
                      ? t('composer:additional_instructions')
                      : t('composer:send_task')
              }
              aria-describedby={shortcutId}
              // Keep editor focus without cancelling the click WebKit synthesizes after a tap.
              onMouseDown={(event) => {
                if (slash || mobileInput) event.preventDefault();
              }}
              onClick={() => {
                void send();
              }}
              disabled={
                slash ? executingCommand || Boolean(selectedCommand?.unavailableReason) : !canSend
              }
            >
              <ArrowUp size={21} strokeWidth={2.2} aria-hidden="true" />
              <span className="sr-only">
                {slash
                  ? executingCommand
                    ? t('composer:running_2')
                    : t('common:run_command')
                  : props.submitting
                    ? t('common:submitting')
                    : active
                      ? t('composer:additional_instructions')
                      : t('composer:send_task')}
              </span>
            </Button>
          </ControlHint>
        </SettingsPanel>
        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple
          accept={attachmentAccept}
          aria-label={t('composer:add_attachments')}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            (picker.current ?? addFiles)(files);
            picker.current = undefined;
          }}
        />
      </div>
      <p className="composer-note sr-only">
        <span hidden={!active}>
          {t('composer:closing_this_page_does_not_stop_tasks_interruptions')}
        </span>
        <span hidden={active}>
          {t('composer:codex_runs_with_the_server_project_s_permissions')}
        </span>
      </p>
    </div>
  );
}
