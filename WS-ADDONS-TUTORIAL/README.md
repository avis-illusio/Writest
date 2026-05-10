# Writest 插件 (.wt-addons) 编写进阶教程

Writest 提供了极为灵活的插件机制。通过编写 `.wt-addons` 文件（本质上是 JSON 格式），你可以修改应用程序的界面样式、扩展可用的字体库、增加多语言支持，甚至通过注入 JavaScript 来调用系统 API 创建新窗口或修改数据行为。

---

## 1. 核心数据结构

一个完整且合法的 `.wt-addons` 插件文件包含以下所有可能的字段。**请确保你的文件是严格合法的 JSON 格式（不能有单引号或尾随逗号）**。

```json
{
  "id": "com.author.addon-name",
  "name": "插件显示名称",
  "version": "1.0.0",
  "description": "这是对插件功能的详细描述，会在设置界面的插件卡片中展示。",
  "css": "/* 你的 CSS 代码 */",
  "js": "/* 你的 JS 代码 */",
  "fonts": ["CustomFontName1", "CustomFontName2"],
  "languages": [
    { "code": "en", "label": "English" },
    { "code": "ja", "label": "日本語" }
  ]
}
```

---

## 2. 字段深度解析

### 2.1 基础信息 (必须)
- **`id`**: 插件的唯一标识符。建议使用反向域名命名法以防冲突，如 `com.studio.night-mode`。
- **`name`**: 插件的名称，不要太长。
- **`version`**: 语义化版本号，如 `1.0.1`。

### 2.2 视觉与样式定制 (`css`)
`css` 字段接收一段纯文本的 CSS 样式代码。
它会在插件被**启用**时自动注入到应用全局的 `<style>` 标签中。

**优先级说明：**
应用默认样式 < 插件 `css` 样式 < 用户在“设置-样式”中手写的自定义 CSS。

**常见用途：**
1. **修改主题色**：
   ```css
   body { background-color: #2b2b2b !important; color: #d4d4d4 !important; }
   /* 修改富文本编辑器背景 */
   .tiptap { background-color: #2b2b2b !important; }
   ```
2. **引入在线外部字体**：
   ```css
   @import url('https://fonts.googleapis.com/css2?family=Noto+Serif+SC&display=swap');
   ```
3. **引入本地 Base64 字体**（不依赖网络）：
   ```css
   @font-face {
     font-family: 'MyBase64Font';
     src: url(data:font/woff2;charset=utf-8;base64,d09GMgABAAAA...) format('woff2');
   }
   ```

### 2.3 字体扩展 (`fonts`)
如果你在上面的 `css` 中引入了新字体，你需要在 `fonts` 数组中声明它们。
- **作用**：向数组中填入字体名称后，该名称会**自动注入到设置界面的“字体”下拉选项中**。
- **示例**：
  ```json
  "fonts": ["Noto Serif SC", "MyBase64Font"]
  ```
  *用户选中后，应用会自动为编辑器赋予 `font-family: "Noto Serif SC"` 的样式。*

### 2.4 多语言支持 (`languages`)
- **作用**：向设置界面的“语言”下拉菜单中注入新的语种选项。
- **结构**：接收一个包含 `code` 和 `label` 的对象数组。
  ```json
  "languages": [
    { "code": "ko", "label": "한국어 (插件提供)" }
  ]
  ```
- **注意**：Writest 原生只保留了 `zh-CN`。声明了该字段只是让用户能够选中这个选项，**真正的界面文本替换工作，需要你通过编写 `js` 脚本，监听设置变化或扫描 DOM 来实现文本替换**。

### 2.5 逻辑与行为扩展 (`js`)
`js` 字段是插件生态中最强大的部分，接收一段纯文本的 JavaScript 代码。
- **执行时机**：在插件加载时作为一个立即执行函数 `(function(){ ... })()` 运行在全局上下文中。
- **安全限制**：必须在“开发选项”中开启 **允许插件执行 Javascript**，此代码才会运行。如果不开启 **允许插件访问网络**，系统会尝试拦截 `fetch` 和 `XMLHttpRequest` 以防止数据外发。

---

## 3. WritestAPI 接口参考

为了方便插件与系统核心交互，当 JS 执行时，全局对象上会挂载 `window.WritestAPI`。

### 3.1 获取当前系统配置
```javascript
// 获取所有配置，包括主题、字体、插件列表等
const settings = window.WritestAPI.getSettings();
console.log("当前语言是:", settings.ui.language);
```

### 3.2 保存/覆盖系统配置
可用于实现“点击按钮自动更换全套字体和主题”等快捷功能。
```javascript
const currentSettings = window.WritestAPI.getSettings();

// 修改字号和编辑器字体
currentSettings.ui.fontSize = 18;
currentSettings.ui.editorFont = "MyCustomFont";

// 将修改持久化保存
window.WritestAPI.saveSettings(currentSettings);
```

### 3.3 新建 Tauri 原生窗口 (高阶用法)
你可以利用这个 API 为你的插件创建一个独立的工作面板（如：番茄钟工具、大纲整理工具、数据统计面板）。
```javascript
// openWindow(label: 窗口唯一ID, url: 加载的路由或外部网页, options: Tauri Webview 选项)
window.WritestAPI.openWindow(
  "my-addon-stats-window", 
  "https://example.com/my-stats-tool", // 或者应用内路由
  {
    title: "字数统计助手",
    width: 400,
    height: 500,
    resizable: true,
    alwaysOnTop: true
  }
);
```

---

## 4. 插件开发实战指南

### 步骤 1：搭建骨架
新建一个文件 `my-first-addon.json`（稍后改后缀）。写好基础的 JSON：
```json
{
  "id": "com.me.test",
  "name": "我的测试插件",
  "version": "1.0.0"
}
```

### 步骤 2：单行化你的代码
由于 `.wt-addons` 是 JSON 格式，**不能直接换行写代码**。
如果你的 CSS 或 JS 很长，你有两种做法：
1. 把换行符替换为 `\n`。
2. 使用 JSON 压缩工具（Minifier）将多行代码压成一行字符串。

**错误示范：**
```json
"js": "
  const a = 1;
  console.log(a);
"
```
**正确示范：**
```json
"js": "const a = 1;\nconsole.log(a);"
```

### 步骤 3：导入与调试
1. 将后缀名改为 `.wt-addons`（非强制，JSON 也可直接导入）。
2. 在 Writest 软件中，进入 **设置 -> 插件 -> 导入**。
3. 导入后，点击“启用”。
4. 如果你的插件包含了 JS 逻辑，建议打开浏览器的开发者工具（如果你在 Web 环境运行）或 Tauri 的调试控制台查看 `console.log` 输出的错误信息。如果代码执行失败，插件管理界面可能会弹窗提示解析错误。

---

## 5. 官方多语言插件示例 (`i18n-pack.wt-addons`)

我们在本目录下提供了一个名为 `i18n-pack.wt-addons` 的官方多语言支持包，它演示了如何结合 `languages` 字段和 `js` 字段实现全应用界面的多国语言动态翻译。
你可以直接在设置中导入它，并在“基础”设置中切换语言体验效果。其实现原理是通过 `MutationObserver` 监听 DOM 变化并进行文本替换。
