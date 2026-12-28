import type { Look } from './paint'
import type { SettingsDoc } from './workspace'

/** The canvas's colours for each theme; the page's own are in styles.css. */
const LOOKS: Record<SettingsDoc['theme'], Omit<Look, 'up' | 'down'>> = {
  dark: {
    bg: '#131312', grid: 'rgba(255,255,255,0.045)', text: '#e8e6e3', muted: '#898781',
    border: 'rgba(255,255,255,0.12)', accent: '#3987e5', warn: '#fab219', tag: '#383835', tagText: '#ffffff',
  },
  black: {
    bg: '#000000', grid: 'rgba(255,255,255,0.05)', text: '#e8e6e3', muted: '#898781',
    border: 'rgba(255,255,255,0.14)', accent: '#3987e5', warn: '#fab219', tag: '#2c2c2a', tagText: '#ffffff',
  },
  light: {
    bg: '#ffffff', grid: 'rgba(0,0,0,0.06)', text: '#1a1a19', muted: '#6f6d66',
    border: 'rgba(0,0,0,0.14)', accent: '#1f6fd0', warn: '#b87a00', tag: '#2c2c2a', tagText: '#ffffff',
  },
}

const cache = new Map<string, Look>()

/** The same object while nothing changed, as the engine compares by it. */
export function lookOf(s: SettingsDoc): Look {
  const key = `${s.theme}|${s.up}|${s.down}`
  let l = cache.get(key)
  if (!l) {
    l = { ...LOOKS[s.theme], up: s.up, down: s.down }
    cache.set(key, l)
  }
  return l
}
