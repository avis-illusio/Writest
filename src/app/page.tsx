"use client";

import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { 
  Minus, 
  Square, 
  X, 
  Plus,
  Search,
  Scan,
  MoreHorizontal,
  Menu,
  Sun,
  Moon,
  Trash2
} from "lucide-react";
import { initStorage, getSettings, saveSettings, getProjects, saveProject, deleteProject, Project } from "@/lib/storage";
import { listen } from '@tauri-apps/api/event';
import { readTextFile, writeFile, writeTextFile, readFile } from '@tauri-apps/plugin-fs';
import JSZip from 'jszip';
import { ZipReader, Uint8ArrayReader, TextWriter } from '@zip.js/zip.js';
import TurndownService from 'turndown';

export default function Home() {
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number, y: number, projectId: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const loadProjects = async () => {
    if (isTauri()) {
      const projs = await getProjects();
      setProjects(projs);
    }
  };

  useEffect(() => {
    const loadInitialData = async () => {
      // isTauri() is the proper way to check in Tauri v2
      if (isTauri()) {
        await initStorage();
        const settings = await getSettings();
        await loadProjects();
        
        // Use ui.light_or_dark as the source of truth if it exists, otherwise fallback to theme
        const isDarkTheme = settings.ui?.light_or_dark === 'dark' || (!settings.ui && settings.theme === 'dark');
        
        // Handle theme if loaded from settings
        if (isDarkTheme) {
          document.documentElement.classList.add('dark');
          setIsDarkMode(true);
        } else {
          document.documentElement.classList.remove('dark');
          setIsDarkMode(false);
        }
      } else {
        // Fallback for non-Tauri
        if (typeof document !== "undefined") {
          setIsDarkMode(document.documentElement.classList.contains("dark"));
        }
      }
      setIsLoaded(true);
    };

    loadInitialData();

    let unlistenProjectCreated: () => void;
    let unlistenDragDrop: () => void;
    let unlistenDragEnter: () => void;
    let unlistenDragLeave: () => void;
    
    if (isTauri()) {
      const currentWindow = getCurrentWindow();
      const checkMaximized = async () => {
        setIsWindowMaximized(await currentWindow.isMaximized());
      };
      checkMaximized();
      
      // Listen for project creation events
      const setupListeners = async () => {
        unlistenProjectCreated = await listen('project-created', () => {
          loadProjects();
        });
        
        unlistenDragEnter = await listen('tauri://drag-enter', () => {
          setIsDragging(true);
        });
        unlistenDragLeave = await listen('tauri://drag-leave', () => {
          setIsDragging(false);
        });
        unlistenDragDrop = await listen<{ paths: string[] }>('tauri://drag-drop', (event) => {
          setIsDragging(false);
          if (event.payload.paths && event.payload.paths.length > 0) {
            handleTauriFileDrop(event.payload.paths[0]);
          }
        });
      };
      setupListeners();
    }
    
    return () => {
      if (unlistenProjectCreated) unlistenProjectCreated();
      if (unlistenDragDrop) unlistenDragDrop();
      if (unlistenDragEnter) unlistenDragEnter();
      if (unlistenDragLeave) unlistenDragLeave();
    };
  }, []);

  const handleContextMenu = (e: React.MouseEvent, projectId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      projectId
    });
  };

  const closeContextMenu = () => {
    setContextMenu(null);
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteProject(projectId);
    await loadProjects();
    closeContextMenu();
  };

  const toggleDarkMode = async () => {
    if (typeof document !== "undefined") {
      const isDark = document.documentElement.classList.toggle("dark");
      setIsDarkMode(isDark);
      localStorage.setItem("theme", isDark ? "dark" : "light");
      
      // Update both legacy theme and new ui.light_or_dark settings
      const currentSettings = await getSettings();
      await saveSettings({ 
        theme: isDark ? "dark" : "light",
        ui: {
          ...currentSettings.ui,
          light_or_dark: isDark ? "dark" : "light"
        }
      });
    }
  };

  const minimizeWindow = async () => {
    if (isTauri()) {
      await getCurrentWindow().minimize();
    }
  };

  const maximizeWindow = async () => {
    if (isTauri()) {
      const currentWindow = getCurrentWindow();
      const maximized = await currentWindow.isMaximized();
      if (maximized) {
        await currentWindow.unmaximize();
        setIsWindowMaximized(false);
      } else {
        await currentWindow.maximize();
        setIsWindowMaximized(true);
      }
    }
  };

  const closeWindow = async () => {
    if (isTauri()) {
      try {
        const win = getCurrentWindow();
        await win.hide();
        await win.close();
      } catch (e) {
        console.error(e);
      }
    }
  };

  const openGeneralSettings = async () => {
    if (isTauri()) {
      try {
        const settingsWindow = new WebviewWindow('settings', {
          url: '/settings',
          title: '总设置',
          width: 800,
          height: 600,
          decorations: false,
          resizable: false
        });
      } catch (error) {
        console.error('Failed to create settings window:', error);
      }
    } else {
      window.open('/settings', '_blank', 'width=600,height=600');
    }
  };

  const openProjectWindow = async (projectId: string) => {
    if (isTauri()) {
      try {
        const projectWindow = new WebviewWindow(`project-${projectId}`, {
          url: `/project?id=${projectId}`,
          title: 'Writest Editor',
          width: 800,
          height: 600,
          decorations: false,
          resizable: true,
          center: true,
          transparent: true
        });
      } catch (error) {
        console.error('Failed to open project window:', error);
      }
    } else {
      window.open(`/project?id=${projectId}`, '_blank');
    }
  };

  const createNewProject = async () => {
    if (isTauri()) {
      try {
        const projectWindow = new WebviewWindow(`project-create-${Date.now()}`, {
          url: '/project-create',
          title: '命名新项目',
          width: 400,
          height: 220,
          decorations: false,
          resizable: false,
          center: true
        });
      } catch (error) {
        console.error('Failed to create project window:', error);
      }
    } else {
      window.open('/project-create', '_blank', 'width=400,height=180');
    }
  };

  const handleDragStart = (e: React.PointerEvent) => {
    if (isTauri()) {
      getCurrentWindow().startDragging();
    }
  };

  const handleTauriFileDrop = async (filePath: string) => {
    setImportStatus('正在读取文件...');
    
    try {
      const isWPO = filePath.endsWith('.wpo');
      const isEPUB = filePath.endsWith('.epub');

      if (!isWPO && !isEPUB) {
        setImportStatus('仅支持导入 .wpo 和 .epub 文件');
        setTimeout(() => setImportStatus(null), 3000);
        return;
      }

      // Read file into Uint8Array
      const uint8Array = await readFile(filePath);
      
      // Extract filename from path
      const fileName = filePath.split(/[/\\]/).pop() || 'book';
      const baseName = fileName.replace(/\.(wpo|epub)$/i, '');

      const projectsList = await getProjects();
      if (projectsList.some(p => p.name === baseName)) {
        setImportStatus('导入失败: 书籍名称已存在');
        setTimeout(() => setImportStatus(null), 3000);
        return;
      }

      // Create new project placeholder
      const newProject: Project = {
        id: `proj-${Date.now()}`,
        name: baseName,
        type: 'book',
        createdAt: Date.now(),
        lastEditedAt: Date.now(),
      };
      
      // Save to get the path created
      await saveProject(newProject);
      // projectsList is already fetched above
      const savedProject = (await getProjects()).find(p => p.id === newProject.id);
      if (!savedProject || !savedProject.path) throw new Error("无法创建项目文件夹");

      const projectPath = savedProject.path;
      let chapters: any[] = [];
      let epubInforms = { bookName: baseName, author: '', tags: '', description: '' };

      if (isWPO) {
        setImportStatus('正在解析 WPO 文件...');
        
        let pwd = '';
        const zipReader = new ZipReader(new Uint8ArrayReader(uint8Array));
        let entries = await zipReader.getEntries();
        
        if (entries.some(e => e.encrypted)) {
          pwd = window.prompt('该 WPO 文件已加密，请输入密码（无密码请留空）：') || '';
          // 在较新的 @zip.js/zip.js 版本中，password 不是传递给 getEntries 的，
          // 而是可以在 getData() 时作为参数传递，或者 getEntries() 不报错但在解压时才验证
          entries = await zipReader.getEntries();
        }

        const informEntry = entries.find(e => e.filename === 'inform.json');
        if (!informEntry) {
          throw new Error('无效的 WPO 文件 (缺失 inform.json)');
        }
        
        let informText;
        try {
          informText = await (informEntry as any).getData(new TextWriter(), { password: pwd || undefined });
        } catch (err: any) {
          throw new Error('密码错误或文件损坏');
        }

        const parsedInform = JSON.parse(informText);
        chapters = parsedInform.chapters || [];
        if (parsedInform.epub_informs) {
           epubInforms = parsedInform.epub_informs;
        }
        
        for (const c of chapters) {
          const entry = entries.find(e => e.filename === c.filename);
          if (entry) {
            const mdContent = await (entry as any).getData(new TextWriter(), { password: pwd || undefined });
            await writeFile(`${projectPath}/${c.filename}`, new TextEncoder().encode(mdContent));
          }
        }

        await writeTextFile(`${projectPath}/inform.json`, JSON.stringify({
           ...parsedInform,
           chapters,
           epub_informs: epubInforms
        }, null, 2));
        
        await zipReader.close();
      } 
      else if (isEPUB) {
        setImportStatus('正在解析 EPUB 文件...');
        const zip = new JSZip();
        await zip.loadAsync(uint8Array);
        
        let containerFile = zip.file("META-INF/container.xml");
        if (!containerFile) throw new Error("无效的 EPUB");
        
        const containerXml = await containerFile.async("string");
        const opfMatch = containerXml.match(/full-path="([^"]+)"/);
        if (!opfMatch) throw new Error("无法定位 OPF 文件");
        
        const opfPath = opfMatch[1];
        const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/')) : '';
        const opfFile = zip.file(opfPath);
        if (!opfFile) throw new Error("缺失 OPF 文件");
        
        const opfXml = await opfFile.async("string");
        
        const manifestRegex = /<item [^>]*id="([^"]+)"[^>]*href="([^"]+)"[^>]*media-type="application\/xhtml\+xml"[^>]*>/gi;
        const manifestMap: Record<string, string> = {};
        let m;
        while ((m = manifestRegex.exec(opfXml)) !== null) {
          manifestMap[m[1]] = m[2];
        }

        const spineRegex = /<itemref [^>]*idref="([^"]+)"[^>]*\/>/gi;
        const spineIds: string[] = [];
        let s;
        while ((s = spineRegex.exec(opfXml)) !== null) {
          spineIds.push(s[1]);
        }

        const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
        if (titleMatch) epubInforms.bookName = titleMatch[1];
        
        const authorMatch = opfXml.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
        if (authorMatch) epubInforms.author = authorMatch[1];

        if (epubInforms.bookName) {
           savedProject.name = epubInforms.bookName;
           await saveProject(savedProject);
        }

        const turndownService = new TurndownService({
          headingStyle: 'atx',
          codeBlockStyle: 'fenced'
        });

        chapters.push({
           id: 'intro',
           title: '简介',
           filename: 'nav.md',
           isHidden: false
        });
        await writeTextFile(`${projectPath}/nav.md`, '');

        for (let i = 0; i < spineIds.length; i++) {
          const id = spineIds[i];
          const href = manifestMap[id];
          if (!href) continue;
          
          const fullPath = opfDir ? `${opfDir}/${href}` : href;
          const htmlFile = zip.file(fullPath);
          if (htmlFile) {
            const htmlStr = await htmlFile.async("string");
            
            let title = `章节 ${i+1}`;
            const htmlTitleMatch = htmlStr.match(/<title[^>]*>([^<]+)<\/title>/i);
            if (htmlTitleMatch) {
              title = htmlTitleMatch[1].trim();
            }

            // Skip Table of Contents chapter
            if (title === '目录' || id === 'toc' || href.toLowerCase().includes('toc.html')) {
               continue;
            }

            let bodyHtml = htmlStr;
            const bodyMatch = htmlStr.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
            if (bodyMatch) {
              bodyHtml = bodyMatch[1];
            }

            // Remove h1 tags that match the chapter title to avoid duplicate # Titles in Markdown
            const h1Regex = new RegExp(`<h1[^>]*>\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</h1>`, 'i');
            bodyHtml = bodyHtml.replace(h1Regex, '');

            const mdContent = turndownService.turndown(bodyHtml);
            
            // If the chapter is Intro (简介), merge it into nav.md instead of creating a new chapter
            if (title === '简介' || id === 'intro' || href.toLowerCase().includes('intro.html')) {
               await writeTextFile(`${projectPath}/nav.md`, mdContent);
               continue;
            }

            const newId = `chapter-${Date.now()}-${Math.random().toString(36).substring(7)}`;
            const safeTitle = title.replace(/[<>:"/\\|?*]+/g, '_');
            const newFilename = `${safeTitle}.md`;
            
            await writeTextFile(`${projectPath}/${newFilename}`, mdContent);
            
            chapters.push({
              id: newId,
              title: title,
              filename: newFilename,
              isHidden: false
            });
          }
        }

        await writeTextFile(`${projectPath}/inform.json`, JSON.stringify({
           chapters,
           lastActiveChapterId: chapters.length > 1 ? chapters[1].id : 'intro',
           epub_informs: epubInforms
        }, null, 2));
      }

      setImportStatus('导入成功');
      await loadProjects();
      setTimeout(() => setImportStatus(null), 3000);
    } catch (e: any) {
      console.error(e);
      setImportStatus(`导入失败: ${e.message}`);
      setTimeout(() => setImportStatus(null), 5000);
    }
  };

  const handleFileDrop = async (file: File) => {
    setImportStatus('正在读取文件...');
    
    try {
      const arrayBuffer = await file.arrayBuffer();
      const uint8Array = new Uint8Array(arrayBuffer);
      const isWPO = file.name.endsWith('.wpo');
      const isEPUB = file.name.endsWith('.epub');

      if (!isWPO && !isEPUB) {
        setImportStatus('仅支持导入 .wpo 和 .epub 文件');
        setTimeout(() => setImportStatus(null), 3000);
        return;
      }

      // Create new project placeholder
      const baseName = file.name.replace(/\.(wpo|epub)$/i, '');
      const newProject: Project = {
        id: `proj-${Date.now()}`,
        name: baseName,
        type: 'book',
        createdAt: Date.now(),
        lastEditedAt: Date.now(),
      };
      
      // Save to get the path created
      await saveProject(newProject);
      const projectsList = await getProjects();
      const savedProject = projectsList.find(p => p.id === newProject.id);
      if (!savedProject || !savedProject.path) throw new Error("无法创建项目文件夹");

      const projectPath = savedProject.path;
      let chapters: any[] = [];
      let epubInforms = { bookName: baseName, author: '', tags: '', description: '' };

      if (isWPO) {
        setImportStatus('正在解析 WPO 文件...');
        
        let pwd = '';
        const zipReader = new ZipReader(new Uint8ArrayReader(uint8Array));
        let entries = await zipReader.getEntries();
        
        if (entries.some(e => e.encrypted)) {
          pwd = window.prompt('该 WPO 文件已加密，请输入密码（无密码请留空）：') || '';
          // 同样的，password 是在解压读取数据时才需要传递的参数
          entries = await zipReader.getEntries();
        }

        const informEntry = entries.find(e => e.filename === 'inform.json');
        if (!informEntry) {
          throw new Error('无效的 WPO 文件 (缺失 inform.json)');
        }
        
        let informText;
        try {
          informText = await (informEntry as any).getData(new TextWriter(), { password: pwd || undefined });
        } catch (err: any) {
          throw new Error('密码错误或文件损坏');
        }

        const parsedInform = JSON.parse(informText);
        chapters = parsedInform.chapters || [];
        if (parsedInform.epub_informs) {
           epubInforms = parsedInform.epub_informs;
        }
        
        for (const c of chapters) {
          const entry = entries.find(e => e.filename === c.filename);
          if (entry) {
            const mdContent = await (entry as any).getData(new TextWriter(), { password: pwd || undefined });
            await writeFile(`${projectPath}/${c.filename}`, new TextEncoder().encode(mdContent));
          }
        }

        await writeTextFile(`${projectPath}/inform.json`, JSON.stringify({
           ...parsedInform,
           chapters,
           epub_informs: epubInforms
        }, null, 2));
        
        await zipReader.close();
      } 
      else if (isEPUB) {
        setImportStatus('正在解析 EPUB 文件...');
        const zip = new JSZip();
        await zip.loadAsync(uint8Array);
        
        let containerFile = zip.file("META-INF/container.xml");
        if (!containerFile) throw new Error("无效的 EPUB");
        
        const containerXml = await containerFile.async("string");
        const opfMatch = containerXml.match(/full-path="([^"]+)"/);
        if (!opfMatch) throw new Error("无法定位 OPF 文件");
        
        const opfPath = opfMatch[1];
        const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/')) : '';
        const opfFile = zip.file(opfPath);
        if (!opfFile) throw new Error("缺失 OPF 文件");
        
        const opfXml = await opfFile.async("string");
        
        const manifestRegex = /<item [^>]*id="([^"]+)"[^>]*href="([^"]+)"[^>]*media-type="application\/xhtml\+xml"[^>]*>/gi;
        const manifestMap: Record<string, string> = {};
        let m;
        while ((m = manifestRegex.exec(opfXml)) !== null) {
          manifestMap[m[1]] = m[2];
        }

        const spineRegex = /<itemref [^>]*idref="([^"]+)"[^>]*\/>/gi;
        const spineIds: string[] = [];
        let s;
        while ((s = spineRegex.exec(opfXml)) !== null) {
          spineIds.push(s[1]);
        }

        const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
        if (titleMatch) epubInforms.bookName = titleMatch[1];
        
        const authorMatch = opfXml.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
        if (authorMatch) epubInforms.author = authorMatch[1];

        if (epubInforms.bookName) {
           savedProject.name = epubInforms.bookName;
           await saveProject(savedProject);
        }

        const turndownService = new TurndownService({
          headingStyle: 'atx',
          codeBlockStyle: 'fenced'
        });

        // Always create a basic intro chapter when importing EPUB
        chapters.push({
           id: 'intro',
           title: '简介',
           filename: 'nav.md',
           isHidden: false
        });
        await writeTextFile(`${projectPath}/nav.md`, '');

        for (let i = 0; i < spineIds.length; i++) {
          const id = spineIds[i];
          const href = manifestMap[id];
          if (!href) continue;
          
          const fullPath = opfDir ? `${opfDir}/${href}` : href;
          const htmlFile = zip.file(fullPath);
          if (htmlFile) {
            const htmlStr = await htmlFile.async("string");
            
            let title = `章节 ${i+1}`;
            const htmlTitleMatch = htmlStr.match(/<title[^>]*>([^<]+)<\/title>/i);
            if (htmlTitleMatch) {
              title = htmlTitleMatch[1].trim();
            }

            let bodyHtml = htmlStr;
            const bodyMatch = htmlStr.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
            if (bodyMatch) {
              bodyHtml = bodyMatch[1];
            }

            // Remove h1 tags that match the chapter title to avoid duplicate # Titles in Markdown
            const h1Regex = new RegExp(`<h1[^>]*>\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</h1>`, 'i');
            bodyHtml = bodyHtml.replace(h1Regex, '');

            const mdContent = turndownService.turndown(bodyHtml);
            
            const newId = `chapter-${Date.now()}-${Math.random().toString(36).substring(7)}`;
            // Replace invalid filename characters
            const safeTitle = title.replace(/[<>:"/\\|?*]+/g, '_');
            const newFilename = `${safeTitle}.md`;
            
            await writeTextFile(`${projectPath}/${newFilename}`, mdContent);
            
            chapters.push({
              id: newId,
              title: title,
              filename: newFilename,
              isHidden: false
            });
          }
        }

        await writeTextFile(`${projectPath}/inform.json`, JSON.stringify({
           chapters,
           lastActiveChapterId: chapters.length > 1 ? chapters[1].id : 'intro',
           epub_informs: epubInforms
        }, null, 2));
      }

      setImportStatus('导入成功');
      await loadProjects();
      setTimeout(() => setImportStatus(null), 3000);
    } catch (e: any) {
      console.error(e);
      setImportStatus(`导入失败: ${e.message}`);
      setTimeout(() => setImportStatus(null), 5000);
    }
  };

  return (
    <div 
      className={`flex flex-col h-screen bg-[#f5f5f5] dark:bg-[#1a1a1a] text-gray-900 dark:text-gray-100 font-sans select-none overflow-hidden transition-colors duration-300 rounded-lg relative ${isDragging ? 'ring-4 ring-blue-500 ring-inset' : ''}`}
      onClick={closeContextMenu}
      onContextMenu={(e) => {
        e.preventDefault();
        closeContextMenu();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          // Try to handle files properly in Tauri environment
          const files = Array.from(e.dataTransfer.files);
          if (files.length > 0) {
             handleFileDrop(files[0]);
          }
        }
      }}
    >
      {/* Import Status Overlay */}
      {importStatus && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-black/80 text-white rounded-md shadow-lg text-sm transition-opacity">
          {importStatus}
        </div>
      )}
      
      {/* Drag Overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-40 bg-blue-500/10 flex items-center justify-center backdrop-blur-[1px] pointer-events-none">
          <div className="bg-white dark:bg-[#252525] px-6 py-4 rounded-xl shadow-2xl flex flex-col items-center">
            <Plus size={48} className="text-blue-500 mb-2" />
            <p className="text-lg font-bold text-gray-800 dark:text-gray-200">松开鼠标以导入书籍</p>
            <p className="text-sm text-gray-500 mt-1">支持 .wpo 和 .epub 格式</p>
          </div>
        </div>
      )}

      {/* Title Bar */}
      <div 
        data-tauri-drag-region 
        onPointerDown={handleDragStart}
        className="h-11 flex items-center justify-between px-4"
      >
        {/* Left: Search Bar & Icons */}
        <div className="flex items-center ml-2">
          <p className="title text-lg font-bold main-title-fix">Writest</p>
        </div>

        {/* Center: Version Label */}
        <div className="flex-1 flex justify-center pointer-events-none">
          <span className="text-xs text-gray-500 dark:text-gray-400 font-medium tracking-wide">Thanks for using Writest!</span>
        </div>

        {/* Right: Controls */}
        <div className="flex items-center space-x-4">
          
          {/* Dark Mode Toggle */}
          <div className="relative flex items-center bg-[#e0e0e0] dark:bg-[#2a2a2a] rounded-full p-0.5 w-16" onPointerDown={(e) => e.stopPropagation()}>
            <div 
              className={`absolute top-0.5 bottom-0.5 w-[30px] bg-white dark:bg-[#404040] rounded-full shadow-sm transition-transform duration-300 ease-in-out ${isDarkMode ? 'translate-x-[30px]' : 'translate-x-0'}`}
            ></div>
            <button 
              onClick={() => isDarkMode ? toggleDarkMode() : null}
              className={`relative z-10 flex-1 flex justify-center items-center h-5 rounded-full transition-colors duration-300 ${!isDarkMode ? 'text-orange-500' : 'text-gray-500 dark:text-gray-400'}`}
              title="浅色模式"
            >
              <Sun size={12} />
            </button>
            <button 
              onClick={() => !isDarkMode ? toggleDarkMode() : null}
              className={`relative z-10 flex-1 flex justify-center items-center h-5 rounded-full transition-colors duration-300 ${isDarkMode ? 'text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}
              title="深色模式"
            >
              <Moon size={12} />
            </button>
          </div>
          
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={openGeneralSettings}
            className="p-2 hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] rounded-full transition-colors text-gray-700 dark:text-gray-300"
            title="总设置"
          >
            <Menu size={18} />
          </button>

          {/* 最小化、最大化、关闭窗口 */}
          <div className="flex items-center space-x-1 ml-2">
            <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={minimizeWindow}
            className="p-2 hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] rounded-md transition-colors text-gray-700 dark:text-gray-300"
          >
            <Minus size={16} />
          </button>
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={maximizeWindow}
            className="p-2 hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] rounded-md transition-colors text-gray-700 dark:text-gray-300"
          >
            <Square size={14} />
          </button>
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={closeWindow}
            className="p-2 hover:bg-red-500 hover:text-white dark:hover:bg-red-600 rounded-md transition-colors text-gray-700 dark:text-gray-300"
          >
              <X size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto px-6 py-4">
        <div className="flex flex-wrap gap-8">
          {projects.sort((a, b) => (a.order || 0) - (b.order || 0)).map((project) => {
            if (project.type === 'book') {
              return (
                <div 
                  key={project.id} 
                  className="flex flex-col w-[5.25rem] sm:w-24 cursor-pointer group" 
                  title={`存储位置: ${project.path || '默认'}`}
                  onContextMenu={(e) => handleContextMenu(e, project.id)}
                  onClick={() => openProjectWindow(project.id)}
                >
                  <div className="w-full aspect-[28/41] bg-blue-200 rounded-md overflow-hidden shadow-md relative mb-2">
                    <div className={`absolute inset-0 ${project.coverColor || 'bg-gradient-to-b from-blue-300 to-blue-500'} flex items-center justify-center text-white text-center p-2`}>
                      <span className="font-bold text-[10px] sm:text-xs leading-tight shadow-sm">{project.name}</span>
                    </div>
                  </div>
                  <div className="px-1">
                    <h3 className="text-[12px] font-bold text-gray-800 dark:text-gray-200 truncate leading-tight">{project.name}</h3>
                  </div>
                </div>
              );
            } else if (project.type === 'folder') {
              return (
                <div 
                  key={project.id} 
                  className="flex flex-col w-[5.25rem] sm:w-24 cursor-pointer group" 
                  title={`存储位置: ${project.path || '默认'}`}
                  onContextMenu={(e) => handleContextMenu(e, project.id)}
                >
                  <div className="w-full gap-1.5 aspect-[28/41] bg-white dark:bg-[#252525] rounded-md shadow-md flex flex-col p-1.5 mb-2 hover:shadow-lg transition-shadow">
                    <div className="flex gap-1.5 h-1/2">
                      <div className="flex-1 bg-blue-100 rounded-[2px] overflow-hidden relative shadow-sm">
                         <div className="absolute inset-0 bg-orange-100 flex items-center justify-center">
                         </div>
                      </div>
                      <div className="flex-1 bg-blue-100 rounded-[2px] overflow-hidden relative shadow-sm">
                         <div className="absolute inset-0 bg-gray-200 flex items-center justify-center">
                         </div>
                      </div>
                    </div>
                    <div className="flex gap-1.5 h-1/2">
                      <div className="flex-1 bg-blue-100 rounded-[2px] overflow-hidden relative shadow-sm">
                         <div className="absolute inset-0 bg-orange-100 flex items-center justify-center">
                         </div>
                      </div>
                      <div className="flex-1 bg-blue-100 rounded-[2px] overflow-hidden relative shadow-sm">
                         <div className="absolute inset-0 bg-gray-200 flex items-center justify-center">
                         </div>
                      </div>
                    </div>
                  </div>
                  <div className="px-1">
                    <h3 className="text-[12px] font-bold text-gray-800 dark:text-gray-200 truncate leading-tight">{project.name}</h3>
                  </div>
                </div>
              );
            }
            return null;
          })}

          {/* Card 3: Add new */}
          <div className="flex flex-col w-[5.25rem] sm:w-24 cursor-pointer group" onClick={createNewProject}>
            <div className="w-full aspect-[28/41] bg-white dark:bg-[#252525] rounded-md shadow-sm flex items-center justify-center border border-transparent group-hover:shadow-md transition-all mb-2">
              <Plus size={28} className="text-gray-400 group-hover:text-gray-500" strokeWidth={1.5} />
            </div>
          </div>
        </div>

        {/* Custom Context Menu */}
        {contextMenu && (
          <div 
            className="fixed z-50 bg-white dark:bg-[#252525] rounded-md shadow-lg border border-gray-200 dark:border-gray-700 py-1 min-w-[120px]"
            style={{ 
              top: contextMenu.y, 
              left: contextMenu.x 
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              onClick={() => handleDeleteProject(contextMenu.projectId)}
              className="w-full text-left px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-gray-100 dark:hover:bg-[#333] flex items-center transition-colors"
            >
              <Trash2 size={14} className="mr-2" />
              删除
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
