const options = {
  '--config': ['FILE', 'Instance config (default: $COVRO_HOME/config.json).'],
  '--version': ['', 'Print the Covro version and exit.'],
  '--help': ['', 'Show help for Covro or the selected command.'],
  '--follow': ['', 'Stream new records until Ctrl+C.'],
  '--json': ['', 'Print one JSON object per line.'],
  '--thread': ['ID', 'Match a thread or source thread ID.'],
  '--event': ['EVENT', 'Match an exact event name.'],
  '--level': ['LEVEL', 'Minimum level (debug, info, warn, error, or fatal).'],
  '--since': ['TIME', 'Duration in m/h/d (e.g. 1h) or zoned ISO timestamp.'],
  '--lines': ['N', 'Number of recent matches (1–10000, default: 200).'],
  '--channel': ['CHANNEL', 'stable, beta, or dev (default: subscribed channel).'],
  '--allow-downgrade': ['', 'Allow a downgrade if the database is compatible.'],
  '--allow-unverified-codex': ['', 'Allow the offered, unverified Codex version.'],
  '--confirm': ['ID', 'Apply the restore. ID must match BACKUP_ID.'],
  '--data-dir': ['DIR', 'Use the original data directory in place of config.'],
} as const;

export const authUsage = '用法：covro auth init|reset [--config FILE]，请在终端中输入密码。';

// Never echo a possible password, even for invalid flags such as --password=...
export function unknownArgument(command: string | undefined, arg: string) {
  return new Error(command === 'auth' ? authUsage : `Unknown argument: ${arg}`);
}

type Option = keyof typeof options;
function isOption(arg: string): arg is Option {
  return Object.hasOwn(options, arg);
}

function isHelpFlag(arg: string) {
  return arg === '-h' || arg === '--help';
}

export function* argumentEntries(args: string[]): Generator<[arg: string, value?: string]> {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = args[i + 1];
    // A bare help flag always requests help. Prefix a literal filename with ./.
    if (isOption(arg) && options[arg][0] && next && !isHelpFlag(next)) {
      yield [arg, next];
      i++;
    } else yield [arg];
  }
}

type Help = {
  summary: string;
  usage?: string;
  options?: readonly Option[];
  arguments?: [label: string, description: string][];
  commands?: Record<string, Help>;
  note?: string;
};

const root: Help = {
  summary: 'Manage a Covro instance.',
  usage: '[command] [global options]',
  commands: {
    start: { summary: 'Start in the background (default command).' },
    run: { summary: 'Run in the foreground.' },
    stop: { summary: 'Stop the background instance.' },
    status: { summary: 'Show whether the instance is running.' },
    doctor: {
      summary: 'Check the running instance and its GitHub credential access.',
      note: 'Reports diagnostics without printing credentials.',
    },
    auth: {
      summary: 'Manage the administrator password on the Covro host.',
      usage: '<init|reset> [options]',
      commands: {
        init: {
          summary: 'Set the first administrator password in an interactive terminal.',
          note: 'To enable login, set auth.mode to "password" in config.json and restart Covro.',
        },
        reset: {
          summary: 'Reset the administrator password in an interactive terminal.',
          note: 'Reset signs out all devices and removes all registered passkeys.',
        },
      },
    },
    logs: {
      summary: 'Read structured logs for the selected instance.',
      options: ['--follow', '--thread', '--event', '--level', '--since', '--lines', '--json'],
    },
    update: {
      summary: 'Update Covro, starting the instance if needed.',
      usage: '[status|repair] [options]',
      options: ['--channel', '--allow-downgrade', '--allow-unverified-codex'],
      commands: {
        status: {
          summary: 'Check for updates, starting the instance if needed.',
          options: ['--channel'],
        },
        repair: { summary: 'Recover an interrupted update.' },
      },
      note: 'Without a subcommand, apply the update.',
    },
    backup: {
      summary: 'Create, inspect, or restore database and config backups.',
      usage: '[subcommand] [options]',
      options: ['--data-dir'],
      commands: {
        create: {
          summary: 'Create a backup online or with the instance stopped.',
          options: ['--data-dir'],
          note: 'Use --data-dir only when the instance is stopped.',
        },
        list: { summary: 'List backups (default subcommand).', options: ['--data-dir'] },
        verify: {
          summary: 'Verify a backup and check restore compatibility.',
          usage: '<BACKUP_ID> [options]',
          arguments: [['<BACKUP_ID>', 'ID from covro backup list (required).']],
          options: ['--data-dir'],
        },
        restore: {
          summary: 'Preview or apply a backup restore.',
          usage: '<BACKUP_ID> [options]',
          arguments: [['<BACKUP_ID>', 'ID from covro backup list (required).']],
          options: ['--confirm', '--data-dir'],
          note: 'Without --confirm, preview the restore. Stop the instance to apply it.',
        },
        repair: {
          summary: 'Recover an interrupted backup restore.',
          options: ['--data-dir'],
          note: 'Stop the instance before repairing a restore.',
        },
      },
    },
    service: {
      summary: 'Manage login startup on macOS and Linux.',
      usage: '<install|uninstall> [options]',
      commands: {
        install: { summary: 'Enable login startup and start the instance.' },
        uninstall: { summary: 'Disable login startup and stop the installed service.' },
      },
    },
    help: { summary: 'Show this help.' },
  },
};

