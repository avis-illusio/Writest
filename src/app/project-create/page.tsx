"use client";

import { useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { emit } from "@tauri-apps/api/event";
import { X, Book, Folder } from "lucide-react";
import { saveProject, Project, getProjects } from "@/lib/storage";

export default function ProjectCreatePage() {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  // Type is now fixed to "book"
  const type = "book";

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

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    
    // Check for duplicate names
    const existingProjects = await getProjects();
    if (existingProjects.some(p => p.name === trimmedName)) {
      setError("书籍名称已存在，请换一个名称");
      return;
    }
    setError("");
    
    const newProject: Project = {
      id: `proj-${Date.now()}`,
      name: name.trim(),
      type: type,
      createdAt: Date.now(),
      lastEditedAt: Date.now(),
    };

    await saveProject(newProject);
    
    // Close this window and optionally open the new project window
    if (isTauri()) {
      // Notify main window to refresh projects
      await emit('project-created');
      
      // You could open the editor window here
      try {
        new WebviewWindow(`editor-${newProject.id}`, {
          url: `/project?id=${newProject.id}`,
          title: `编辑 - ${newProject.name}`,
          width: 800,
          height: 600,
          decorations: false,
        });
      } catch (e) {
        console.error(e);
      }
      await getCurrentWindow().close();
    } else {
      window.close();
    }
  };

  const handleDragStart = (e: React.PointerEvent) => {
    if (isTauri()) {
      getCurrentWindow().startDragging();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCreate();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeWindow();
    }
  };

  return (
    <div 
      className="flex flex-col h-screen bg-[#f5f5f5] dark:bg-[#1a1a1a] text-gray-900 dark:text-gray-100 font-sans select-none overflow-hidden rounded-lg"
      onKeyDown={handleKeyDown}
    >
      {/* Title Bar */}
      <div 
        data-tauri-drag-region 
        onPointerDown={handleDragStart}
        className="h-10 flex items-center justify-between px-4 bg-white dark:bg-[#252525] border-b border-gray-200 dark:border-gray-800"
      >
        <div className="pointer-events-none">
          <span className="text-sm font-medium main-title-fix">新建项目</span>
        </div>
        <div className="flex items-center space-x-1">
          <button 
            onPointerDown={(e) => e.stopPropagation()}
            onClick={closeWindow}
            className="p-1.5 hover:bg-red-500 hover:text-white dark:hover:bg-red-600 rounded-md transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col p-6">
        <div className="mb-4">
          <label className="block text-sm font-medium mb-2 text-gray-700 dark:text-gray-300">项目名称</label>
          <input 
            type="text" 
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError("");
            }}
            placeholder="输入书籍名称..."
            className={`w-full px-3 py-2 bg-white dark:bg-[#2a2a2a] border rounded-md focus:outline-none focus:ring-2 text-sm ${error ? 'border-red-500 focus:ring-red-500' : 'border-gray-300 dark:border-gray-700 focus:ring-blue-500'}`}
            autoFocus
          />
          {error && <p className="text-red-500 text-xs mt-1.5">{error}</p>}
        </div>

        <div className="mt-auto flex justify-end space-x-3">
          <button 
            onClick={closeWindow}
            className="flex items-center px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-[#2a2a2a] rounded-md transition-colors"
          >
            取消
            <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-gray-200 dark:bg-gray-700 rounded text-gray-500 dark:text-gray-400">ESC</span>
          </button>
          <button 
            onClick={handleCreate}
            disabled={!name.trim()}
            className="flex items-center px-4 py-2 text-sm font-medium text-white bg-blue-500 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors shadow-sm"
          >
            创建
            <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-blue-400 dark:bg-blue-800 rounded text-blue-50 dark:text-blue-200">Enter</span>
          </button>
        </div>
      </main>
    </div>
  );
}
