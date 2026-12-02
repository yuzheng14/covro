import { getHelp } from './help.js';

export async function main(args = process.argv.slice(2)) {
  const help = getHelp(args);
  if (help !== undefined) {
    console.log(help);
    return;
  }
  const { runCommand } = await import('./main.js');
  await runCommand(args);
}
