<div align="center">

<img src="extension/icons/128.png" width="96" alt="LoopSub icon">

# LoopSub 回声字幕

**看视频学英语：双语字幕 · 点词理解 · 本集词表 · 间隔复习，一个插件闭环。**

面向中文英语学习者的 Chrome 浏览器插件，嵌入 YouTube 视频页，
把「看视频 → 发现生词 → 语境理解 → 收藏原句 → 间隔复习 → 回跳原片段验证」做成完整学习闭环。

![version](https://img.shields.io/badge/version-0.4.6-blue)
![platform](https://img.shields.io/badge/platform-Chrome%20%7C%20YouTube-red)
![license](https://img.shields.io/badge/license-MIT-green)
![local-first](https://img.shields.io/badge/data-local--first-orange)

</div>

## 界面预览

![LoopSub 真实使用截图](docs/images/screenshot.png)

> 真实使用截图：右侧本集词表以渐变浮层呈现（约占画面 2/3 高），单词、经典句混排，
> 播到哪一条唯一强高亮（visualize 正在播）；底部双语字幕，工具栏每个按钮标注快捷键。

## 为什么做这个

拆解 Language Reactor、Trancy、Migaku、沉浸式翻译后发现一个空位：
标杆产品把存词与复习放在付费墙后，中文用户最熟的翻译插件只解决「看懂」不解决「学会」。
LoopSub 的定位是 **中文用户 + 学习闭环免费完整 + 操作极简**。

## 功能

### 字幕模式（快捷键切换，不与 YouTube 冲突）
- `Z` 无字幕（纯听力）· `X` 英文 · `V` 中英双语 · `B` 模糊中文（悬停显示）
- `A/S/D` 上一句 / 重播本句 / 下一句 · `Q` 每句自动暂停 · `R` 收藏整句（自动跨字幕拼完整句）
- `H` 遮原字幕：可拖拽缩放的磨砂条，盖住视频烧录的硬字幕
- 工具栏可拖动、位置记忆；每个按钮标注快捷键

### 点词与 AI 语境释义
- 点击字幕中任意单词：音标、中文释义、发音、考试标签（四级/六级/考研/雅思/托福/GRE）
- AI 语境义：该词在本句中的意思、固定搭配、新例句、易错点（结构化 Prompt + JSON 解析容错 + 缓存）
- 三级降级：用户自带 Key（DeepSeek / 通义 / OpenAI / Ollama，BYOK）→ Chrome 内置 AI（Gemini Nano，免费本地）→ 离线词典（ECDICT 14,190 词）
- 已加入单词本的词在字幕中高亮（含词形变化，如收藏 go，went 也亮）

### 本集词表（`P` 开关）
- 整集字幕一次算清：单词 / 短语 / 经典句按出现顺序混排滚动，当前条目唯一强高亮
- 选词口径：词形归一 + 雅思/托福标签 + 词频分级（常用 5,000 词过滤），简单词不进表
- 短语：内置 351 条考试短语表命中 + 本集高频搭配挖掘
- 经典句：376 条习语/谚语词典直达（短金句不漏）+ 规则打分长句 + AI 精选（附理由）
- 每条显示出现次数、进度圆点、还剩几次；点行跳到下一次出现，`＋` 直接入单词本

### 单词本与复习闭环
- 词形归一去重、同词例句合并；句子收藏自动拼句
- 遗忘曲线间隔重复：1→2→4→7→15→30→60→120 天，原句挖空题型
- 到期角标 + 每日通知；导出 CSV / Anki；一键跳回原视频片段验证
- 数据全部存本地（chrome.storage.local），无账号、无自有服务器

### 稳定性与性能
- 中文翻译四级通道：YouTube 中文轨 → 双翻译接口 → 备用接口，带熔断与自动重试
- 播放窗口优先翻译 + 持久缓存，中文不排队等整集
- 匹配算法首词索引、增量 DOM 更新、无背景模糊：2000 条字幕习语匹配 372ms → 51ms

## 安装（开发者模式）

1. 下载本仓库（Code → Download ZIP）并解压
2. 打开 `chrome://extensions`，开启右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择仓库里的 `extension/` 文件夹
4. 打开任意带英文字幕的 YouTube 视频并开启 CC，LoopSub 自动加载

升级：新代码覆盖原文件夹 → `chrome://extensions` 点 LoopSub 刷新 → 刷新视频页（单词本数据不丢）。

## AI 语境释义配置（可选）

插件图标右键 → 选项，填入任意 OpenAI 兼容接口的 Key（推荐 DeepSeek，便宜且国内直连）。
Key 只存本地浏览器，只发往你配置的接口。不配置时自动用 Chrome 内置 AI 或离线词典。
`server/` 目录提供可选的 Cloudflare Workers 代理模板（令牌鉴权 + 每日限额），适合分发给他人使用。

## 技术结构

```
extension/
  content/hook.js      页面内拦截 timedtext 字幕轨（含中文自动翻译轨）
  content/content.js   字幕层、工具栏、词表、点词卡、遮罩
  background.js        翻译通道、词典查询、AI 调用、复习调度
  shared.js            纯函数核心：拼句、选词、短语/习语匹配、间隔重复
  data/                离线词典、词形表、短语表、习语表、常用词表
server/                Cloudflare Workers 代理模板（可选）
test/                  单元测试 + DOM 集成测试（node test/test.js）
```

## 已知限制

- 目前仅支持 YouTube 且需英文字幕轨；B 站 / Netflix 适配中
- 烧录进画面的硬字幕无法消除，只能用遮罩盖住
- 短语表（351）与习语表（376）为手工整理，覆盖有限，欢迎 PR 扩充

## 致谢

离线词典数据来自开源项目 [ECDICT](https://github.com/skywind3000/ECDICT)（MIT）。
架构参考了 DualCue、SceneLingo 等开源字幕项目。

## License

[MIT](LICENSE)
