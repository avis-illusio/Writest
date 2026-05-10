"use client";

import { useEffect, useState, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { Minus, Square, X, Settings2, Type, Puzzle, Terminal, Palette, Upload, Trash2, Check, AlertTriangle, Maximize2 } from "lucide-react";
import { getSettings, saveSettings, AppSettings, Addon } from "@/lib/storage";

export default function SettingsPage() {
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [activeTab, setActiveTab] = useState<string>('basic');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let unlisten: () => void;

    const init = async () => {
      if (typeof window !== 'undefined' && (window as any).__TAURI__) {
        try {
          const currentWindow = getCurrentWindow();
          setIsWindowMaximized(await currentWindow.isMaximized());
        } catch (e) {
          console.error("Failed to check window state:", e);
        }
      }
      const loadedSettings = await getSettings();
      setSettings(loadedSettings);
      
      // Listen for settings changes from other windows or components
      if (typeof window !== 'undefined' && (window as any).__TAURI__) {
        import('@tauri-apps/api/event').then(({ listen }) => {
          listen('settings-updated', async () => {
            const newSettings = await getSettings();
            setSettings(newSettings);
          }).then(fn => { unlisten = fn; });
        }).catch(console.error);
      }
    };
    init();

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const updateSetting = async (category: keyof AppSettings, key: string, value: any) => {
    if (!settings) return;
    const newSettings = { ...settings };
    if (!newSettings[category]) {
      (newSettings as any)[category] = {};
    }
    (newSettings as any)[category][key] = value;
    
    // Save to backend storage which will emit 'settings-updated' event
    await saveSettings(newSettings);
    // Also update local state to reflect UI changes immediately
    setSettings(newSettings);
  };

  const toggleAddon = async (addonId: string, enabled: boolean) => {
    if (!settings || !settings.addons) return;
    const newAddons = settings.addons.map(a => a.id === addonId ? { ...a, enabled } : a);
    const newSettings = { ...settings, addons: newAddons };
    setSettings(newSettings);
    await saveSettings(newSettings);
  };

  const removeAddon = async (addonId: string) => {
    if (!settings || !settings.addons) return;
    const newAddons = settings.addons.filter(a => a.id !== addonId);
    const newSettings = { ...settings, addons: newAddons };
    setSettings(newSettings);
    await saveSettings(newSettings);
  };

  const handleAddonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      let addonData: Addon;
      try {
        addonData = JSON.parse(text);
      } catch (err) {
        alert("插件解析失败，不是合法的JSON格式！");
        return;
      }

      if (!addonData.id || !addonData.name) {
        alert("无效的插件：缺失 id 或 name。");
        return;
      }

      const currentAddons = settings?.addons || [];
      if (currentAddons.find(a => a.id === addonData.id)) {
        alert("插件已存在！");
        return;
      }

      addonData.enabled = false; // default disabled
      const newSettings = { ...settings!, addons: [...currentAddons, addonData] };
      setSettings(newSettings);
      await saveSettings(newSettings);
      
    } catch (err: any) {
      alert(`导入插件失败: ${err.message}`);
    }
    
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const minimizeWindow = async () => {
    if (typeof window !== 'undefined' && (window as any).__TAURI__) {
      try {
        await getCurrentWindow().minimize();
      } catch (e) {
        console.error(e);
      }
    }
  };

  const maximizeWindow = async () => {
    if (typeof window !== 'undefined' && (window as any).__TAURI__) {
      try {
        const currentWindow = getCurrentWindow();
        await currentWindow.toggleMaximize();
        setIsWindowMaximized(await currentWindow.isMaximized());
      } catch (e) {
        console.error(e);
      }
    }
  };

  const closeWindow = async () => {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      // First hide it to make it disappear instantly
      await win.hide();
      // Then close it to free resources
      await win.close();
    } catch (e) {
      console.error(e);
      window.close();
    }
  };

  const handleDragStart = async () => {
    if (typeof window !== 'undefined' && (window as any).__TAURI__) {
      await getCurrentWindow().startDragging();
    }
  };

  const TABS = [
    { id: 'basic', label: '基础', icon: <Settings2 size={16} /> },
    { id: 'font', label: '字体', icon: <Type size={16} /> },
    { id: 'addons', label: '插件', icon: <Puzzle size={16} /> },
    { id: 'dev', label: '开发', icon: <Terminal size={16} /> },
    { id: 'style', label: '样式', icon: <Palette size={16} /> },
  ];

  if (!settings) return null;

  // Collect available fonts
  const builtinFonts = [
    { value: 'var(--font-lxgw), sans-serif', label: '霞鹜文楷 (内置)' },
    { value: '"Microsoft YaHei", sans-serif', label: '微软雅黑' },
    { value: 'SimSun, serif', label: '宋体' },
    { value: 'SimHei, sans-serif', label: '黑体' },
    { value: 'KaiTi, serif', label: '楷体' },
    { value: 'Arial, sans-serif', label: 'Arial' },
    { value: '"Times New Roman", serif', label: 'Times New Roman' },
    { value: 'Consolas, monospace', label: 'Consolas' },
    { value: '"Courier New", monospace', label: 'Courier New' },
  ];

  const addonFonts = (settings.addons || [])
    .filter(a => a.enabled && a.fonts)
    .flatMap(a => a.fonts!.map(f => ({ value: `"${f}", sans-serif`, label: `${f} (插件: ${a.name})` })));

  const availableFonts = [...builtinFonts, ...addonFonts];

  // Collect available languages
  const builtinLanguages = [{ value: 'zh-CN', label: '简体中文' }];
  const addonLanguages = (settings.addons || [])
    .filter(a => a.enabled && a.languages)
    .flatMap(a => a.languages!.map(l => ({ value: l.code, label: `${l.label}` }))); // removed suffix to make it look native
  
  // Deduplicate languages by code
  const uniqueLanguages = new Map();
  [...builtinLanguages, ...addonLanguages].forEach(l => {
    if (!uniqueLanguages.has(l.value)) {
      uniqueLanguages.set(l.value, l);
    }
  });
  const availableLanguages = Array.from(uniqueLanguages.values());

  return (
    <div className="flex flex-col h-screen bg-[#f5f5f5] dark:bg-[#1a1a1a] text-gray-900 dark:text-gray-100 font-sans select-none overflow-hidden rounded-lg">
      {/* Title Bar */}
      <div 
        className="relative h-12 flex items-center justify-between px-4 bg-white dark:bg-[#252525] border-b border-gray-200 dark:border-gray-800 flex-shrink-0 z-10"
      >
        <div 
          data-tauri-drag-region
          onPointerDown={handleDragStart}
          className="absolute inset-0 z-0 cursor-default" 
        />
        <div 
          className="pointer-events-none font-bold text-sm relative z-10 main-title-fix"
        >
          设置
        </div>
        <div className="flex items-center space-x-1 relative z-10">
          <button onPointerDown={(e) => e.stopPropagation()} onClick={minimizeWindow} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-md transition-colors"><Minus size={14} /></button>
          <button onPointerDown={(e) => e.stopPropagation()} onClick={maximizeWindow} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-md transition-colors"><Square size={12} /></button>
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={closeWindow}
            className="p-2 text-gray-500 hover:bg-red-500 hover:text-white dark:hover:bg-red-600 rounded-md transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Left Sidebar Tabs */}
        <div className="w-48 bg-gray-50 dark:bg-[#1e1e1e] border-r border-gray-200 dark:border-gray-800 flex flex-col py-4 overflow-y-auto custom-sidebar-scrollbar">
          {TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center px-6 py-3 text-sm font-medium transition-colors ${
                activeTab === tab.id 
                  ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 border-r-2 border-blue-600 dark:border-blue-400' 
                  : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              <span className="mr-3">{tab.icon}</span>
              {tab.label}
            </button>
          ))}
        </div>

        {/* Right Content Area */}
        <div className="flex-1 overflow-y-auto p-8 custom-sidebar-scrollbar bg-white dark:bg-[#1a1a1a]">
          <div className="max-w-2xl">
            {activeTab === 'basic' && (
              <div className="space-y-6">
                <h2 className="text-xl font-bold mb-6">基础设置</h2>
                
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-medium">语言 (Language)</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">选择界面的显示语言</p>
                    </div>
                    <select 
                      value={settings.ui?.language || 'zh-CN'} 
                      onChange={e => updateSetting('ui', 'language', e.target.value)}
                      className="bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {availableLanguages.map(l => (
                        <option key={l.value} value={l.value}>{l.label}</option>
                      ))}
                    </select>
                  </div>
                  
                  <div className="flex items-center justify-between pt-4 border-t border-gray-100 dark:border-gray-800">
                    <div>
                      <h3 className="font-medium">字号 (Font Size)</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">调整界面和编辑器的基础字号</p>
                    </div>
                    <div className="flex items-center space-x-3">
                      <input 
                        type="range" min="12" max="24" step="1" 
                        value={settings.ui?.fontSize || 15}
                        onChange={e => updateSetting('ui', 'fontSize', parseInt(e.target.value))}
                        className="w-32"
                      />
                      <span className="text-sm w-8 text-right">{settings.ui?.fontSize || 15}px</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-gray-100 dark:border-gray-800">
                    <div>
                      <h3 className="font-medium">字重 (Font Weight)</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">调整正文的字体粗细</p>
                    </div>
                    <select 
                      value={settings.ui?.fontWeight || 'normal'} 
                      onChange={e => updateSetting('ui', 'fontWeight', e.target.value)}
                      className="bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="light">细 (Light)</option>
                      <option value="normal">正常 (Normal)</option>
                      <option value="medium">中等 (Medium)</option>
                      <option value="bold">粗 (Bold)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'font' && (
              <div className="space-y-6">
                <h2 className="text-xl font-bold mb-6">字体设置</h2>
                
                <div className="space-y-4">
                  {[
                    { key: 'bookTitleFont', label: '书名字体', desc: '首页书架上的书名字体' },
                    { key: 'editorFont', label: '编辑器字体', desc: '富文本编辑器正文字体' },
                    { key: 'sourceCodeFont', label: '源代码模式字体', desc: 'Markdown 源代码编辑模式的字体' },
                    { key: 'chapterNameFont', label: '章节名称字体', desc: '左侧目录树的章节字体' },
                  ].map(item => (
                    <div key={item.key} className="flex items-center justify-between py-2">
                      <div>
                        <h3 className="font-medium">{item.label}</h3>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{item.desc}</p>
                      </div>
                      <select 
                        value={(settings.ui as any)?.[item.key] || 'var(--font-lxgw), sans-serif'} 
                        onChange={e => updateSetting('ui', item.key, e.target.value)}
                        className="bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-48 truncate"
                      >
                        {availableFonts.map(f => (
                          <option key={f.value} value={f.value}>{f.label}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'addons' && (
              <div className="space-y-6">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-xl font-bold">插件管理</h2>
                  <button 
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center px-3 py-1.5 bg-blue-500 text-white text-sm font-medium rounded-md hover:bg-blue-600 transition-colors"
                  >
                    <Upload size={14} className="mr-1.5" />
                    导入 .wt-addons
                  </button>
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    accept=".wt-addons,.json" 
                    className="hidden" 
                    onChange={handleAddonUpload}
                  />
                </div>
                
                <div className="space-y-3">
                  {!settings.addons || settings.addons.length === 0 ? (
                    <div className="text-center py-12 bg-gray-50 dark:bg-[#252525] rounded-lg border border-dashed border-gray-200 dark:border-gray-700">
                      <Puzzle size={32} className="mx-auto text-gray-400 mb-3" />
                      <p className="text-gray-500 dark:text-gray-400">暂无已安装的插件</p>
                    </div>
                  ) : (
                    settings.addons.map(addon => (
                      <div key={addon.id} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-[#252525] rounded-lg border border-gray-200 dark:border-gray-700">
                        <div>
                          <div className="flex items-center">
                            <h3 className="font-bold text-gray-900 dark:text-gray-100">{addon.name}</h3>
                            <span className="ml-2 text-xs px-1.5 py-0.5 bg-gray-200 dark:bg-gray-700 rounded text-gray-600 dark:text-gray-300">v{addon.version}</span>
                            {addon.enabled && <span className="ml-2 flex items-center text-xs text-green-600 dark:text-green-400"><Check size={12} className="mr-0.5" />已启用</span>}
                          </div>
                          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{addon.description || '无描述'}</p>
                        </div>
                        <div className="flex items-center space-x-2">
                          <button 
                            onClick={() => toggleAddon(addon.id, !addon.enabled)}
                            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${addon.enabled ? 'bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600' : 'bg-green-500 text-white hover:bg-green-600'}`}
                          >
                            {addon.enabled ? '禁用' : '启用'}
                          </button>
                          <button 
                            onClick={() => {
                              if (confirm(`确定要卸载插件 "${addon.name}" 吗？`)) removeAddon(addon.id);
                            }}
                            className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-md transition-colors"
                            title="卸载插件"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'dev' && (
              <div className="space-y-6">
                <h2 className="text-xl font-bold mb-6 flex items-center">
                  开发者选项 
                  <AlertTriangle size={18} className="ml-2 text-yellow-500" />
                </h2>
                
                <div className="bg-yellow-50 dark:bg-yellow-500/10 border border-yellow-200 dark:border-yellow-500/20 p-4 rounded-lg mb-6">
                  <p className="text-sm text-yellow-800 dark:text-yellow-200">
                    警告：开启以下选项可能带来安全风险。除非您明确信任所安装的插件，否则请保持关闭状态。
                  </p>
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between py-2">
                    <div>
                      <h3 className="font-medium">允许插件执行 Javascript</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">启用后，插件将能够在应用中运行代码并新增功能。</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer" 
                        checked={settings.dev?.enableJavascript || false}
                        onChange={e => updateSetting('dev', 'enableJavascript', e.target.checked)}
                      />
                      <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
                    </label>
                  </div>

                  <div className="flex items-center justify-between py-2 pt-4 border-t border-gray-100 dark:border-gray-800">
                    <div>
                      <h3 className="font-medium">允许插件访问网络</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">启用后，插件将能够发送和接收网络请求。</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer" 
                        checked={settings.dev?.addonNetworkAccess || false}
                        onChange={e => updateSetting('dev', 'addonNetworkAccess', e.target.checked)}
                      />
                      <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'style' && (
              <div className="space-y-6 flex flex-col h-full">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-bold">自定义 CSS</h2>
                  <span className="text-xs text-gray-500 bg-gray-100 dark:bg-gray-800 px-2 py-1 rounded">优先级最高</span>
                </div>
                
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  在此处编写的 CSS 样式将覆盖应用程序的默认样式和插件样式。
                </p>

                <div className="flex-1 mt-4">
                  <textarea 
                    value={settings.style?.customCSS || ''}
                    onChange={e => updateSetting('style', 'customCSS', e.target.value)}
                    placeholder="/* 输入您的 CSS 代码... */&#10;.title {&#10;  color: red;&#10;}"
                    className="w-full h-96 p-4 font-mono text-sm bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100 resize-none"
                    spellCheck={false}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
