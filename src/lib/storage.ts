import { exists, mkdir, readTextFile, writeTextFile, remove, BaseDirectory } from '@tauri-apps/plugin-fs';
import { isTauri } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';

// Ensure proper path handling regardless of platform specifics, use Tauri's resolution if possible or consistent formatting
const BASE_DIR = 'D:/.writest';
const SETTINGS_FILE = `${BASE_DIR}/settings.json`;
const PROJECTS_FILE = `${BASE_DIR}/projects.json`;
const BOOKS_DIR = `${BASE_DIR}/books`;

export interface Addon {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  description?: string;
  css?: string;
  js?: string;
  fonts?: string[];
  languages?: { code: string; label: string; }[];
}

export interface AppSettings {
  theme: 'light' | 'dark';
  viewMode: 'grid' | 'list';
  ui?: {
    light_or_dark: 'light' | 'dark';
    language?: string;
    fontSize?: number;
    fontWeight?: string;
    bookTitleFont?: string;
    editorFont?: string;
    sourceCodeFont?: string;
    chapterNameFont?: string;
  };
  dev?: {
    enableJavascript?: boolean;
    addonNetworkAccess?: boolean;
  };
  style?: {
    customCSS?: string;
  };
  addons?: Addon[];
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  lastEditedAt: number;
  coverColor?: string;
  type: 'book' | 'folder'; // simplified type
  progress?: number; // mock progress
  path?: string; // Book's specific storage location
  order?: number; // Layout order in main interface
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  viewMode: 'grid',
  ui: {
    light_or_dark: 'light',
    language: 'zh-CN',
    fontSize: 15,
    fontWeight: 'normal',
    bookTitleFont: 'var(--font-lxgw), sans-serif',
    editorFont: 'var(--font-lxgw), sans-serif',
    sourceCodeFont: 'Consolas, monospace',
    chapterNameFont: 'var(--font-lxgw), sans-serif',
  },
  dev: {
    enableJavascript: false,
    addonNetworkAccess: false,
  },
  style: {
    customCSS: '',
  },
  addons: [],
};

export async function initStorage() {
  if (!isTauri()) return;
  
  try {
    // 1. Ensure base directory exists
    const baseExists = await exists(BASE_DIR);
    console.log("Checking BASE_DIR:", BASE_DIR, "Exists:", baseExists);
    if (!baseExists) {
      console.log("Creating BASE_DIR");
      await mkdir(BASE_DIR, { recursive: true });
    }

    // 2. Ensure books directory exists
    const booksExists = await exists(BOOKS_DIR);
    console.log("Checking BOOKS_DIR:", BOOKS_DIR, "Exists:", booksExists);
    if (!booksExists) {
      console.log("Creating BOOKS_DIR");
      await mkdir(BOOKS_DIR, { recursive: true });
    }

    // 3. Ensure settings.json exists and has ui.light_or_dark
    const settingsExists = await exists(SETTINGS_FILE);
    console.log("Checking SETTINGS_FILE:", SETTINGS_FILE, "Exists:", settingsExists);
    if (!settingsExists) {
      console.log("Creating SETTINGS_FILE");
      await writeTextFile(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
    } else {
      // Migrate existing settings to ensure ui.light_or_dark exists
      try {
        const data = await readTextFile(SETTINGS_FILE);
        const currentSettings = JSON.parse(data) as AppSettings;
        if (!currentSettings.ui || !currentSettings.ui.light_or_dark) {
          const updatedSettings = {
            ...currentSettings,
            ui: {
              ...currentSettings.ui,
              light_or_dark: currentSettings.theme || 'light'
            }
          };
          await writeTextFile(SETTINGS_FILE, JSON.stringify(updatedSettings, null, 2));
        }
      } catch (e) {
        console.error("Failed to migrate settings:", e);
      }
    }

    // 4. Ensure projects.json exists
    const projectsExists = await exists(PROJECTS_FILE);
    console.log("Checking PROJECTS_FILE:", PROJECTS_FILE, "Exists:", projectsExists);
    if (!projectsExists) {
      console.log("Creating PROJECTS_FILE");
      await writeTextFile(PROJECTS_FILE, JSON.stringify([], null, 2));
    }
  } catch (error) {
    console.error("Failed to initialize storage:", error);
  }
}

export const getSettings = async (): Promise<AppSettings> => {
  if (!isTauri()) return DEFAULT_SETTINGS;
  try {
    const { BaseDirectory, exists, readTextFile } = await import('@tauri-apps/plugin-fs');
    if (await exists(SETTINGS_FILE, { baseDir: BaseDirectory.AppData })) {
      const data = await readTextFile(SETTINGS_FILE, { baseDir: BaseDirectory.AppData });
      if (!data || data.trim() === '') {
        return DEFAULT_SETTINGS;
      }
      return JSON.parse(data) as AppSettings;
    }
  } catch (error) {
    console.error("Failed to read settings:", error);
  }
  return DEFAULT_SETTINGS;
};

export async function saveSettings(settings: Partial<AppSettings>) {
  if (!isTauri()) return;
  try {
    const current = await getSettings();
    const updated = { ...current, ...settings };
    // Always create parent directories first
    const { BaseDirectory, mkdir, writeTextFile } = await import('@tauri-apps/plugin-fs');
    await mkdir('', { baseDir: BaseDirectory.AppData, recursive: true });
    
    await writeTextFile(SETTINGS_FILE, JSON.stringify(updated, null, 2), { baseDir: BaseDirectory.AppData });
    
    // Notify other windows/components
    const { emit } = await import('@tauri-apps/api/event');
    await emit('settings-updated');
  } catch (error) {
    console.error("Failed to save settings:", error);
  }
}

export async function getProjects(): Promise<Project[]> {
  if (!isTauri()) return [];
  try {
    const data = await readTextFile(PROJECTS_FILE);
    return JSON.parse(data) as Project[];
  } catch (error) {
    console.error("Failed to read projects:", error);
    return [];
  }
}

export async function saveProject(project: Project) {
  if (!isTauri()) return;
  try {
    const projects = await getProjects();
    const existingIndex = projects.findIndex(p => p.id === project.id);
    if (existingIndex >= 0) {
      projects[existingIndex] = project;
    } else {
      projects.push(project);
      // Ensure book subfolder exists using the project name instead of id
      // Sanitize the name to be a valid folder name
      const sanitizedName = project.name.replace(/[<>:"/\\|?*]+/g, '_');
      await mkdir(`${BOOKS_DIR}/${sanitizedName}`, { recursive: true });
      project.path = `${BOOKS_DIR}/${sanitizedName}`; // save the path for future reference
    }
    await writeTextFile(PROJECTS_FILE, JSON.stringify(projects, null, 2));
  } catch (error) {
    console.error("Failed to save project:", error);
  }
}

export async function deleteProject(projectId: string) {
  if (!isTauri()) return;
  try {
    const projects = await getProjects();
    const projectToDelete = projects.find(p => p.id === projectId);
    
    if (projectToDelete) {
      // First delete the associated folder if we can determine its path
      const folderPath = projectToDelete.path || `${BOOKS_DIR}/${projectToDelete.id}`;
      try {
        const folderExists = await exists(folderPath);
        if (folderExists) {
          await remove(folderPath, { recursive: true });
        }
      } catch (fsError) {
        console.error(`Failed to delete folder for project ${projectId}:`, fsError);
      }
    }

    const updatedProjects = projects.filter(p => p.id !== projectId);
    await writeTextFile(PROJECTS_FILE, JSON.stringify(updatedProjects, null, 2));
  } catch (error) {
    console.error("Failed to delete project:", error);
  }
}