function optionRow(option: Option): [string, string] {
  const [value, description] = options[option];
  const flag = option === '--help' ? '-h, --help' : option;
  return [value ? `${flag} <${value}>` : flag, description];
}

function section(title: string, rows: [string, string][]) {
  const width = Math.max(...rows.map(([label]) => label.length)) + 2;
  const lines = rows.map(([label, description]) => {
    const columns = 78 - 2 - width;
    if (description.length > columns) return `  ${label}\n    ${description}`;
    return `  ${label.padEnd(width)}${description}`;
  });
  return [title, ...lines].join('\n');
}

function render(help: Help, commandPath: string[]) {
  const command = ['covro', ...commandPath].join(' ');
  const sections = [help.summary, `Usage: ${command} ${help.usage ?? '[options]'}`];
  if (help.commands)
    sections.push(
      section(
        'Commands:',
        Object.entries(help.commands).map(([name, { summary }]) => [name, summary]),
      ),
    );
  if (help.arguments) sections.push(section('Arguments:', help.arguments));
  if (help.options) sections.push(section('Command options:', help.options.map(optionRow)));
  sections.push(
    section('Global options:', [
      ...(help === root ? [optionRow('--version')] : []),
      optionRow('--help'),
      optionRow('--config'),
      ['', 'COVRO_HOME defaults to ~/.covro.'],
    ]),
  );
  if (help.note) sections.push(help.note);
  if (help.commands) {
    const scope = help === root ? 'command' : 'subcommand';
    sections.push(`Run ${command} <${scope}> -h for ${scope} help.`);
  }
  return sections.join('\n\n');
}

function subcommandHelp(help: Help, name: string | undefined) {
  return name && help.commands && Object.hasOwn(help.commands, name)
    ? help.commands[name]
    : undefined;
}

export function getHelp(args: string[]) {
  let requested = false;
  const positional: string[] = [];
  let unknown: string | undefined;
  for (const [arg] of argumentEntries(args)) {
    if (isHelpFlag(arg)) requested = true;
    else if (!arg.startsWith('-')) positional.push(arg);
    else if (!isOption(arg)) unknown ??= arg;
  }
  const [command, subcommand] = positional;
  if (!requested && command !== 'help') return;
  if (unknown) throw unknownArgument(command, unknown);
  if (!command || command === 'help') {
    if (subcommand) throw new Error('Too many arguments');
    return render(root, []);
  }
  const help = subcommandHelp(root, command);
  if (!help) throw new Error('未知命令，运行 covro --help 查看用法');
  if (positional.length > (command === 'backup' ? 3 : help.commands ? 2 : 1))
    throw new Error('Too many arguments');
  if (!subcommand) return render(help, [command]);
  const child = subcommandHelp(help, subcommand);
  if (!child && command === 'auth') throw new Error(authUsage);
  if (!child) throw new Error(`Unknown command: covro ${command} ${subcommand}`);
  return render(child, [command, subcommand]);
}
