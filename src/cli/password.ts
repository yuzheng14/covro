import { createInterface } from 'node:readline/promises';
import { AppError } from '../shared/errors.js';

export type PasswordInput = NodeJS.ReadableStream & {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode(mode: boolean): unknown;
};

export async function readPassword(input: PasswordInput, write: (text: string) => void) {
  const wasRaw = input.isRaw;
  // No readline output stream: even paste, redraw and editing can only print masks.
  const lines = createInterface({ input, terminal: true, historySize: 0, crlfDelay: Infinity });
  let first: string | undefined;
  let masks = 0;
  const mask = () => {
    const length = Array.from(lines.line).length;
    if (length > masks) write('*'.repeat(length - masks));
    else if (length < masks) write('\b \b'.repeat(masks - length));
    masks = length;
  };
  const cancel = () => lines.close();
  try {
    if (!input.isRaw) throw new AppError('TTY_REQUIRED', '无法隐藏密码输入。');
    return await new Promise<string>((resolve, reject) => {
      // An incomplete line on EOF must never count as confirmation.
      input.prependOnceListener('end', cancel);
      input.once('close', cancel);
      input.on('keypress', mask);
      lines.once('error', reject);
      lines.once('SIGTSTP', cancel);
      lines.once('close', () => reject(new AppError('AUTH_CANCELLED', '已取消密码设置。')));
      lines.on('line', (line) => {
        masks = 0;
        if (first === undefined) {
          first = line;
          write('\n确认新密码：');
        } else if (line !== first) {
          reject(new AppError('PASSWORD_MISMATCH', '两次输入的密码不一致。'));
        } else resolve(first);
      });
      write('新密码（15–256 个字符）：');
    });
  } finally {
    input.removeListener('end', cancel);
    input.removeListener('close', cancel);
    input.removeListener('keypress', mask);
    lines.close();
    if (wasRaw) input.setRawMode(true);
    write('\n');
  }
}
