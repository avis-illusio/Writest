"use client";

import { useEffect, useState, useRef } from "react";
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { Minus, Square, X, PanelLeft, Search, Menu, Info, Plus, Share, Image as ImageIcon, Upload } from "lucide-react";
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { marked } from 'marked';
import TurndownService from 'turndown';
import { getProjects, Project, getSettings, AppSettings } from '@/lib/storage';
import { readTextFile, writeTextFile, exists, remove } from '@tauri-apps/plugin-fs';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { all, createLowlight } from 'lowlight';
import JSZip from 'jszip';

const lowlight = createLowlight(all);

type Chapter = {
  id: string;
  title: string;
  content: string;
  wordCount: number;
  isHidden?: boolean;
};

type EpubInforms = {
  bookName: string;
  author: string;
  tags: string;
  description: string;
  coverImage?: string;
  publisher?: string;
  language?: string;
  publishedDate?: string;
  identifier?: string;
};

const FocusIcon = ({ isFocused, size = 16 }: { isFocused: boolean, size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-colors duration-300">
    <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
    <path d="M9 3v18" />
    <path d="M3 5c0-1.1.9-2 2-2h4v18H5c-1.1 0-2-.9-2-2V5z" fill="currentColor" className={`transition-opacity duration-300 ease-in-out ${isFocused ? 'opacity-0' : 'opacity-100'}`} />
  </svg>
);

export default function ProjectPage() {
  const [project, setProject] = useState<Project | null>(null);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [isSidebarVisible, setIsSidebarVisible] = useState(true);
  const [chapters, setChapters] = useState<Chapter[]>([
    { id: 'intro', title: '简介', content: '', wordCount: 0 }
  ]);
  const [activeChapterId, setActiveChapterId] = useState<string>('intro');
  const currentChapter = chapters.find(c => c.id === activeChapterId) || chapters[0];

  const [epubInforms, setEpubInforms] = useState<EpubInforms>({ 
    bookName: '', author: '', tags: '', description: '', 
    publisher: '', language: 'zh-CN', publishedDate: '', identifier: '' 
  });
  const [isEpubModalOpen, setIsEpubModalOpen] = useState(false);
  const epubInformsRef = useRef(epubInforms);
  useEffect(() => {
    epubInformsRef.current = epubInforms;
  }, [epubInforms]);

  const [isHoveringHeader, setIsHoveringHeader] = useState(false);
  const [editorMode, setEditorMode] = useState<'text' | 'markdown'>('text');
  const [contentMD, setContentMD] = useState<string>('');
  const [chapterTitle, setChapterTitle] = useState<string>('');

  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{chapterId: string, title: string, excerpt: string, matchIndex: number}[]>([]);
  const [pendingScrollIndex, setPendingScrollIndex] = useState<{chapterId: string, matchIndex: number, query: string} | null>(null);

  const [isLoaded, setIsLoaded] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const activeChapterIdRef = useRef(activeChapterId);

  useEffect(() => {
    // Load app settings
    const loadSettings = async () => {
      const s = await getSettings();
      setAppSettings(s);
    };
    loadSettings();

    // Listen for settings updates
    let unlisten: () => void;
    if (isTauri()) {
      import('@tauri-apps/api/event').then(({ listen }) => {
        listen('settings-updated', loadSettings).then(fn => { unlisten = fn; });
      }).catch(console.error);
    }
    
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    activeChapterIdRef.current = activeChapterId;
  }, [activeChapterId]);

  const editorUpdateTimerRef = useRef<NodeJS.Timeout | null>(null);
  const textareaUpdateTimerRef = useRef<NodeJS.Timeout | null>(null);
  const flushEditorUpdateRef = useRef<(() => void) | null>(null);
  const flushTextareaUpdateRef = useRef<(() => void) | null>(null);
  const lastLoadedChapterIdRef = useRef<string | null>(null);

  const turndownServiceRef = useRef<TurndownService | null>(null);
  if (!turndownServiceRef.current) {
    turndownServiceRef.current = new TurndownService({
      headingStyle: 'atx',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      blankReplacement: function (content, node) {
        return node.nodeName ? '\n\n' : '';
      }
    });
    // Turndown 默认会将多个 \n 合并，为了能在 .md 文件中切实保存多个空行，
    // 我们必须在转换时使用一个实际的字符占位（如 HTML 的换行或特殊空格），
    // 否则标准 Markdown 语法并不支持纯粹的“多行空行”。
    // 这里我们使用 Markdown 支持的 HTML 换行符 `<br>` 或者全角空格，
    // 最稳妥的方法是对于空段落输出特殊的 Markdown 可见字符（如转义的空格）
    // 保留 Tiptap 生成的空段落，使用特殊的占位符以便后续精准转换为纯净的 \n
    turndownServiceRef.current.addRule('emptyParagraphs', {
      filter: function (node) {
        return node.nodeName === 'P' && (node.textContent?.trim() === '' && !node.querySelector('img'));
      },
      replacement: function () {
        return '@@EMPTY_PARAGRAPH@@';
      }
    });
  }

  useEffect(() => {
    if (!isSearching || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }

    const timer = setTimeout(() => {
      const query = searchQuery.toLowerCase();
      const results: {chapterId: string, title: string, excerpt: string, matchIndex: number}[] = [];
      
      chapters.forEach(c => {
        const titleLower = c.title.toLowerCase();
        const contentLower = c.content.toLowerCase();
        
        let currentIndex = contentLower.indexOf(query);
        let hasMatch = false;

        // Title match
        if (titleLower.includes(query)) {
          results.push({ chapterId: c.id, title: c.title, excerpt: '标题匹配', matchIndex: -1 });
          hasMatch = true;
        }

        // Content matches (find all occurrences up to a reasonable limit to avoid huge lists)
        let matchCount = 0;
        while (currentIndex !== -1 && matchCount < 10) {
          const start = Math.max(0, currentIndex - 15);
          const end = Math.min(c.content.length, currentIndex + query.length + 15);
          const excerpt = (start > 0 ? '...' : '') + c.content.substring(start, end).replace(/\n/g, ' ') + (end < c.content.length ? '...' : '');
          
          results.push({ chapterId: c.id, title: c.title, excerpt, matchIndex: currentIndex });
          hasMatch = true;
          matchCount++;
          currentIndex = contentLower.indexOf(query, currentIndex + query.length);
        }
      });
      setSearchResults(results);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery, isSearching, chapters]);

  const updateChapterById = (id: string, updates: Partial<Chapter>) => {
    setChapters(prev => prev.map(c => c.id === id ? { ...c, ...updates } : c));
  };

  const updateCurrentChapter = (updates: Partial<Chapter>) => {
    updateChapterById(activeChapterId, updates);
  };

  const parseMarkdownToHTML = (md: string) => {
    // 源代码到富文本的转换：
    // 用户规则：源代码模式多行空行时以 (换行符数量 - 1) / 2 = 富文本空行数量
    // 举例：
    // \n\n (1个空行) -> (2-1)/2 = 0.5 (向下取整为0，表示正常段落分割，无富文本空行)
    // \n\n\n (2个空行) -> (3-1)/2 = 1 个富文本空行
    // \n\n\n\n (3个空行) -> (4-1)/2 = 1.5 -> 1 个富文本空行
    // \n\n\n\n\n (4个空行) -> (5-1)/2 = 2 个富文本空行
    let processedMd = md.replace(/\n{3,}/g, (match) => {
      const emptyCount = Math.floor((match.length - 1) / 2);
      return '\n\n' + '<p></p>\n\n'.repeat(emptyCount);
    });

    let html = marked.parse(processedMd) as string;
    // 去除 marked 转换代码块时自动追加的换行符
    html = html.replace(/\n<\/code><\/pre>/g, '</code></pre>');
    return html;
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({
        lowlight,
      }),
      Placeholder.configure({
        placeholder: '在这里编辑正文...',
        showOnlyWhenEditable: true,
        emptyEditorClass: 'is-editor-empty',
        emptyNodeClass: 'is-editor-empty',
      }),
    ],
    content: marked.parse(contentMD) as string,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'focus:outline-none min-h-[500px] space-y-4 text-[15px] leading-relaxed text-gray-800 dark:text-gray-300',
      },
    },
    onUpdate: ({ editor }) => {
      const currentId = activeChapterIdRef.current;
      
      const flush = () => {
        let md = turndownServiceRef.current!.turndown(editor.getHTML());
        
        md = md.replace(/@@EMPTY_PARAGRAPH@@/g, ''); 
        md = md.replace(/\n\n/g, '\n\n\n\n');
        md = md.replace(/^\n+/, '');
        md = md.replace(/\n+$/, '\n');
        
        const charCount = editor.getText().length;
        if (activeChapterIdRef.current === currentId) {
          setContentMD(md);
        }
        updateChapterById(currentId, { content: md, wordCount: charCount });
        flushEditorUpdateRef.current = null;
      };

      flushEditorUpdateRef.current = flush;

      if (editorUpdateTimerRef.current) clearTimeout(editorUpdateTimerRef.current);
      editorUpdateTimerRef.current = setTimeout(() => {
        flush();
      }, 500);
    },
  });

  // Inject app settings to editor font if available
  useEffect(() => {
    if (editor && appSettings?.ui?.editorFont && editor.view.dom) {
      editor.view.dom.style.fontFamily = appSettings.ui.editorFont;
    }
  }, [editor, appSettings?.ui?.editorFont]);

  // Sync content when active chapter changes or initial load completes
  useEffect(() => {
    let isActive = true;
    if (editor && currentChapter && isLoaded) {
      if (lastLoadedChapterIdRef.current !== activeChapterId) {
        
        // Flush any pending updates from the previous chapter before switching
        if (flushEditorUpdateRef.current) {
          if (editorUpdateTimerRef.current) clearTimeout(editorUpdateTimerRef.current);
          flushEditorUpdateRef.current();
        }
        if (flushTextareaUpdateRef.current) {
          if (textareaUpdateTimerRef.current) clearTimeout(textareaUpdateTimerRef.current);
          flushTextareaUpdateRef.current();
        }

        const timer = setTimeout(() => {
          if (!isActive) return;
          const html = parseMarkdownToHTML(currentChapter.content);
          editor.commands.setContent(html);
          setContentMD(currentChapter.content);
          setChapterTitle(currentChapter.title);
          lastLoadedChapterIdRef.current = activeChapterId;
        }, 10);
        return () => {
          isActive = false;
          clearTimeout(timer);
        };
      }
    }
  }, [activeChapterId, isLoaded, editor, currentChapter]); // intentionally missing currentChapter to avoid cursor jumping

  // Handle scrolling to matched text after chapter loads
  useEffect(() => {
    if (pendingScrollIndex && pendingScrollIndex.chapterId === activeChapterId && editor && isLoaded) {
      const scrollTimer = setTimeout(() => {
        if (editorMode === 'text') {
           // We need to find the node containing the text in the editor
           // A simple approach is to use the browser's find feature or scroll to the approximate position
           const container = document.getElementById('editor-scroll-container');
           if (container) {
             // Estimate scroll position based on index ratio
             const totalChars = currentChapter.content.length || 1;
             const ratio = Math.max(0, pendingScrollIndex.matchIndex) / totalChars;
             container.scrollTo({
               top: container.scrollHeight * ratio,
               behavior: 'smooth'
             });
             
             // Try to highlight the text in editor if possible
             // We can use window.find for a native feel, but it's tricky with contenteditable.
             // Setting the selection using tiptap commands is better if we could map text index to tiptap pos.
             // For now, scroll approximation is reliable and simple.
           }
        } else {
           const textarea = document.getElementById('markdown-editor') as HTMLTextAreaElement;
           const container = document.getElementById('editor-scroll-container');
           if (textarea && container) {
             textarea.focus();
             textarea.setSelectionRange(pendingScrollIndex.matchIndex, pendingScrollIndex.matchIndex + pendingScrollIndex.query.length);
             // Approximate scroll
             const lineHeight = 22; // rough estimate
             const linesBefore = currentChapter.content.substring(0, pendingScrollIndex.matchIndex).split('\n').length;
             container.scrollTo({
               top: Math.max(0, (linesBefore * lineHeight) - 100),
               behavior: 'smooth'
             });
           }
        }
        setPendingScrollIndex(null);
      }, 100); // Wait for render
      
      return () => clearTimeout(scrollTimer);
    }
  }, [activeChapterId, pendingScrollIndex, editorMode, isLoaded, editor, currentChapter]);

  const chaptersRef = useRef(chapters);
  useEffect(() => {
    chaptersRef.current = chapters;
  }, [chapters]);

  const saveProjectData = async (chaptersToSave?: Chapter[]) => {
    if (!isTauri() || !project?.path) return;
    try {
      const currentChapters = chaptersToSave || chaptersRef.current;
      const informPath = `${project.path}/inform.json`;
      
      let oldInform: any = null;
      if (await exists(informPath)) {
        try {
          oldInform = JSON.parse(await readTextFile(informPath));
        } catch (e) {}
      }

      const informData = {
          lastActiveChapterId: activeChapterIdRef.current,
          chapters: currentChapters.map(c => {
            const filename = c.id === 'intro' ? 'nav.md' : `${c.title}.md`;
            return {
              id: c.id,
              title: c.title,
              filename: filename.replace(/[<>:"/\\|?*]/g, '_'),
              isHidden: c.isHidden || false
            };
          }),
          epub_informs: epubInformsRef.current
        };
      
      // Clean up old files if title changed or chapter deleted
      if (oldInform && oldInform.chapters) {
        for (const oldC of oldInform.chapters) {
          const currentC = informData.chapters.find(c => c.id === oldC.id);
          if (!currentC || currentC.filename !== oldC.filename) {
            const oldFilePath = `${project.path}/${oldC.filename}`;
            if (await exists(oldFilePath)) {
              await remove(oldFilePath);
            }
          }
        }
      }

      // Save inform.json
      await writeTextFile(informPath, JSON.stringify(informData, null, 2));

      // Save all chapters
      for (const c of currentChapters) {
        const filename = c.id === 'intro' ? 'nav.md' : `${c.title}.md`;
        // Normalize filename to prevent path traversal or invalid characters (optional but recommended)
        const safeFilename = filename.replace(/[<>:"/\\|?*]/g, '_');
        await writeTextFile(`${project.path}/${safeFilename}`, c.content);
      }
    } catch (e) {
      console.error("Save failed:", e);
    }
  };

  // Auto-save every 5 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      saveProjectData();
    }, 5000);
    return () => clearInterval(interval);
  }, [project?.path]);

  const [chapterContextMenu, setChapterContextMenu] = useState<{visible: boolean, x: number, y: number, id: string | null}>({visible: false, x: 0, y: 0, id: null});


  const [draggedChapterId, setDraggedChapterId] = useState<string | null>(null);
  const openIOWindow = () => {
    if (isTauri() && project) {
      try {
        const label = `io-${project.id}-${Date.now()}`;
        console.log("Opening IO window for project:", project.id, "with label:", label);
        const webview = new WebviewWindow(label, {
          url: `/io?id=${project.id}`,
          title: '导入 / 导出',
          width: 600,
          height: 500,
          resizable: false,
          decorations: false,
          transparent: true,
          center: true,
          focus: true,
        });
        
        webview.once('tauri://error', (e) => {
          console.error("Window creation error:", e);
        });
      } catch (e) {
        console.error("Failed to create WebviewWindow:", e);
      }
    } else {
      // Fallback for browser
      window.open(`/io?id=${project?.id}`, '_blank', 'width=600,height=500');
    }
  };

  const [dragPointerX, setDragPointerX] = useState<number>(0);
  const [dragPointerY, setDragPointerY] = useState<number>(0);
  const [pointerStartPos, setPointerStartPos] = useState<{x: number, y: number} | null>(null);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleChapterContextMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (id === 'intro') return;
    setChapterContextMenu({ visible: true, x: e.clientX, y: e.clientY, id });
  };

  const handleDeleteChapter = (id: string) => {
    const newChapters = chapters.filter(c => c.id !== id);
    setChapters(newChapters);
    if (activeChapterId === id) {
      setActiveChapterId(newChapters[0].id);
    }
    setChapterContextMenu({ ...chapterContextMenu, visible: false });
    // Note: saveProjectData will automatically clean up the file
  };

  const closeContextMenu = () => {
    if (chapterContextMenu.visible) {
      setChapterContextMenu({ ...chapterContextMenu, visible: false });
    }
  };

  const toggleChapterHidden = (id: string) => {
    setChapters(prev => prev.map(c => c.id === id ? { ...c, isHidden: !c.isHidden } : c));
    closeContextMenu();
  };

  const handlePointerDown = (id: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (id === 'intro') return;
    if (e.button !== 0) return; // Only left click
    
    setPointerStartPos({ x: e.clientX, y: e.clientY });
    
    longPressTimerRef.current = setTimeout(() => {
      setDraggedChapterId(id);
      const listContainer = document.getElementById('chapter-list-container');
      let boundedX = e.clientX;
      let boundedY = e.clientY;
      if (listContainer) {
        const rect = listContainer.getBoundingClientRect();
        const floatingHeight = 44; 
        boundedX = rect.left + rect.width / 2;
        boundedY = Math.max(rect.top + floatingHeight / 2, Math.min(e.clientY, rect.bottom - floatingHeight / 2));
      }
      setDragPointerX(boundedX);
      setDragPointerY(boundedY);
    }, 1500);
  };

  const handleLocalPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggedChapterId && longPressTimerRef.current && pointerStartPos) {
      const dx = e.clientX - pointerStartPos.x;
      const dy = e.clientY - pointerStartPos.y;
      if (Math.sqrt(dx * dx + dy * dy) > 5) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleLocalPointerUp = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    setPointerStartPos(null);
  };

  // 全局的拖拽处理逻辑（使用 window 监听，防止丢失焦点和各种边界问题）
  useEffect(() => {
    if (!draggedChapterId) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      let boundedX = e.clientX;
      let boundedY = e.clientY;
      const listContainer = document.getElementById('chapter-list-container');
      if (listContainer) {
        const rect = listContainer.getBoundingClientRect();
        const floatingHeight = 44; 
        // 固定在列表区域的水平中心
        boundedX = rect.left + rect.width / 2;
        boundedY = Math.max(rect.top + floatingHeight / 2, Math.min(e.clientY, rect.bottom - floatingHeight / 2));
      }
      setDragPointerX(boundedX);
      setDragPointerY(boundedY);
      
      const floatingElement = document.getElementById('floating-drag-element');
      const originalFloatingDisplay = floatingElement ? floatingElement.style.display : '';
      if (floatingElement) floatingElement.style.display = 'none';

      const draggedEl = document.querySelector(`[data-chapter-id="${draggedChapterId}"]`) as HTMLElement;
      const originalPointerEvents = draggedEl ? draggedEl.style.pointerEvents : '';
      if (draggedEl) draggedEl.style.pointerEvents = 'none';
      
      const el = document.elementFromPoint(e.clientX, e.clientY);
      
      if (draggedEl) draggedEl.style.pointerEvents = originalPointerEvents;
      if (floatingElement) floatingElement.style.display = originalFloatingDisplay;

      const chapterEl = el?.closest('[data-chapter-id]');
      if (chapterEl) {
        const targetId = chapterEl.getAttribute('data-chapter-id');
        if (targetId && targetId !== draggedChapterId && targetId !== 'intro') {
          const rect = chapterEl.getBoundingClientRect();
          const isLowerHalf = e.clientY > rect.top + rect.height / 2;

          setChapters(prev => {
            const newChapters = [...prev];
            const sourceIndex = newChapters.findIndex(c => c.id === draggedChapterId);
            const targetIndex = newChapters.findIndex(c => c.id === targetId);
            if (sourceIndex === -1 || targetIndex === -1) return prev;
            
            let newTargetIndex = targetIndex;
            if (sourceIndex < targetIndex && isLowerHalf) {
              newTargetIndex = targetIndex;
            } else if (sourceIndex > targetIndex && !isLowerHalf) {
              newTargetIndex = targetIndex;
            } else {
              return prev; 
            }

            if (newTargetIndex !== sourceIndex) {
               const [removed] = newChapters.splice(sourceIndex, 1);
               newChapters.splice(newTargetIndex, 0, removed);
               return newChapters;
            }
            return prev;
          });
        }
      }
    };

    const handleWindowPointerUp = () => {
      saveProjectData(chaptersRef.current);
      setDraggedChapterId(null);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [draggedChapterId]);

  const addNewChapter = () => {
    const newId = `chapter-${Date.now()}`;
    setChapters(prev => [...prev, {
      id: newId,
      title: `第${prev.length}章 新章节`,
      content: '',
      wordCount: 0
    }]);
    setActiveChapterId(newId);
  };

  // Handle Ctrl+/ shortcut for mode toggle and Ctrl+S for manual save
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '/') {
        e.preventDefault();
        setEditorMode(prev => prev === 'text' ? 'markdown' : 'text');
      } else if (e.ctrlKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveProjectData();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [project?.path]);

  // Sync Markdown to Tiptap when switching to text mode
  useEffect(() => {
    if (editorMode === 'text' && editor) {
      const newHtml = parseMarkdownToHTML(contentMD);
      if (editor.getHTML() !== newHtml) {
        editor.commands.setContent(newHtml);
      }
    } else if (editorMode === 'markdown') {
      setTimeout(() => {
        const textarea = document.getElementById('markdown-editor');
        if (textarea) {
          const prevScrollTop = document.getElementById('editor-scroll-container')?.scrollTop;
          textarea.style.height = 'auto';
          textarea.style.height = textarea.scrollHeight + 'px';
          if (prevScrollTop !== undefined) {
             document.getElementById('editor-scroll-container')!.scrollTop = prevScrollTop;
          }
        }
      }, 0);
    }
  }, [editorMode, editor]); // contentMD omitted intentionally to avoid cursor jumps while typing

  useEffect(() => {
    const initProject = async () => {
      const params = new URLSearchParams(window.location.search);
      const id = params.get('id');
      if (id) {
        const projects = await getProjects();
        const found = projects.find(p => p.id === id);
        if (found) {
          setProject(found);
          if (found.path && isTauri()) {
            const informPath = `${found.path}/inform.json`;
            const hasInform = await exists(informPath);
            if (hasInform) {
              try {
                const informData = await readTextFile(informPath);
                const parsed = JSON.parse(informData);
                
                if (parsed.epub_informs) {
                  setEpubInforms(parsed.epub_informs);
                } else {
                  setEpubInforms({ bookName: found.name, author: '', tags: '', description: '' });
                }

                if (parsed.chapters && parsed.chapters.length > 0) {
                  // Read content for each chapter
                  const loadedChapters = await Promise.all(parsed.chapters.map(async (c: any) => {
                    const chapterPath = `${found.path}/${c.filename}`;
                    let content = '';
                    try {
                      if (await exists(chapterPath)) {
                        content = await readTextFile(chapterPath);
                      }
                    } catch (e) {
                      console.warn(`Could not read chapter file at ${chapterPath}`, e);
                    }
                    return {
                      id: c.id,
                      title: c.title,
                      content: content,
                      wordCount: content.length,
                      isHidden: c.isHidden || false
                    };
                  }));
                  setChapters(loadedChapters);
                  setActiveChapterId(parsed.lastActiveChapterId || loadedChapters[0].id);
                  setIsLoaded(true);
                }
              } catch (e) {
                console.error("Failed to load inform.json", e);
              }
            } else {
              // Create initial inform.json
              const defaultEpub = { bookName: found.name, author: '', tags: '', description: '' };
              setEpubInforms(defaultEpub);
              const initialChapters = [{ id: 'intro', title: '简介', filename: 'nav.md' }];
              await writeTextFile(informPath, JSON.stringify({ chapters: initialChapters, lastActiveChapterId: 'intro', epub_informs: defaultEpub }, null, 2));
              await writeTextFile(`${found.path}/nav.md`, '');
              setIsLoaded(true);
            }
          } else {
            setIsLoaded(true);
          }
        }
      }
    };
    initProject();

    if (isTauri()) {
      const currentWindow = getCurrentWindow();
      const checkMaximized = async () => {
        setIsWindowMaximized(await currentWindow.isMaximized());
      };
      checkMaximized();
    }
  }, []);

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
    } else {
      window.close();
    }
  };

  const handleDragStart = (e: React.PointerEvent) => {
    if (isTauri()) {
      getCurrentWindow().startDragging();
    }
  };

  return (
    <div 
      onClick={closeContextMenu}
      onContextMenu={(e) => { e.preventDefault(); closeContextMenu(); }}
      className="flex h-screen bg-white dark:bg-[#1a1a1a] text-gray-900 dark:text-gray-100 font-sans select-none overflow-hidden rounded-lg relative"
    >
      
      {/* Absolute Focus Button for smooth transition across modes */}
      <div 
        className={`absolute top-0 left-0 h-10 px-4 flex items-center z-[60] pointer-events-none transition-opacity duration-300 ${(!isSearching && (isSidebarVisible || isHoveringHeader)) ? 'opacity-100' : 'opacity-0'}`}
        onMouseEnter={() => setIsHoveringHeader(true)}
        onMouseLeave={() => setIsHoveringHeader(false)}
      >
        <button 
          onPointerDown={(e) => e.stopPropagation()} 
          onClick={() => setIsSidebarVisible(!isSidebarVisible)} 
          className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100 text-gray-500 dark:text-gray-400 rounded-md transition-colors pointer-events-auto"
        >
          <FocusIcon isFocused={!isSidebarVisible} size={16} />
        </button>
      </div>

      <style dangerouslySetInnerHTML={{__html: `
        .tiptap.is-editor-empty > p:first-child::before {
          color: #adb5bd;
          content: attr(data-placeholder);
          float: left;
          height: 0;
          pointer-events: none;
        }
        .tiptap h1, .tiptap h2, .tiptap h3, .tiptap h4, .tiptap h5, .tiptap h6 {
          margin-top: 0.5em !important;
          margin-bottom: 0.5em !important;
          line-height: 1.2 !important;
        }
        .tiptap p {
          margin-top: 0.5em !important;
          margin-bottom: 0.5em !important;
          min-height: 1.5em;
        }
        .tiptap pre {
          background: #1f2937;
          color: #f8f8f2;
          font-family: monospace;
          padding: 0.75rem 1rem;
          border-radius: 0.5rem;
          margin: 1rem 0;
          overflow-x: auto;
        }
        .tiptap pre code {
          color: inherit;
          padding: 0;
          background: none;
          font-size: 0.875rem;
        }
        .tiptap code {
          background-color: rgba(97, 97, 97, 0.1);
          color: #616161;
          padding: 0.2em 0.4em;
          border-radius: 0.25rem;
          font-size: 0.875em;
        }
        .dark .tiptap code {
          background-color: rgba(255, 255, 255, 0.1);
          color: #e5e7eb;
        }
        /* Lowlight syntax highlighting basic styles */
        .hljs-comment, .hljs-quote { color: #6272a4; }
        .hljs-variable, .hljs-template-variable, .hljs-attribute, .hljs-tag, .hljs-name, .hljs-regexp, .hljs-link, .hljs-name, .hljs-selector-id, .hljs-selector-class { color: #f1fa8c; }
        .hljs-number, .hljs-meta, .hljs-built_in, .hljs-builtin-name, .hljs-literal, .hljs-type, .hljs-params { color: #bd93f9; }
        .hljs-string, .hljs-symbol, .hljs-bullet { color: #f1fa8c; }
        .hljs-title, .hljs-section { color: #50fa7b; }
        .hljs-keyword, .hljs-selector-tag { color: #ff79c6; }
        .hljs-emphasis { font-style: italic; }
        .hljs-strong { font-weight: bold; }
      `}} />
      {chapterContextMenu.visible && (
        <div 
          className="fixed z-50 bg-white dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-md shadow-lg py-1 w-32 overflow-hidden"
          style={{ top: chapterContextMenu.y, left: chapterContextMenu.x }}
        >
          {chapterContextMenu.id !== 'intro' && (
            <button 
              onClick={(e) => {
                e.stopPropagation();
                toggleChapterHidden(chapterContextMenu.id!);
              }}
              className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            >
              {chapters.find(c => c.id === chapterContextMenu.id)?.isHidden ? '显示' : '隐藏'}
            </button>
          )}
          <button 
            onClick={(e) => {
              e.stopPropagation();
              handleDeleteChapter(chapterContextMenu.id!);
            }}
            className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            删除
          </button>
        </div>
      )}
      
      {/* Left Sidebar */}
      <div className={`flex-shrink-0 overflow-hidden transition-all duration-500 ease-in-out relative z-20 ${isSidebarVisible ? 'w-[280px] border-r border-gray-200 dark:border-gray-800 opacity-100' : 'w-0 border-r-0 opacity-0 pointer-events-none'}`}>
        <div className="w-[280px] h-full flex flex-col bg-[#f0f0f0] dark:bg-[#252525]">
          
          {/* Top Icons */}
          <div 
            data-tauri-drag-region 
            onPointerDown={handleDragStart}
            className="h-10 flex items-center justify-end px-4 text-gray-500 dark:text-gray-400 relative"
          >
            <div className={`flex items-center space-x-1 pointer-events-auto transition-opacity duration-300 ${isSearching ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
              <button 
                onClick={() => setIsSearching(true)} 
                onPointerDown={(e) => e.stopPropagation()} 
                className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100 rounded-md transition-colors"
              >
                <Search size={16} strokeWidth={2} />
              </button>
              <div className="relative">
                <button 
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openIOWindow();
                  }}
                  className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100 rounded-md transition-colors"
                >
                  <Share size={16} strokeWidth={2} />
                </button>
              </div>
            </div>

            {/* Search Input Overlay */}
            <div className={`absolute inset-0 px-4 flex items-center transition-all duration-300 ${isSearching ? 'opacity-100 z-50 pointer-events-auto' : 'opacity-0 pointer-events-none z-[-1]'}`}>
              <div className="flex-1 flex items-center bg-white dark:bg-[#1a1a1a] rounded-md px-2 py-1.5 border border-gray-200 dark:border-gray-700 shadow-sm mt-1">
                 <Search size={14} className="text-gray-400 mr-2 flex-shrink-0" />
                 <input 
                   autoFocus={isSearching}
                   type="text" 
                   value={searchQuery}
                   onChange={(e) => setSearchQuery(e.target.value)}
                   className="w-full bg-transparent border-none outline-none text-[13px] text-gray-900 dark:text-gray-100 placeholder-gray-400"
                   placeholder="全书搜索..."
                 />
                 <button 
                   onPointerDown={(e) => e.stopPropagation()}
                   onClick={(e) => { e.stopPropagation(); setIsSearching(false); setSearchQuery(''); setSearchResults([]); }} 
                   className="p-1 ml-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-sm transition-colors flex-shrink-0 cursor-pointer"
                 >
                   <X size={14} />
                 </button>
              </div>
            </div>
          </div>

          {/* Book Info */}
          <div className="px-5 py-4 flex items-center justify-between transition-colors shadow-[0_4px_6px_-1px_rgba(0,0,0,0.05),0_2px_4px_-1px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_6px_-1px_rgba(0,0,0,0.3),0_2px_4px_-1px_rgba(0,0,0,0.2)] z-10 border-b border-gray-200/50 dark:border-gray-800/50">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-14 bg-blue-300 rounded shadow-sm overflow-hidden flex items-center justify-center relative">
                <div className={`absolute inset-0 ${project?.coverColor || 'bg-gradient-to-b from-blue-300 to-blue-500'}`}></div>
                <span className="text-[8px] text-white font-bold leading-tight text-center relative z-10 px-1 break-words w-full main-title-fix">
                  {epubInforms.bookName || '未知书籍'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-bold text-sm text-gray-900 dark:text-gray-100 max-w-[120px] truncate main-title-fix" title={epubInforms.bookName}>
                  {epubInforms.bookName || '未知书籍'}
                </span>
                <span className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 max-w-[120px] truncate">{epubInforms.author || '未知作者'}</span>
              </div>
            </div>
            <button 
              onClick={() => setIsEpubModalOpen(true)}
              className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-md transition-all cursor-pointer"
            >
              <Info size={18} />
            </button>
          </div>

          {/* Chapter List or Search Results */}
          <div id="chapter-list-container" className="flex-1 overflow-y-auto mt-2 pb-4 custom-sidebar-scrollbar flex flex-col">
            {isSearching && searchQuery.trim() ? (
              <div className="flex flex-col px-2 space-y-1 relative">
                {searchResults.length > 0 ? (
                  searchResults.map((res, i) => (
                    <div 
                      key={i}
                      onClick={() => { 
                        setActiveChapterId(res.chapterId); 
                        if (res.matchIndex >= 0) {
                           setPendingScrollIndex({ chapterId: res.chapterId, matchIndex: res.matchIndex, query: searchQuery });
                        }
                      }}
                      className="flex flex-col px-4 py-2.5 rounded-md cursor-pointer text-left hover:bg-gray-200/50 dark:hover:bg-gray-700/30 transition-colors"
                    >
                      <span className="text-[13px] font-medium text-gray-900 dark:text-gray-100 truncate">{res.title}</span>
                      <span className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 break-words line-clamp-2">{res.excerpt}</span>
                    </div>
                  ))
                ) : (
                  <div className="text-center text-xs text-gray-400 mt-10">无匹配结果</div>
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-col px-2 space-y-0.5 flex-1 relative">
                  {chapters.map((chapter) => (
                    <div 
                      key={chapter.id}
                      data-chapter-id={chapter.id}
                      onPointerDown={(e) => handlePointerDown(chapter.id, e)}
                      onPointerMove={handleLocalPointerMove}
                      onPointerUp={handleLocalPointerUp}
                      onPointerCancel={handleLocalPointerUp}
                      onClick={() => setActiveChapterId(chapter.id)}
                      onContextMenu={(e) => handleChapterContextMenu(e, chapter.id)}
                      style={{ touchAction: 'none' }}
                      className={`flex items-center justify-between px-4 py-2.5 rounded-md cursor-pointer transition-all ${
                        activeChapterId === chapter.id 
                          ? 'bg-gray-200/80 dark:bg-gray-700/80 text-gray-900 dark:text-white font-medium' 
                          : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-gray-700/30'
                      } ${
                        draggedChapterId === chapter.id ? 'opacity-30 border border-dashed border-gray-400 dark:border-gray-500 bg-gray-100 dark:bg-gray-800' : ''
                      }`}
                    >
                      <span className={`text-[13px] truncate pr-4 pointer-events-none ${chapter.isHidden ? 'line-through text-gray-400 dark:text-gray-500' : ''}`} style={appSettings?.ui?.chapterNameFont ? { fontFamily: appSettings.ui.chapterNameFont } : {}}>{chapter.title}</span>
                      <span className="text-[11px] text-gray-400 dark:text-gray-500 flex-shrink-0 pointer-events-none">{chapter.wordCount}</span>
                    </div>
                  ))}
                </div>
                
                <div className="px-4 mt-2">
                  <button 
                    onClick={addNewChapter}
                    className="w-full flex items-center justify-center py-2 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-gray-200/50 dark:hover:bg-gray-700/30 rounded-md transition-colors"
                  >
                    <Plus size={16} className="mr-1" />
                    增加章节
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Floating Chapter Duplicate for Dragging */}
      {draggedChapterId && (
        <div 
          id="floating-drag-element"
          className="fixed z-[100] pointer-events-none flex items-center justify-between px-4 py-2.5 rounded-md bg-[#f0f0f0] dark:bg-[#252525] shadow-2xl ring-1 ring-gray-200 dark:ring-gray-700 opacity-95 transition-none"
          style={{
            left: dragPointerX,
            top: dragPointerY,
            transform: 'translate(-50%, -50%)',
            width: document.getElementById('chapter-list-container') ? `${document.getElementById('chapter-list-container')?.clientWidth! - 16}px` : 'auto',
          }}
        >
          <span className="text-[13px] truncate pr-4 text-gray-900 dark:text-gray-100 font-medium">
            {chapters.find(c => c.id === draggedChapterId)?.title}
          </span>
          <span className="text-[11px] text-gray-400 dark:text-gray-500 flex-shrink-0">
            {chapters.find(c => c.id === draggedChapterId)?.wordCount}
          </span>
        </div>
      )}

      {/* Main Content Area (Right) */}
      <div className="flex-1 flex flex-col relative bg-white dark:bg-[#1e1e1e]">
        
        {/* Hover Header & Window Controls */}
        <div 
          className={`absolute top-0 left-0 right-0 h-10 z-10 flex items-center justify-between px-4 transition-colors duration-300 ${isHoveringHeader ? 'bg-white dark:bg-[#1e1e1e]' : 'bg-transparent'}`}
          onMouseEnter={() => setIsHoveringHeader(true)}
          onMouseLeave={() => setIsHoveringHeader(false)}
        >
          {/* Drag Region covering the top edge */}
          <div 
            data-tauri-drag-region 
            onPointerDown={handleDragStart}
            className="absolute inset-0 cursor-default"
          />

          {/* Left: Sidebar toggle placeholder */}
          <div className="relative z-20 w-24 pointer-events-none">
          </div>

          {/* Center: Chapter Title (visible on hover) */}
          <div className={`relative z-20 flex-1 flex justify-center transition-opacity duration-300 pointer-events-none ${isHoveringHeader ? 'opacity-100' : 'opacity-0'}`}>
            <span className="text-sm text-gray-500 dark:text-gray-400 font-medium" style={{ fontFamily: 'var(--font-lxgw), sans-serif' }}>
              {chapterTitle || "标题"}
            </span>
          </div>

          {/* Right: Window Controls */}
          <div className={`relative z-20 flex items-center space-x-1 w-24 justify-end transition-opacity duration-300 ${isHoveringHeader ? 'opacity-100' : 'opacity-0'}`}>
            <button 
              onPointerDown={(e) => e.stopPropagation()}
              onClick={minimizeWindow}
              className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100 rounded-md transition-colors"
            >
              <Minus size={14} />
            </button>
            <button 
              onPointerDown={(e) => e.stopPropagation()}
              onClick={maximizeWindow}
              className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100 rounded-md transition-colors"
            >
              <Square size={12} />
            </button>
            <button 
              onPointerDown={(e) => e.stopPropagation()}
              onClick={closeWindow}
              className="p-2 text-gray-500 hover:bg-red-500 hover:text-white rounded-md transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Editor Content Area */}
        <div id="editor-scroll-container" className="flex-1 overflow-y-auto px-8 sm:px-12 md:px-16 pt-16 pb-20 no-scrollbar">
          <div className="max-w-4xl mx-auto relative">
            <div className="flex justify-between items-center mb-10">
              <input
                type="text"
                disabled={activeChapterId === 'intro'}
                className="w-full bg-transparent border-none outline-none text-4xl font-bold text-gray-900 dark:text-gray-100 placeholder-gray-400/50 dark:placeholder-gray-600/50 disabled:opacity-80"
                style={{ fontFamily: 'var(--font-lxgw), sans-serif' }}
                placeholder="标题"
                value={chapterTitle}
                onChange={(e) => {
                  setChapterTitle(e.target.value);
                  updateCurrentChapter({ title: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (editorMode === 'text') {
                      editor?.commands.focus();
                    } else {
                      document.getElementById('markdown-editor')?.focus();
                    }
                  }
                }}
              />
            </div>
            
            <div className="relative min-h-[500px]">
              {editorMode === 'text' ? (
                <div style={{
                  fontSize: appSettings?.ui?.fontSize ? `${appSettings.ui.fontSize}px` : undefined,
                  fontWeight: appSettings?.ui?.fontWeight && appSettings.ui.fontWeight !== 'normal' ? appSettings.ui.fontWeight : undefined
                }}>
                  <EditorContent editor={editor} />
                </div>
              ) : (
                <textarea
                  id="markdown-editor"
                  className="w-full h-full min-h-[500px] bg-transparent resize-none focus:outline-none space-y-4 text-[15px] leading-relaxed text-gray-800 dark:text-gray-300 font-mono no-scrollbar overflow-hidden"
                  style={appSettings?.ui?.sourceCodeFont ? { fontFamily: appSettings.ui.sourceCodeFont } : {}}
                  value={contentMD}
                  onChange={(e) => {
                    const md = e.target.value;
                    const currentId = activeChapterIdRef.current;
                    
                    requestAnimationFrame(() => {
                      const prevScrollTop = document.getElementById('editor-scroll-container')?.scrollTop;
                      e.target.style.height = 'auto';
                      e.target.style.height = e.target.scrollHeight + 'px';
                      if (prevScrollTop !== undefined) {
                         document.getElementById('editor-scroll-container')!.scrollTop = prevScrollTop;
                      }
                    });
                    
                    setContentMD(md);
                    
                    const flush = () => {
                      updateChapterById(currentId, { content: md, wordCount: md.length });
                      flushTextareaUpdateRef.current = null;
                    };
                    
                    flushTextareaUpdateRef.current = flush;

                    if (textareaUpdateTimerRef.current) clearTimeout(textareaUpdateTimerRef.current);
                    textareaUpdateTimerRef.current = setTimeout(() => {
                      flush();
                    }, 500);
                  }}
                  placeholder="在这里输入 Markdown..."
                />
              )}
            </div>
          </div>
        </div>

        {/* Fixed Bottom Bar: Mode Indicator & Word Count */}
        <div className="absolute left-0 right-0 bottom-0 h-10 z-10 flex items-center justify-between px-6 bg-white dark:bg-[#1e1e1e] border-t border-gray-200/50 dark:border-gray-800/50 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.02)]">
          <div className="flex items-center space-x-2 font-mono select-none -mt-0.5">
            <span className="text-xs text-gray-400">{editorMode === 'markdown' ? '源代码模式' : '文本模式'}</span>
            <span className="text-[11px] text-gray-400 opacity-50 px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800">Ctrl+/</span>
          </div>
          <div className="flex items-center -mt-0.5">
            <span className="text-xs font-mono text-gray-400 select-none">{currentChapter.wordCount} 字</span>
          </div>
        </div>

      </div>
      {/* EPUB Info Modal Overlay */}
      {isEpubModalOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/40 dark:bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#252525] rounded-xl shadow-2xl w-full max-w-[600px] max-h-[90vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-800">
            <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50 dark:bg-[#1e1e1e]">
              <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">书籍信息设置 (Metadata)</h2>
              <button onClick={() => setIsEpubModalOpen(false)} className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors">
                <X size={20} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto custom-sidebar-scrollbar flex-1 flex flex-col md:flex-row gap-6">
              {/* Cover Image Section */}
              <div className="flex flex-col items-center gap-3 w-full md:w-1/3">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 w-full text-left">书籍封面</label>
                <div 
                  className="w-full aspect-[2/3] bg-gray-100 dark:bg-[#1a1a1a] rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-700 flex flex-col items-center justify-center relative overflow-hidden group cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                  onClick={() => {
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = 'image/png, image/jpeg, image/jpg, image/webp';
                    input.onchange = (e) => {
                      const file = (e.target as HTMLInputElement).files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (event) => {
                          setEpubInforms({...epubInforms, coverImage: event.target?.result as string});
                        };
                        reader.readAsDataURL(file);
                      }
                    };
                    input.click();
                  }}
                >
                  {epubInforms.coverImage ? (
                    <>
                      <img src={epubInforms.coverImage} alt="Cover" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="text-white text-sm font-medium flex items-center gap-1">
                          <Upload size={16} /> 更换封面
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center text-gray-400 dark:text-gray-500">
                      <ImageIcon size={32} className="mb-2 opacity-50" />
                      <span className="text-xs font-medium">点击上传封面</span>
                      <span className="text-[10px] mt-1 opacity-70">PNG / JPG / WEBP</span>
                      <span className="text-[10px] mt-0.5 opacity-60">推荐尺寸: 600×900 (2:3)</span>
                    </div>
                  )}
                </div>
                {epubInforms.coverImage && (
                  <button 
                    onClick={() => setEpubInforms({...epubInforms, coverImage: undefined})}
                    className="text-xs text-red-500 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300 transition-colors mt-1"
                  >
                    移除封面
                  </button>
                )}
              </div>

              {/* Metadata Fields Section */}
              <div className="flex-1 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">书名 (Title) <span className="text-red-500">*</span></label>
                    <input type="text" placeholder="输入书名" value={epubInforms.bookName} onChange={e => setEpubInforms({...epubInforms, bookName: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">作者 (Author)</label>
                    <input type="text" placeholder="输入作者" value={epubInforms.author} onChange={e => setEpubInforms({...epubInforms, author: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">语言 (Language)</label>
                    <input type="text" placeholder="如 zh-CN, en" value={epubInforms.language || ''} onChange={e => setEpubInforms({...epubInforms, language: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">出版商 (Publisher)</label>
                    <input type="text" placeholder="输入出版商" value={epubInforms.publisher || ''} onChange={e => setEpubInforms({...epubInforms, publisher: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">出版日期 (Date)</label>
                    <input type="text" placeholder="如 2024-01-01" value={epubInforms.publishedDate || ''} onChange={e => setEpubInforms({...epubInforms, publishedDate: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">标识符 (Identifier / ISBN)</label>
                    <input type="text" placeholder="如 ISBN: 978-xxx..." value={epubInforms.identifier || ''} onChange={e => setEpubInforms({...epubInforms, identifier: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">标签 / 分类 (Tags)</label>
                    <input type="text" placeholder="用逗号分隔，如：科幻, 冒险" value={epubInforms.tags} onChange={e => setEpubInforms({...epubInforms, tags: e.target.value})} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-gray-100" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">简介 (Description)</label>
                    <textarea placeholder="输入书籍简介..." value={epubInforms.description} onChange={e => setEpubInforms({...epubInforms, description: e.target.value})} rows={4} className="w-full px-3 py-2 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none text-gray-900 dark:text-gray-100" />
                  </div>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 bg-gray-50 dark:bg-[#1e1e1e] flex justify-end space-x-3 border-t border-gray-100 dark:border-gray-800">
              <button onClick={() => setIsEpubModalOpen(false)} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-md transition-colors">取消</button>
              <button onClick={() => { saveProjectData(); setIsEpubModalOpen(false); }} className="px-4 py-2 text-sm font-medium text-white bg-blue-500 hover:bg-blue-600 rounded-md transition-colors">保存并关闭</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
