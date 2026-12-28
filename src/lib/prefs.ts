/** The chart workspace's settings that the whole app follows, read without
 *  loading the workspace and the Pine engine with it. */
export type Theme = 'dark' | 'black' | 'light'

export function savedPrefs(): { theme: Theme; notify: boolean } {
  try {
    const s = JSON.parse(localStorage.getItem('quant.chart.settings') ?? '{}') as { data?: { theme?: Theme; notify?: boolean } }
    return { theme: s.data?.theme ?? 'dark', notify: s.data?.notify ?? false }
  } catch {
    return { theme: 'dark', notify: false }
  }
}

export const applyTheme = (t: Theme) => {
  document.documentElement.dataset.theme = t
}
