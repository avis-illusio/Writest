"use client";

import { useEffect } from "react";
import { getSettings } from "@/lib/storage";
import { listen } from '@tauri-apps/api/event';

export function AddonLoader() {
  useEffect(() => {
    const loadAddonsAndStyles = async () => {
      try {
        const settings = await getSettings();
        
        // Remove existing injected styles
        document.getElementById("wt-addon-css")?.remove();
        document.getElementById("wt-custom-css")?.remove();
        document.getElementById("wt-ui-fonts")?.remove();

        // 1. Load Addon CSS
        const enabledAddons = settings.addons?.filter(a => a.enabled) || [];
        
        let addonCSS = "";
        for (const addon of enabledAddons) {
          if (addon.css) {
            addonCSS += `/* Addon: ${addon.name} */\n${addon.css}\n`;
          }
        }
        
        if (addonCSS) {
          const styleEl = document.createElement("style");
          styleEl.id = "wt-addon-css";
          styleEl.innerHTML = addonCSS;
          document.head.appendChild(styleEl);
        }

        // 2. Load Custom CSS
        if (settings.style?.customCSS) {
          const styleEl = document.createElement("style");
          styleEl.id = "wt-custom-css";
          styleEl.innerHTML = settings.style.customCSS;
          document.head.appendChild(styleEl);
        }

        // 3. Load Addon JS (only if dev.enableJavascript is true)
        if (settings.dev?.enableJavascript) {
          // Expose basic APIs for addons on window object
          if (typeof window !== 'undefined' && !(window as any).WritestAPI) {
            (window as any).WritestAPI = {
               openWindow: (label: string, url: string, options: any) => {
                 // dynamic import so it doesn't break if not in tauri
                 import("@tauri-apps/api/webviewWindow").then(({ WebviewWindow }) => {
                   new WebviewWindow(label, { url, ...options });
                 }).catch(console.error);
               },
               getSettings: () => settings,
               saveSettings: async (newSettings: any) => {
                 import("@/lib/storage").then(({ saveSettings }) => {
                   saveSettings(newSettings);
                 });
               }
            };
          }

          for (const addon of enabledAddons) {
            if (addon.js) {
              try {
                // Determine if we should restrict network access
                // Since we are just eval-ing, preventing network access completely in JS is hard without a strict sandbox (like iframe), 
                // but we rely on user trust as indicated in the settings UI.
                
                // Remove old script if exists to allow re-eval on update
                const oldScript = document.getElementById(`wt-addon-js-${addon.id}`);
                if (oldScript) {
                  oldScript.remove();
                }

                // If user changes language, we need to trigger re-eval. 
                // We add a random suffix to ID or just re-append to force execution
                const scriptEl = document.createElement("script");
                scriptEl.id = `wt-addon-js-${addon.id}`;
                // Adding a tiny delay or executing immediately. 
                scriptEl.innerHTML = `
                  try {
                    (function() {
                      // Addon context
                      ${!settings.dev?.addonNetworkAccess ? `
                        const fetch = function() { return Promise.reject(new Error("Network access disabled for addons")); };
                        const XMLHttpRequest = function() { throw new Error("Network access disabled for addons"); };
                      ` : ''}
                      
                      ${addon.js}
                    })();
                  } catch (e) {
                    console.error("Addon execution error [${addon.name}]:", e);
                  }
                `;
                document.body.appendChild(scriptEl);
              } catch (e) {
                console.error(`Failed to load JS for addon ${addon.name}`, e);
              }
            }
          }
        }

        // 4. Apply UI settings (fonts)
        if (settings.ui) {
          const uiStyles = [];
          if (settings.ui.bookTitleFont && settings.ui.bookTitleFont !== 'inherit') {
            uiStyles.push(`.title { font-family: "${settings.ui.bookTitleFont}", sans-serif !important; }`);
          }
          if (settings.ui.editorFont && settings.ui.editorFont !== 'inherit') {
            uiStyles.push(`.tiptap { font-family: "${settings.ui.editorFont}", sans-serif !important; }`);
          }
          if (settings.ui.sourceCodeFont && settings.ui.sourceCodeFont !== 'monospace') {
            uiStyles.push(`#markdown-editor { font-family: "${settings.ui.sourceCodeFont}", monospace !important; }`);
          }
          if (settings.ui.chapterNameFont && settings.ui.chapterNameFont !== 'inherit') {
            uiStyles.push(`[data-chapter-id] span { font-family: "${settings.ui.chapterNameFont}", sans-serif !important; }`);
          }
          if (settings.ui.fontSize) {
            uiStyles.push(`:root { --app-font-size: ${settings.ui.fontSize}px; }`);
            uiStyles.push(`body { font-size: var(--app-font-size); }`);
            uiStyles.push(`.tiptap { font-size: var(--app-font-size); }`);
            uiStyles.push(`#markdown-editor { font-size: var(--app-font-size); }`);
          }
          if (settings.ui.fontWeight && settings.ui.fontWeight !== 'normal') {
            uiStyles.push(`.tiptap { font-weight: ${settings.ui.fontWeight} !important; }`);
            uiStyles.push(`#markdown-editor { font-weight: ${settings.ui.fontWeight} !important; }`);
          }
          
          if (uiStyles.length > 0) {
            const styleEl = document.createElement("style");
            styleEl.id = "wt-ui-fonts";
            styleEl.innerHTML = uiStyles.join("\n");
            document.head.appendChild(styleEl);
          }
        }
        
      } catch (err) {
        console.error("Failed to load addons and styles:", err);
      }
    };

    loadAddonsAndStyles();

    let unlisten: () => void;
    listen('settings-updated', () => {
      loadAddonsAndStyles();
      // Note: We don't re-eval JS here to prevent multiple executions, 
      // user will need to refresh for new JS to take effect.
    }).then(fn => { unlisten = fn; });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  return null;
}
