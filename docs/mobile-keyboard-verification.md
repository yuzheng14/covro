# Android Edge 消息输入区核验

[问题 #648](https://github.com/yuzheng14/covro/issues/648) 跟踪键盘展开后的输入框留白。[Android Edge 竖屏真机对照](https://github.com/yuzheng14/covro/issues/648#issuecomment-8061012373)中，只有地址栏时，独立测试页的框底到浏览器栏距离从约 94 缩至 34 CSS px。导航工具栏显隐时，地址栏位置相差约 52 CSS px，键盘矩形却可能保持不变。验收实际会话时分开记录这两种状态，不能据此给所有设备加固定偏移。

## 在授权测试机上复验

使用隔离的测试实例、合成对话和测试输入法词库。记录设备型号、Android 与 Edge 完整版本、输入法与候选栏、系统导航方式、显示缩放、浏览器栏位置和页面缩放。屏幕截图保留输入框下沿、工具按钮、浏览器栏和键盘上沿，遮盖地址、通知和私人候选词。

1. 用基线和候选构建准备两个隔离页面，分别重新加载。A 使用原有的宽度与缩放声明，B 使用增加了 `interactive-widget=resizes-content` 的候选构建。记录浏览器实际采用的缩放行为。键盘让整页收缩且没有额外平移时，B 的最小底距为 4 CSS px。只有可视区收缩或仍有平移时保留 12 CSS px。两种状态都应保留未被键盘覆盖的底部安全区。
2. 在相同方向、浏览器栏和输入法状态下打开长回复，滚到中间并记下首个可见段落。先记录键盘收起时的截图和读数，再点输入框，待键盘与候选栏稳定后重复记录。关闭再展开三次，记录是否跳动，必要时保留脱敏录屏。
3. 输入两行中文，核对候选确认、Enter 换行和组字时点发送均未误发。反向选择一段文字，展开和收起浏览器栏，检查选区、草稿和阅读位置。分别点按模型和附件入口并取消。结束组字后仅点一次发送，核实只新增一条消息。
4. 分开记录两种横屏顺序。先收键盘再旋转、重新打开键盘，然后试键盘保持展开直接旋转。每次都核对输入框和整行控件是否完全可见并可点，回到竖屏收起键盘后复查安全区、段落和选区。记录兼容性提示、审批卡等额外占高的内容。
5. 对 B 重复同一组操作。若小间距仅在一个浏览器出现，补测同机 Android Chrome。变更候选方案还需检查 iOS Safari、桌面 Enter 发送和 Shift+Enter 换行。

## 记录网页范围内的读数

在已有授权的调试环境中，保持页面焦点不变，按每个稳定状态采样。下面的表达式只读取几何、焦点及选区索引。若无法取得读数，保留系统截图并将相应字段标为未知。

```js
(() => {
  const v = window.visualViewport;
  const box = document.querySelector('.composer-box');
  const region = document.querySelector('.composer-region');
  const input = box?.querySelector('textarea');
  if (!v || !box || !region || !input) return null;
  const bottom = box.getBoundingClientRect().bottom;
  return {
    viewport: document.querySelector('meta[name=viewport]')?.content,
    layout: [document.documentElement.clientWidth, document.documentElement.clientHeight],
    innerHeight: window.innerHeight,
    visualHeight: v.height,
    offsetTop: v.offsetTop,
    scale: v.scale,
    dpr: window.devicePixelRatio,
    mode: document.querySelector('.app-shell')?.dataset.mobileInputViewport ?? null,
    boxBottom: bottom,
    pageGap: v.offsetTop + v.height - bottom,
    paddingBottom: getComputedStyle(region).paddingBottom,
    sendBottom: box.querySelector('.composer-submit button')?.getBoundingClientRect().bottom,
    focused: document.activeElement === input,
    selection: [input.selectionStart, input.selectionEnd, input.selectionDirection],
    scrollTop: document.querySelector('.conversation-scroll')?.scrollTop,
  };
})();
```

每行记录构建、A/B、方向、键盘与浏览器栏状态、截图编号、上述读数、控件命中和是否误发送。以 CSS px 比较同一状态。页面缩放或方向改变时还要核对可见段落，换行可能改变滚动值。

- `layout` 高度保持而 `visualHeight` 变小，表示只有可视区缩小。两者一起缩小且仍有偏移或高度差时，同时检查布局与可视区。
- `pageGap` 是输入框到可视区底边的网页距离。与 `paddingBottom` 一同偏大时检查安全区是否重复计算。负数表示外框超出可视区。若网页距离很小而截图仍有明显留白，单独标出浏览器栏、候选栏和系统区域。不能直接用截图像素推算 CSS px 或厘米。
- 只有同机同条件的前后截图与读数才能说明网页调整是否改善真机体验。若仍缺设备或证据，保留 #648。

## 待复核的短横屏场景

在 Chromium 触控模拟中，显示兼容性与模拟模式两条提示，保持两行草稿和输入焦点。从 390 × 844 缩到 390 × 525，再直接切到 844 × 240，不经过完整横屏高度。调整短横屏布局前，一秒后发送按钮下沿仍位于约 248 CSS px，悬浮提示词挡住了首行草稿。调整后，两种 viewport 声明下按钮下沿均在约 222–224 CSS px，输入区可独立滚动。若先经过 844 × 390 再缩到 844 × 240，前后均约为 217 CSS px。

真机需记录旋转时的中间尺寸和提示条状态，分开判断裁切与竖屏留白。直接旋转后，先检查未滚动时编辑区和按钮上下沿能否点按，再将输入区滚到底并返回顶部，检查悬浮提示是否遮住草稿。

## 无设备回归

构建项目后，使用项目已有的 Playwright 在隔离环境运行 `tests/e2e/mobile-composer.spec.ts`。其中 `rotating directly into a short layout` 检查直接旋转后的可见范围和触控命中。`changing resize modes during composition` 将可视区先缩小并平移，随后缩小整页，最后按相反顺序恢复，检查控件、草稿、选区和阅读位置。Chromium 用模拟安全区，WebKit 可运行不依赖 CDP 的子集。强制传入同一组尺寸只能核对页面布局，无法判断 Android Edge 收到键盘事件时会采用哪种尺寸。
