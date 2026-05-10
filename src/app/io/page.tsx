"use client";

import { useEffect, useState, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { Minus, Square, X, Download, Upload, FileText, Book, Archive, Lock } from "lucide-react";
import { getProjects, Project } from '@/lib/storage';
import { readTextFile, exists, writeFile } from '@tauri-apps/plugin-fs';
import { save } from '@tauri-apps/plugin-dialog';
import JSZip from 'jszip';
import { ZipWriter, Uint8ArrayWriter, TextReader, ZipReader, Uint8ArrayReader, TextWriter } from '@zip.js/zip.js';
import { marked } from 'marked';
import TurndownService from 'turndown';

type Tab = 'export' | 'import';
type ExportFormat = 'TXT' | 'EPUB' | 'WPO';

type ChapterInfo = {
  id: string;
  title: string;
  filename: string;
  isHidden?: boolean;
};

export default function IOPage() {
  const [activeTab, setActiveTab] = useState<Tab>('export');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [chapters, setChapters] = useState<ChapterInfo[]>([]);
  const [epubInforms, setEpubInforms] = useState<any>({});
  const [isLoaded, setIsLoaded] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('WPO');
  const [password, setPassword] = useState('');
  
  const [importStatus, setImportStatus] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const init = async () => {
      const params = new URLSearchParams(window.location.search);
      const id = params.get('id');
      if (id) {
        setProjectId(id);
        const projects = await getProjects();
        const found = projects.find(p => p.id === id);
        if (found) {
          setProject(found);
          if (found.path) {
            const informPath = `${found.path}/inform.json`;
            if (await exists(informPath)) {
              try {
                const informData = await readTextFile(informPath);
                const parsed = JSON.parse(informData);
                setChapters(parsed.chapters || []);
                setEpubInforms(parsed.epub_informs || {});
              } catch(e) {
                console.error("Failed to load inform.json", e);
              }
            }
          }
        }
      }
      setIsLoaded(true);
    };
    init();
  }, []);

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

  const handleFileDrop = async (file: File) => {
    if (!project?.path) return;
    setImportStatus('正在读取文件...');
    
    try {
      const arrayBuffer = await file.arrayBuffer();
      const uint8Array = new Uint8Array(arrayBuffer);
      const isWPO = file.name.endsWith('.wpo');
      const isEPUB = file.name.endsWith('.epub');

      if (isWPO) {
        setImportStatus('正在解析 WPO 文件...');
        const zipReader = new ZipReader(new Uint8ArrayReader(uint8Array));
        const entries = await zipReader.getEntries();
        
        let informEntry = entries.find(e => e.filename === 'inform.json');
        if (!informEntry) {
          throw new Error('无效的 WPO 文件 (缺失 inform.json)');
        }
        
        let informText;
        try {
          informText = await (informEntry as any).getData(new TextWriter());
        } catch (err: any) {
          if (err.message.includes('password') || err.message.includes('encrypted')) {
            throw new Error('密码错误或文件已加密');
          }
          throw err;
        }

        const parsedInform = JSON.parse(informText);
        const importedChapters = parsedInform.chapters || [];
        
        let addedCount = 0;
        for (const c of importedChapters) {
          if (c.id === 'intro') continue;
          const entry = entries.find(e => e.filename === c.filename);
          if (entry) {
            // 强制类型断言为文件条目
            const mdContent = await (entry as any).getData(new TextWriter());
            // Create new unique ID to avoid conflict
            const newId = `chapter-${Date.now()}-${Math.random().toString(36).substring(7)}`;
            const newFilename = `${c.title}-${newId}.md`;
            await writeFile(`${project.path}/${newFilename}`, new TextEncoder().encode(mdContent));
            
            chapters.push({
              id: newId,
              title: c.title,
              filename: newFilename,
              isHidden: c.isHidden || false
            });
            addedCount++;
          }
        }

        // Save updated inform.json
        const currentInformData = await readTextFile(`${project.path}/inform.json`);
        const currentInform = JSON.parse(currentInformData);
        currentInform.chapters = chapters;
        await writeFile(`${project.path}/inform.json`, new TextEncoder().encode(JSON.stringify(currentInform, null, 2)));
        
        setImportStatus(`成功导入 ${addedCount} 个章节`);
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
        
        // Very basic parsing for spine and manifest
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

        const turndownService = new TurndownService({
          headingStyle: 'atx',
          codeBlockStyle: 'fenced'
        });

        let addedCount = 0;
        for (let i = 0; i < spineIds.length; i++) {
          const id = spineIds[i];
          const href = manifestMap[id];
          if (!href) continue;
          
          const fullPath = opfDir ? `${opfDir}/${href}` : href;
          const htmlFile = zip.file(fullPath);
          if (htmlFile) {
            const htmlStr = await htmlFile.async("string");
            
            // Extract title from <title> if possible
            let title = `导入章节 ${i+1}`;
            const titleMatch = htmlStr.match(/<title[^>]*>([^<]+)<\/title>/i);
            if (titleMatch) {
              title = titleMatch[1].trim();
            }

            // Extract body content
            let bodyHtml = htmlStr;
            const bodyMatch = htmlStr.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
            if (bodyMatch) {
              bodyHtml = bodyMatch[1];
            }

            const mdContent = turndownService.turndown(bodyHtml);
            
            const newId = `chapter-${Date.now()}-${Math.random().toString(36).substring(7)}`;
            const newFilename = `导入-${title}-${newId}.md`;
            
            await writeFile(`${project.path}/${newFilename}`, new TextEncoder().encode(mdContent));
            
            chapters.push({
              id: newId,
              title: title,
              filename: newFilename,
              isHidden: false
            });
            addedCount++;
          }
        }

        // Save updated inform.json
        const currentInformData = await readTextFile(`${project.path}/inform.json`);
        const currentInform = JSON.parse(currentInformData);
        currentInform.chapters = chapters;
        await writeFile(`${project.path}/inform.json`, new TextEncoder().encode(JSON.stringify(currentInform, null, 2)));

        setImportStatus(`成功导入 ${addedCount} 个章节`);
      } else {
        throw new Error('不支持的文件格式');
      }

    } catch (e: any) {
      console.error(e);
      setImportStatus(`导入失败: ${e.message}`);
    }
  };

  const handleExport = async () => {
    if (!project?.path) return;

    try {
      const bookName = epubInforms.bookName || project.name || 'book';

      if (exportFormat === 'TXT') {
        let content = '';
        if (epubInforms.bookName) content += `${epubInforms.bookName}\n`;
        if (epubInforms.author) content += `作者：${epubInforms.author}\n`;
        if (epubInforms.description) content += `简介：\n${epubInforms.description}\n`;
        content += '\n====================\n\n';

        const txtChapters = chapters.filter(c => !c.isHidden);
        for (const c of txtChapters) {
          const chapterPath = `${project.path}/${c.filename}`;
          if (await exists(chapterPath)) {
            const mdContent = await readTextFile(chapterPath);
            content += `\n\n${c.title}\n\n`;
            // Simple MD to TXT (strip basic markdown)
            const txt = mdContent
              .replace(/#+\s/g, '')
              .replace(/\*\*/g, '')
              .replace(/\*/g, '')
              .replace(/_ /g, '')
              .replace(/`/g, '');
            content += txt;
          }
        }

        if (isTauri()) {
          const savePath = await save({
            filters: [{ name: 'Text Document', extensions: ['txt'] }],
            defaultPath: `${bookName}.txt`
          });
          if (savePath) {
            await writeFile(savePath, new TextEncoder().encode(content));
            console.log('TXT Exported successfully');
          }
        } else {
          const blob = new Blob([content], { type: "text/plain" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${bookName}.txt`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          console.log('TXT Exported successfully');
        }
      }
      else if (exportFormat === 'EPUB') {
        const zip = new JSZip();

        // 1. mimetype
        zip.file("mimetype", "application/epub+zip", { compression: "STORE" });

        // 2. META-INF/container.xml
        zip.file("META-INF/container.xml", `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);

        // 3. OEBPS/content.opf
        let manifest = '';
        let spine = '';
        
        // Include intro chapter in EPUB if it exists and is not hidden
        const epubChapters = chapters.filter(c => !c.isHidden);
        
        manifest += `    <item id="toc" href="Text/toc.html" media-type="application/xhtml+xml" properties="nav"/>\n`;

        epubChapters.forEach((c, i) => {
          manifest += `    <item id="chapter${i}" href="Text/${c.id}.html" media-type="application/xhtml+xml"/>\n`;
        });

        let hasIntro = false;
        epubChapters.forEach((c, i) => {
          if (c.id === 'intro') {
            hasIntro = true;
            spine += `    <itemref idref="chapter${i}"/>\n`;
            spine += `    <itemref idref="toc"/>\n`;
          } else {
            spine += `    <itemref idref="chapter${i}"/>\n`;
          }
        });

        if (!hasIntro) {
          spine = `    <itemref idref="toc"/>\n` + spine;
        }

        const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${epubInforms.bookName || '未知书籍'}</dc:title>
    <dc:creator>${epubInforms.author || '未知作者'}</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:identifier id="BookId">urn:uuid:${Date.now()}</dc:identifier>
    <dc:description>${epubInforms.description || ''}</dc:description>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
${manifest}  </manifest>
  <spine toc="ncx">
${spine}  </spine>
</package>`;
        zip.file("OEBPS/content.opf", contentOpf);

        // 4. OEBPS/toc.ncx
        let navPoints = '';
        
        let playOrder = 1;
        
        let hasIntroInNav = false;
        
        epubChapters.forEach((c, i) => {
          if (c.id === 'intro') {
            hasIntroInNav = true;
            navPoints += `    <navPoint id="navPoint-${i+1}" playOrder="${playOrder++}">
      <navLabel><text>${c.title}</text></navLabel>
      <content src="Text/${c.id}.html"/>
    </navPoint>\n`;
            
            navPoints += `    <navPoint id="navPoint-toc" playOrder="${playOrder++}">
      <navLabel><text>目录</text></navLabel>
      <content src="Text/toc.html"/>
    </navPoint>\n`;
          } else {
            navPoints += `    <navPoint id="navPoint-${i+1}" playOrder="${playOrder++}">
      <navLabel><text>${c.title}</text></navLabel>
      <content src="Text/${c.id}.html"/>
    </navPoint>\n`;
          }
        });
        
        if (!hasIntroInNav) {
           navPoints = `    <navPoint id="navPoint-toc" playOrder="1">
      <navLabel><text>目录</text></navLabel>
      <content src="Text/toc.html"/>
    </navPoint>\n` + navPoints;
        }

        const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${Date.now()}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${epubInforms.bookName || '未知书籍'}</text></docTitle>
  <navMap>
${navPoints}  </navMap>
</ncx>`;
        zip.file("OEBPS/toc.ncx", tocNcx);

        let tocHtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>目录</title>
  <style>
    body { font-family: serif; line-height: 1.6; padding: 2em; }
    h1 { text-align: center; margin-bottom: 1.5em; font-size: 1.8em; }
    ul { list-style-type: none; padding: 0; margin-top: 1em; }
    li { margin: 0.2em 0; font-size: 1.25em; }
    a { text-decoration: none; color: #000; display: block; padding: 0.5em; }
  </style>
</head>
<body>
  <h1>目录</h1>
  <nav epub:type="toc" id="toc">
    <ul>\n`;
        epubChapters.forEach((c) => {
          if (c.id !== 'intro') {
            tocHtml += `      <li><a href="${c.id}.html">${c.title}</a></li>\n`;
          }
        });
        tocHtml += `    </ul>
  </nav>
</body>
</html>`;
        zip.file("OEBPS/Text/toc.html", tocHtml);

        // 5. OEBPS/Text/*.html
        for (const c of epubChapters) {
          const chapterPath = `${project.path}/${c.filename}`;
          let mdContent = '';
          if (await exists(chapterPath)) {
            mdContent = await readTextFile(chapterPath);
          }
          let htmlContent = marked.parse(mdContent) as string;
          
          const htmlFile = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>${c.title}</title>
  <style>
    body { font-family: serif; line-height: 1.6; padding: 2em; }
    h1 { text-align: center; margin-bottom: 1.5em; }
    p { text-indent: 2em; margin: 0.5em 0; }
  </style>
</head>
<body>
  <h1>${c.title}</h1>
  ${htmlContent}
</body>
</html>`;
          zip.file(`OEBPS/Text/${c.id}.html`, htmlFile);
        }

        const content = await zip.generateAsync({ type: "uint8array" });
        if (isTauri()) {
          const savePath = await save({
            filters: [{ name: 'EPUB', extensions: ['epub'] }],
            defaultPath: `${bookName}.epub`
          });
          if (savePath) {
            await writeFile(savePath, content);
            console.log('EPUB Exported successfully');
          }
        } else {
          // Fix TypeScript warning for Uint8Array in Blob
          const blob = new Blob([content.buffer as ArrayBuffer], { type: "application/epub+zip" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${bookName}.epub`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          console.log('EPUB Exported successfully');
        }
      }
      else if (exportFormat === 'WPO') {
        const zipWriter = new ZipWriter(new Uint8ArrayWriter(), {
          password: password ? password : undefined,
          // encryptionMethod: password ? "ZipCrypto" : undefined
        });

        const informPath = `${project.path}/inform.json`;
        if (await exists(informPath)) {
          const informData = await readTextFile(informPath);
          await zipWriter.add("inform.json", new TextReader(informData));
        }

        for (const c of chapters) {
          const chapterPath = `${project.path}/${c.filename}`;
          if (await exists(chapterPath)) {
            const mdContent = await readTextFile(chapterPath);
            await zipWriter.add(c.filename, new TextReader(mdContent));
          }
        }

        const content = await zipWriter.close();
        if (isTauri()) {
          const savePath = await save({
            filters: [{ name: 'Writest Project Original', extensions: ['wpo'] }],
            defaultPath: `${bookName}.wpo`
          });
          if (savePath) {
            await writeFile(savePath, content);
            console.log('WPO Exported successfully');
          }
        } else {
          // Fix TypeScript warning for Uint8Array in Blob
          const blob = new Blob([content.buffer as ArrayBuffer], { type: "application/zip" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${bookName}.wpo`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          console.log('WPO Exported successfully');
        }
      }

    } catch (e) {
      console.error("Export failed:", e);
    }
  };

  if (!isLoaded) return <div className="h-screen w-full bg-white dark:bg-[#1a1a1a]" />;

  return (
    <div className="flex flex-col h-screen bg-white dark:bg-[#1a1a1a] text-gray-900 dark:text-gray-100 font-sans select-none overflow-hidden rounded-lg">
      {/* Custom Title Bar */}
      <div 
        data-tauri-drag-region 
        onPointerDown={handleDragStart}
        className="h-10 flex items-center justify-between px-4 bg-[#f0f0f0] dark:bg-[#252525] border-b border-gray-200 dark:border-gray-800 shrink-0"
      >
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300 pointer-events-none main-title-fix">
          导出 - {project?.name || '未知项目'}
        </span>
        <div className="flex items-center space-x-2 pointer-events-auto">
          <button onPointerDown={(e) => e.stopPropagation()} onClick={closeWindow} className="p-1 hover:bg-red-500 hover:text-white rounded transition-colors text-gray-500">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-md mx-auto space-y-6">
          <div>
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">选择导出格式</h3>
            <div className="grid grid-cols-3 gap-3">
              <button
                onClick={() => setExportFormat('WPO')}
                className={`flex flex-col items-center p-4 rounded-lg border-2 transition-all ${
                  exportFormat === 'WPO' 
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400' 
                    : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                }`}
              >
                <Archive size={24} className="mb-2" />
                <span className="text-sm font-medium">WPO</span>
                <span className="text-[10px] opacity-70 mt-1">项目源文件</span>
              </button>
              <button
                onClick={() => setExportFormat('EPUB')}
                className={`flex flex-col items-center p-4 rounded-lg border-2 transition-all ${
                  exportFormat === 'EPUB' 
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400' 
                    : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                }`}
              >
                <Book size={24} className="mb-2" />
                <span className="text-sm font-medium">EPUB</span>
                <span className="text-[10px] opacity-70 mt-1">电子书</span>
              </button>
              <button
                onClick={() => setExportFormat('TXT')}
                className={`flex flex-col items-center p-4 rounded-lg border-2 transition-all ${
                  exportFormat === 'TXT' 
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400' 
                    : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                }`}
              >
                <FileText size={24} className="mb-2" />
                <span className="text-sm font-medium">TXT</span>
                <span className="text-[10px] opacity-70 mt-1">纯文本</span>
              </button>
            </div>
          </div>

          {exportFormat === 'WPO' && (
            <div className="p-4 bg-gray-50 dark:bg-[#252525] rounded-lg border border-gray-200 dark:border-gray-800 space-y-3">
              <div className="flex items-center space-x-2 text-sm text-gray-700 dark:text-gray-300">
                <Lock size={16} />
                <span className="font-medium">加密保存 (可选)</span>
              </div>
              <input
                type="password"
                placeholder="留空则不加密"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
              <p className="text-[11px] text-gray-500">
                设置密码后，WPO源文件将被加密。导入时需要输入密码才能读取内容。
              </p>
            </div>
          )}

          <button 
            onClick={handleExport}
            className="w-full py-3 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors flex items-center justify-center space-x-2"
          >
            <Download size={18} />
            <span>立即导出</span>
          </button>
        </div>
      </div>
    </div>
  );
}
