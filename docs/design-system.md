# 界面设计与评审

新增界面先找 [已有控件](../src/web/components/ui/)。指令设置、团队管理和组队进度按控件接入。旧页面只迁移本次改动的区域。主题和共享样式由 [styles.css](../src/web/styles.css) 统一加载，页面无需再次导入。

## 选择 Token

[tokens.css](../src/web/components/ui/tokens.css) 集中定义基础值和用途。先按用途选，布局缺少合适的用途时再用基础值。只有跨组件复用的约定才进入这里。页面专用变量带上功能前缀，例如 `--instruction-panel-width`。修改共享值时列出受影响的控件，检查两种主题下的现有使用处。

| 场景       | Token 与规则                                                                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 背景与边界 | `--surface`、`--surface-muted`、`--surface-hover`，分隔线用 `--border`，表单边界用 `--control-border`。标准边框 `--border-width` 为 1px。                                                                                           |
| 文字层级   | 标题用 `--font-title` 16px、`--weight-title`。正文用 `--font-body` 14px、`--text`。标签和说明用 `--font-label` 13px、`--text-secondary`。次要计数用 `--font-caption` 12px。行高用 `--line-body` 1.5 或短标签的 `--line-tight` 1.4。 |
| 状态       | 主操作搭配 `--primary` 和 `--on-primary`。强调、注意、失败分别用 `--accent`、`--warning`、`--destructive`，需要底色时配同名 `-soft`。同时显示文字或图标。                                                                           |
| 间距与圆角 | `--space-N` 的 N 是 CSS 像素，可选 2、4、6、8、10、12、14、16、20、24、32。圆角 `--radius-sm/md/lg/xl` 依次为 6、8、12、16px。控件优先用 `--control-gap` 和 `--control-radius`。                                                    |
| 交互       | `--focus-ring` 提供 2px 键盘焦点环。`--shadow-popover` 用于浮层。普通过渡用 `--motion-control`，默认 150ms，减少动态效果时为 0s。加载动画只在允许动效时播放。                                                                       |

沿用 [主题偏好](../src/web/lib/theme.ts) 和 `light-dark()`，浅色值在前，深色值在后。跟随系统时也检查手动切换。保持原生表单、Radix 门户与所在界面同色。新增控件不直接引用深色调色板。

桌面上 `--control-height` 为 38px，`--control-height-sm` 为 32px，`--control-font` 为 14px。在粗指针设备或视口宽度不超过 600px 时，高度下限均为 44px，输入与选择文字为 16px。图标使用 `--control-icon` 16px，居中且不收缩。图标按钮需要本地化的可访问名称。

## 复用控件

[controls.css](../src/web/components/ui/controls.css) 按类名启用。保留原组件的键盘、焦点和弹层行为。

- 使用现有 `Button` 并加 `ui-button`。主操作、次操作、弱操作和危险操作沿用默认、`secondary`、`ghost`、`destructive`。提交中保持按钮文案，配对设置 `disabled` 与 `aria-busy`，处理函数也要防止重复提交。需要播报进度时在按钮外用一处 `role="status"`。
- `ui-field` 组合标签、`ui-input` 和一处 `ui-error`。原生文本输入、文本域和选择框都可用 `ui-input`。使用 Radix 时给 `SelectTrigger` 加 `ui-input`，给独立渲染的 `SelectContent` 加 `ui-popover`。选项显示完整文案，触发器可省略长文案。浮层的位置与关闭逻辑由宿主负责。
- `ui-row` 让前面的文字换行、末尾保留操作位。整行可点击时用原生按钮，有独立子操作时用普通容器。`ui-actions` 允许一组按钮在窄屏换行。
- 输入错误通过 `aria-invalid` 和 `aria-describedby` 关联具体字段。请求失败保留草稿和重试入口。同一原因只在最近的可处理位置显示一次，避免同时发出表单和全局告警。

