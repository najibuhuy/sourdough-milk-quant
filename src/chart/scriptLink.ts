/** Pine source from a link to GitHub or a Gist. The browser reads it; other
 *  hosts do not let a page do so. */

const MOST = 1_000_000

async function read(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(res.status === 404 ? 'Nothing is at that link' : `The link answered ${res.status}`)
  const text = await res.text()
  if (text.length > MOST) throw new Error('That file is too large to be a script')
  return text
}

interface GistFile {
  filename: string
  raw_url: string
  content?: string
  truncated?: boolean
}

/** As a Gist's page names a file in its anchors: "My Script.pine" is
 *  my-script-pine. */
const anchorOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

/** The file its anchor names, else the first Pine one, else the first. */
async function readGist(u: URL): Promise<string> {
  const id = u.pathname.split('/').filter(Boolean).find((x) => /^[0-9a-f]{16,}$/i.test(x))
  if (!id) throw new Error('That is not a link to a Gist')
  const gist = JSON.parse(await read(`https://api.github.com/gists/${id}`)) as { files?: Record<string, GistFile> }
  const files = Object.values(gist.files ?? {}).sort((a, b) => (a.filename < b.filename ? -1 : 1))
  const want = u.hash.startsWith('#file-') ? anchorOf(u.hash.slice(6)) : ''
  const f = files.find((x) => want && anchorOf(x.filename) === want) ?? files.find((x) => /\.pine$/i.test(x.filename)) ?? files[0]
  if (!f) throw new Error('That Gist has no files')
  return !f.truncated && f.content ? f.content : read(f.raw_url)
}

export async function fetchScript(link: string): Promise<string> {
  let u: URL
  try {
    u = new URL(link.trim())
  } catch {
    throw new Error('That is not a link')
  }
  if (u.protocol === 'https:') {
    if (u.hostname === 'gist.github.com') return readGist(u)
    if (u.hostname === 'raw.githubusercontent.com' || u.hostname === 'gist.githubusercontent.com') return read(u.href)
    const file = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(u.pathname)
    if (u.hostname === 'github.com' && file) return read(`https://raw.githubusercontent.com/${file[1]}/${file[2]}/${file[3]}`)
  }
  throw new Error('Only links to a file on GitHub or to a Gist can be read')
}
