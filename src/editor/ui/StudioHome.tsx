import { useEffect, useMemo, useState } from 'react';
import './StudioHome.css';

export interface StudioRecentDeck {
  path: string;
  directory: boolean;
  title: string;
  slideTitle: string;
  slideCount: number;
  openedAt: number;
}

const RECENTS_KEY = 'classroom-presenter-studio-recents-v1';
const THEME_KEY = 'classroom-presenter-studio-theme-v1';
export type StudioTheme = 'light' | 'dark';

export function readStudioTheme(): StudioTheme {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; }
  catch { return 'dark'; }
}

export function persistStudioTheme(theme: StudioTheme): void {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* Keep the selected theme for this session. */ }
}

function isRecentDeck(value: unknown): value is StudioRecentDeck {
  if (!value || typeof value !== 'object') return false;
  const deck = value as Partial<StudioRecentDeck>;
  return typeof deck.path === 'string' && deck.path.length > 0 && deck.path.length <= 32768
    && typeof deck.directory === 'boolean'
    && typeof deck.title === 'string' && deck.title.length <= 1024
    && typeof deck.slideTitle === 'string' && deck.slideTitle.length <= 1024
    && Number.isInteger(deck.slideCount) && deck.slideCount! >= 1 && deck.slideCount! <= 10000
    && Number.isFinite(deck.openedAt) && deck.openedAt! > 0;
}

export function loadStudioRecents(): StudioRecentDeck[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isRecentDeck).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function rememberStudioDeck(deck: StudioRecentDeck, current: StudioRecentDeck[]): StudioRecentDeck[] {
  const next = [deck, ...current.filter((item) => item.path.toLowerCase() !== deck.path.toLowerCase())].slice(0, 8);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // The current session still keeps its recent list if storage is unavailable.
  }
  return next;
}

type StudioHomeProps = {
  recents: StudioRecentDeck[];
  theme: StudioTheme;
  busy: boolean;
  error: string;
  onThemeChange: (theme: StudioTheme) => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenRecent: (deck: StudioRecentDeck, mode: 'workspace' | 'present') => void;
};

export function StudioThemeControls({ theme, onChange }: { theme: StudioTheme; onChange: (theme: StudioTheme) => void }) {
  return <div className="studio-theme-toggle" role="group" aria-label="Color theme">
    <button type="button" aria-pressed={theme === 'light'} className={theme === 'light' ? 'is-active' : ''} onClick={() => onChange('light')}><Icon name="light" /><span>Light</span></button>
    <button type="button" aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'is-active' : ''} onClick={() => onChange('dark')}><Icon name="dark" /><span>Dark</span></button>
  </div>;
}

type IconName = 'present' | 'light' | 'dark' | 'settings' | 'file' | 'folder' | 'play' | 'workspace' | 'out' | 'deck' | 'close';