```tsx
<section className="ui-card">
  <div className="ui-row">
    <strong>{title}</strong>
    <Button className="ui-button" variant="ghost" size="sm" onClick={reload} disabled={saving}>
      {t('common:reload')}
    </Button>
  </div>
  <div className="ui-field">
    <label htmlFor={fieldId}>{label}</label>
    <textarea
      className="ui-input"
      id={fieldId}
      aria-invalid={!!error}
      aria-describedby={error ? errorId : undefined}
      disabled={saving}
      value={draft}
      onChange={(event) => edit(event.target.value)}
    />
    {error && (
      <div className="ui-error" role="alert" id={errorId}>
        {error}
      </div>
    )}
  </div>
  <div className="ui-actions">
    <Button className="ui-button" disabled={saving} aria-busy={saving} onClick={save}>
      {t('teams:save')}
    </Button>
  </div>
</section>
```

## Teams 任务卡的等距与同心圆角

`ui-card` 使用单列网格。四边内距和相邻行间隙均为 `--card-inset`。从卡片外沿到贴边行外沿的距离等于边框厚度加内距。行外圆角取 `max(0px, 外圆角 - 边框厚度 - 内距)`。默认外圆角 16px、边框 1px、内距 6px，因此四边距离 7px、内圆角 9px。边框变为 2px、内距变为 8px 时，内圆角随之变为 6px。结果为零时退化为直角。

卡片自身计算 `--card-inner-radius`，直接子级 `ui-row` 自动使用。自定义成果行可参照 [任务卡](../src/web/teams/board-views.css)。修改卡片上的变量，避免单独覆盖 padding 或只改某个角。深层按钮有自己的内距，沿用控件圆角。

```css
.results.ui-card {
  --card-inset: var(--space-8);
}
.results > .result-line {
  background: var(--surface-muted);
  border-radius: var(--card-inner-radius);
}
```

## 增量检查与人工评审

```sh
node --import tsx scripts/check-ui-styles.ts
node --import tsx scripts/check-ui-styles.ts "$(git merge-base HEAD origin/main)"
pnpm exec vitest run --maxWorkers=1 tests/integration/ui-styles.test.ts
pnpm build
pnpm exec playwright test --workers=1 tests/e2e/team-board.spec.ts tests/e2e/ui-controls.spec.ts
```

第一条对比 HEAD，包含暂存、未暂存和新建文件。第二条检查整个分支，在 Stack 中将 `origin/main` 替换为上一层分支。CI 的 `quality` 比较 PR 合并结果与本层 base，推送时比较推送前后的提交，手动运行时比较最后一个提交。

[检查脚本](../scripts/check-ui-styles.ts) 用 PostCSS 解析 `src/web/**/*.css`，只检查与新增行相交的完整声明。新增文件按整份检查。只更名的已跟踪文件跳过，更名同时改动内容时按新文件检查。它报告十六进制和函数颜色、单独使用的命名颜色、字号与行高、间距、圆角、边框、阴影中的固定值、非零动效时长及共享命名空间中的未知引用，也会检查 `var()` 的回退值。Token 文件中的自定义属性可定义基础值。保留零、百分比、视口单位、媒体条件与页面布局宽高。内联样式、复杂简写、实际对比度和文案含义需人工复核。

- [ ] 先看共享值和控件，确认只迁移目标区域，例外有明确用途。核对卡片四边、内外圆角、相邻行和图标位置。
- [ ] 在桌面与手机分别核对浅色和深色，覆盖简中、英、日、韩长文案及 320px 窄屏。文字换行，操作可见，页面无横向溢出。
- [ ] 用 Tab、Shift+Tab、方向键、Enter 和 Escape 检查可见焦点、菜单选项及关闭后的焦点归位。检查触控范围及减少动态效果。
- [ ] 对照正常、禁用、加载、失败与恢复。操作不跳位，不重复提交，同一错误只播报一次。
- [ ] 在本层 PR 评论上传真实页面的桌面和手机截图，标明主题、语言、状态和变化。已有页面提供前后对照，检查图片可见且不含私人信息。

布局回归由 [Teams 看板测试](../tests/e2e/team-board.spec.ts) 和 [共享控件测试](../tests/e2e/ui-controls.spec.ts) 进入现有 E2E 分片。新页面在自己的测试里补充关键操作位置与溢出断言。
