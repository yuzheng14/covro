import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { confirmCompatibility, controlRuntime, createEmptyThread } from './helpers';

for (const width of [1500, 390]) {
  test(`read newly created Skill Markdown and reject unrelated home files at ${width}px`, async ({
    page,
    request,
  }, info) => {
    await controlRuntime(request, { reset: true });
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.goto('/');
    await confirmCompatibility(page);
    await createEmptyThread(page);
    const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    const { cwd } = await (await request.get('/api/threads/' + id)).json();
    const home = join(dirname(cwd), 'user', '.codex');
    const skill = join(home, 'skills', 'release-notes');
    await mkdir(join(skill, 'references', 'examples'), { recursive: true });
    await mkdir(join(home, 'notes'), { recursive: true });
    await writeFile(join(home, 'notes', 'draft.md'), 'Hidden draft');
    await writeFile(
      join(skill, 'SKILL.md'),
      [
        '# 整理发布说明',
        '将本次发布的改动整理成读者可以直接使用的更新说明。',
        '## 写作步骤',
        '1. 按用户任务归类已合并的改动。\n2. 为每项变化写出操作入口和使用效果。\n3. 单独列出需要迁移的数据和配置。',
        '## 参考文档',
        '[使用说明](references/使用%20说明.md)',
      ].join('\n\n'),
    );
    await writeFile(
      join(skill, 'references', '使用 说明.md'),
      '# 使用说明\n\n输入起止版本和改动列表，按以下顺序生成内容。\n\n| 章节 | 内容 |\n| --- | --- |\n| 新功能 | 使用场景与入口 |\n| 修复 | 影响范围与结果 |\n\n[查看格式示例](examples/style.markdown)',
    );
    await writeFile(
      join(skill, 'references', 'examples', 'style.markdown'),
      '# 格式示例\n\n在会话旁阅读文档。',
    );
    await page
      .getByRole('textbox', { name: '任务内容', exact: true })
      .fill('帮我创建整理发布说明的 Skill，并附上使用示例。');
    await page.getByRole('button', { name: '发送任务', exact: true }).click();
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    if (width === 390) await page.setViewportSize({ width, height: 844 });
    const panel = page.getByRole('dialog', { name: 'Markdown 文件预览' });
    const shot = async (state: string) => {
      await page.mouse.move(0, 0);
      await expect(page.locator('.file-path-popover')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const path = info.outputPath(`skill-${width}-${state}.png`);
      await page.screenshot({ path, animations: 'disabled' });
      await info.attach(state, { path, contentType: 'image/png' });
    };
    await page.getByRole('link', { name: 'SKILL.md' }).click();
    await expect(panel.getByRole('heading', { name: '整理发布说明' })).toBeVisible();
    await shot('manifest');
    await panel.getByRole('link', { name: '使用说明' }).click();
    await expect(panel.locator('table')).toContainText('使用场景与入口');
    await shot('reference');
    await panel.getByRole('button', { name: '原文', exact: true }).click();
    await expect(panel.getByLabel('Markdown 原文')).toContainText('examples/style.markdown');
    await shot('source');
    await panel.getByRole('button', { name: '预览', exact: true }).click();
    await panel.getByRole('link', { name: '查看格式示例' }).click();
    await expect(panel.getByRole('heading', { name: '格式示例' })).toBeVisible();
    await panel.getByRole('button', { name: '关闭文件预览' }).click();
    await page.getByRole('link', { name: '内部草稿' }).click();
    await expect(panel.getByRole('alert')).toContainText('只能预览授权目录');
    await expect(panel.locator('.file-preview-path')).toContainText('~/.codex/notes/draft.md');
    await shot('denied');
    await panel.locator('.file-preview-path button').click();
    await expect(page.getByRole('button', { name: '复制路径' })).toBeVisible();
  });
}
