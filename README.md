# Word 文档预览（docx-preview）

在浏览器里离线预览 `.docx`，尽量贴近 Word / WPS 的原版版面。
纯前端实现：`docx-preview` + `JSZip`，文档只在本机解析，不上传服务器。

**在线预览：<https://lihaosen-222.github.io/docx-preview/>**

## 使用

直接双击打开 `index.html`（`file://` 即可，无需安装、无需联网、无需起服务），或访问上面的在线预览：

- 点击「打开 Word 文件」选择 `.docx`
- 或把文件拖进页面
- 支持缩放（±10%）与「适应宽度」

URL 参数：`?file=path/to/doc.docx` 可直接加载相对路径的文件。

## 相对 docx-preview 默认渲染做的修正

`docx-preview` 输出的是「可阅读」的排版，与 Word 实际排版存在固定偏差。`app.js` 在渲染后按 OOXML 规则做了一轮版式修正：

| 问题 | 处理 |
| --- | --- |
| 文档网格（`docGrid linePitch`）行距 | 把无单位的 `line-height` 倍数换算为 `linePitch` 的整数倍，固定单行段落与空行高度 |
| 浮动图片撑高所在行 | 按 anchor 的 `posOffset` 绝对定位，脱离文档流 |
| 表格列宽 | 按 `tblGrid` 固定列宽；宽于版心的表格居中 |
| 中文字体回退 | 缺省 `eastAsia` 主题字体时回退到宋体，而不是浏览器默认无衬线字体 |
| 全角标点宽度 | 与 Word/WPS 一致：相邻全角标点只压缩前一个的步进；全角标点按约 0.8em |
| 中西文间距 | 汉字与字母/数字之间插入 0.25em 自动间距；CJK 旁的 ASCII 空格按宋体 0.5em 计 |
| 两端对齐 | 接近满行的段落保持整行，必要时做极轻字距收紧 |
| 行尾下划线 | 悬挂空格不画下划线 |
| 合成粗体 | 抵消 Chromium 合成粗体带来的额外字宽（WPS 合成粗体不加宽步进） |

这些规则是在一份由 WPS 保存的销售合同上逐项对齐 WPS 导出 PDF 得出的。

## 目录

- `index.html` / `app.js`：预览器
- `vendor/`：离线可用的 `jszip.min.js`、`docx-preview.min.js`
- `scripts/`：对比验证脚本（可选，需 Node 22）
  - `capture.mjs`：无头 Edge 截取渲染页与布局数据
  - `metrics.mjs`：与基准图计算墨迹 F1、NCC
  - `verify.mjs`：交互（打开、缩放、拖放）端到端验证
  - 其余为分析辅助脚本

## 复现对比（可选）

```bash
npm install
# 把待测文档放到 source/contract.docx，参考 PDF 放到 reference/contract-wps.pdf
node scripts/capture.mjs shots/page.png
node scripts/metrics.mjs shots/page.png
```

`scripts/` 里的路径按上述约定写死，换文档需自行调整。

## 已知限制

- 支持范围受 `docx-preview` 约束：不支持公式（OMML）、图表、SmartArt、复杂文本框。
- 版式修正针对中文公文/合同类文档的常见写法；复杂分栏、多节混排、页眉页脚等场景可能仍需调整。
- 像素级完全一致做不到（字体光栅化、抗锯齿差异）；目标是版式位置一致。
