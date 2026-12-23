import { Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';

const THEMES = [['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]];

/** The colours themselves live in styles.css. `public/theme.js` applies the saved choice on the next visit. */
export function ThemeSwitch() {
  const root = document.documentElement;
  const [theme, setTheme] = useState(root.dataset.theme ?? 'system');
  function choose(next) {
    setTheme(next);
    if (next === 'system') delete root.dataset.theme;
    else root.dataset.theme = next;
    try {
      if (next === 'system') localStorage.removeItem('theme');
      else localStorage.setItem('theme', next);
    } catch {
      // Storage is blocked: the choice lasts until the page is closed.
    }
  }
  return (
    <div className="theme-switch" role="group" aria-label="Theme">
      {THEMES.map(([value, label, Icon]) => (
        <button key={value} type="button" aria-pressed={theme === value} aria-label={`${label} theme`} title={`${label} theme`} onClick={() => choose(value)}><Icon size={16} aria-hidden="true" /></button>
      ))}
    </div>
  );
}