function Icon({ name, className }: { name: IconName; className?: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {name === 'present' && <><rect {...common} x="3.5" y="4" width="17" height="12" rx="1.7" /><path {...common} d="M12 16v4m-4 0h8M8 8h8m-8 4h5" /></>}
    {name === 'light' && <><circle {...common} cx="12" cy="12" r="3.5" /><path {...common} d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.2-6.7-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3" /></>}
    {name === 'dark' && <path {...common} d="M19.8 15.1A8 8 0 0 1 8.9 4.2 8.5 8.5 0 1 0 19.8 15.1Z" />}
    {name === 'settings' && <><path {...common} d="M4 7h9m4 0h3M4 17h3m4 0h9" /><circle {...common} cx="15" cy="7" r="2" /><circle {...common} cx="9" cy="17" r="2" /></>}
    {name === 'file' && <><path {...common} d="M6 3.5h8l4 4v13H6z" /><path {...common} d="M14 3.5v4h4M9 12h6m-6 4h6" /></>}
    {name === 'folder' && <path {...common} d="M3 6.5h7l2 2h9v9.8a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 18.3zM3 9h18" />}
    {name === 'play' && <path fill="currentColor" d="M8 5.7c0-.7.8-1.1 1.4-.7l9.1 6.1a1.1 1.1 0 0 1 0 1.8l-9.1 6.1c-.6.4-1.4 0-1.4-.7z" />}
    {name === 'workspace' && <><rect {...common} x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path {...common} d="M8 8h8m-8 4h8m-8 4h4" /></>}
    {name === 'out' && <><path {...common} d="M8 16 17 7M9 7h8v8" /></>}
    {name === 'deck' && <><path {...common} d="M3 6.5 12 3l9 3.5-9 3.5zM3 12l9 3.5 9-3.5M3 17.5 12 21l9-3.5" /><path {...common} d="M3 6.5v11m18-11v11" /></>}
    {name === 'close' && <path {...common} d="m6 6 12 12M18 6 6 18" />}
  </svg>;
}

function timeLabel(timestamp: number): string {
  const elapsed = Date.now() - timestamp;
  if (elapsed < 60_000) return 'Just opened';
  if (elapsed < 3_600_000) return `${Math.max(1, Math.floor(elapsed / 60_000))}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  if (elapsed < 172_800_000) return 'Yesterday';
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function StudioHome({ recents, theme, busy, error, onThemeChange, onOpenFile, onOpenFolder, onOpenRecent }: StudioHomeProps) {
  const [selectedPath, setSelectedPath] = useState(recents[0]?.path ?? '');
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const visibleRecents = useMemo(() => recents.slice(0, 3), [recents]);
  const selectedDeck = recents.find((deck) => deck.path === selectedPath) ?? visibleRecents[0] ?? null;

  useEffect(() => {
    if (!recents.some((deck) => deck.path === selectedPath)) setSelectedPath(recents[0]?.path ?? '');
  }, [recents, selectedPath]);

  function chooseTheme(value: 'light' | 'dark') {
    onThemeChange(value);
  }

  return <main className="studio-home" data-theme={theme}>
    <header className="studio-header">
      <div className="studio-brand">
        <span className="studio-brand-icon"><Icon name="present" /></span>
        <span className="studio-brand-name">Classroom Presenter</span>
        <span className="studio-brand-tag">STUDIO</span>
      </div>
      <div className="studio-header-tools">
        <StudioThemeControls theme={theme} onChange={chooseTheme} />
        <div className="studio-preferences-wrap">
          <button className="studio-icon-button" type="button" aria-label="Studio preferences" aria-expanded={preferencesOpen} onClick={() => setPreferencesOpen((open) => !open)}><Icon name="settings" /></button>
          {preferencesOpen && <section className="studio-preferences" aria-label="Studio preferences menu">
            <div className="studio-preferences-heading"><strong>Studio preferences</strong><button type="button" aria-label="Close preferences" onClick={() => setPreferencesOpen(false)}><Icon name="close" /></button></div>
            <span className="studio-preferences-label">Appearance</span>
            <div className="studio-preference-themes"><button type="button" aria-pressed={theme === 'light'} onClick={() => chooseTheme('light')}>Light</button><button type="button" aria-pressed={theme === 'dark'} onClick={() => chooseTheme('dark')}>Dark</button></div>
            <span className="studio-preferences-label">Keyboard shortcut</span>
            <div className="studio-shortcut"><kbd>Ctrl</kbd><span>+</span><kbd>O</kbd><span>Open HTML file</span></div>
          </section>}
        </div>
      </div>
    </header>

    <div className="studio-main">
      <section className="studio-hero-grid" aria-label="Open a presentation">
        <div className="studio-intro-column">
          <div className="studio-intro-copy">
            <h1>Open a presentation</h1>
            <p>Preview original HTML with its local styling and assets. Files stay in their project folder.</p>
          </div>
          <section className={`studio-dropzone${busy ? ' is-busy' : ''}`} aria-label="Open a presentation file or folder">
            <div className="studio-dropzone-heading">
              <div className="studio-dropzone-icon"><Icon name="file" /></div>
              <strong>Drop an .html file or project folder</strong>
              <kbd>Ctrl+O</kbd>
            </div>
            <div className="studio-open-actions">
              <button type="button" className="studio-action studio-action-primary" disabled={busy} onClick={onOpenFile}><Icon name="file" />{busy ? 'Opening…' : 'Open HTML file'}</button>
              <button type="button" className="studio-action studio-action-well" disabled={busy} onClick={onOpenFolder}><Icon name="folder" />Open presentation folder</button>
            </div>
            {error && <p className="studio-error" role="alert">{error}</p>}
          </section>
        </div>

        <aside className="studio-preview-card" aria-label="Selected recent presentation">
          {selectedDeck ? <>
            <div className="studio-preview-meta"><span className="studio-course-tag">LOCAL DECK</span><span>{String(selectedDeck.slideCount).padStart(2, '0')} SLIDES</span></div>
            <div className="studio-stage-card">
              <div className="studio-stage-meta"><span>CLASSROOM PRESENTATION</span><Icon name="deck" /></div>
              <div className="studio-stage-copy"><h2>{selectedDeck.slideTitle || selectedDeck.title}</h2><p>{selectedDeck.title}</p></div>
            </div>
            <div className="studio-preview-details"><strong>{selectedDeck.title}</strong><span title={selectedDeck.path}>{selectedDeck.path}</span></div>
            <div className="studio-preview-actions">
              <button type="button" className="studio-action studio-action-ink" disabled={busy} onClick={() => onOpenRecent(selectedDeck, 'present')}><Icon name="play" />Present Now</button>
              <button type="button" className="studio-action studio-action-well" disabled={busy} onClick={() => onOpenRecent(selectedDeck, 'workspace')}><Icon name="workspace" />Open in Studio</button>
            </div>
          </> : <>
            <div className="studio-preview-meta"><span className="studio-course-tag">YOUR STUDIO</span><span>READY</span></div>
            <div className="studio-stage-card studio-stage-empty"><div className="studio-stage-meta"><span>CLASSROOM PRESENTATION</span><Icon name="deck" /></div><div className="studio-stage-copy"><h2>Your next lesson starts here</h2><p>Open a local HTML presentation to preview it.</p></div></div>
            <div className="studio-preview-details"><strong>No recent decks yet</strong><span>Your opened presentations will appear below.</span></div>
            <div className="studio-preview-actions"><button type="button" className="studio-action studio-action-ink" disabled={busy} onClick={onOpenFile}><Icon name="play" />Open a deck</button><button type="button" className="studio-action studio-action-well" disabled={busy} onClick={onOpenFolder}><Icon name="folder" />Browse folder</button></div>
          </>}
        </aside>
      </section>

      <section className="studio-shelf" aria-labelledby="studio-shelf-heading">
        <div className="studio-shelf-heading"><h2 id="studio-shelf-heading">Your Classroom Decks</h2><span>{recents.length} local {recents.length === 1 ? 'deck' : 'decks'} linked</span></div>
        {visibleRecents.length ? <div className="studio-deck-grid">
          {visibleRecents.map((deck, index) => <button type="button" key={deck.path} aria-pressed={selectedDeck?.path === deck.path} className={`studio-deck-card studio-deck-card-${index}${selectedDeck?.path === deck.path ? ' is-selected' : ''}`} onClick={() => setSelectedPath(deck.path)}>
            <span className="studio-deck-art"><span className="studio-deck-art-meta"><span>{deck.directory ? 'FOLDER DECK' : 'HTML DECK'}</span><Icon name="deck" /></span><span className="studio-deck-art-title">{deck.slideTitle || deck.title}</span></span>
            <span className="studio-deck-card-caption"><span className="studio-deck-card-info"><strong>{deck.title}</strong><span>{deck.slideCount} {deck.slideCount === 1 ? 'slide' : 'slides'} · {timeLabel(deck.openedAt)}</span></span><Icon name="out" className="studio-card-out" /></span>
          </button>)}
        </div> : <div className="studio-empty-recents"><Icon name="deck" /><span>Recently opened presentations will appear here.</span></div>}
      </section>
    </div>
  </main>;
}
