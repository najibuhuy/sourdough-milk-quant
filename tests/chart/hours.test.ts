import { afterEach, describe, expect, test } from 'bun:test'
import { fetchScript } from '../../src/chart/scriptLink'
import { chosenHours, hasHours, hoursOf, partOf } from '../../src/chart/sessions'

describe('trading hours', () => {
  afterEach(() => Object.assign(chosenHours, { rth: false, ext: false }))

  test('are asked for only where a market has them', () => {
    expect(hoursOf('CME:ES', '5m')).toBe('')
    Object.assign(chosenHours, { rth: true, ext: true })
    expect(hoursOf('CME:ES', '5m')).toBe('rth')
    expect(hoursOf('US:AAPL', '1h')).toBe('ext')
    expect(hoursOf('US:AAPL', '1d')).toBe('')
    expect(hoursOf('BINANCE:BTCUSDT', '5m')).toBe('')
    expect(hasHours('US:SPX', 'index')).toBe(false)
    expect(hasHours('US:AAPL', 'stock')).toBe(true)
  })

  test('split a day by the clock of New York, summer and winter', () => {
    for (const [day, off] of [['2026-01-15', 5], ['2026-07-15', 4]] as const) {
      const at = (h: number, m: number) => partOf(Date.parse(`${day}T00:00Z`) + ((h + off) * 60 + m) * 60_000)
      expect([at(4, 0), at(9, 29), at(9, 30), at(15, 59), at(16, 0), at(19, 59)]).toEqual(['pre', 'pre', null, null, 'post', 'post'])
    }
  })
})

describe('a script from a link', () => {
  const real = globalThis.fetch
  const asked: string[] = []
  const serve = (body: unknown, status = 200) => {
    asked.length = 0
    globalThis.fetch = (async (url: string) => {
      asked.push(url)
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
    }) as unknown as typeof fetch
  }
  afterEach(() => {
    globalThis.fetch = real
  })

  test('the page of a file on GitHub gives its raw text', async () => {
    serve('plot(close)')
    expect(await fetchScript(' https://github.com/me/repo/blob/main/dir/a.pine ')).toBe('plot(close)')
    expect(asked).toEqual(['https://raw.githubusercontent.com/me/repo/main/dir/a.pine'])
  })

  test('a Gist gives the file named, else its Pine one', async () => {
    const file = (filename: string) => ({ filename, raw_url: '', content: filename })
    const gist = { files: { 'b.pine': file('b.pine'), 'A note.md': file('A note.md'), 'My Script.pine': file('My Script.pine') } }
    const link = 'https://gist.github.com/me/0123456789abcdef0123'
    serve(gist)
    expect(await fetchScript(link)).toBe('My Script.pine')
    expect(await fetchScript(`${link}#file-b-pine`)).toBe('b.pine')
    expect(asked[0]).toBe('https://api.github.com/gists/0123456789abcdef0123')
  })

  test('nothing else is asked for', async () => {
    serve('x')
    for (const link of ['http://github.com/a/b/blob/main/c.pine', 'https://example.com/a.pine', 'https://github.com.evil.io/a/b/blob/main/c', 'javascript:alert(1)', 'hello', 'http://127.0.0.1/x']) {
      expect(fetchScript(link)).rejects.toThrow()
    }
    expect(asked).toEqual([])
  })

  test('what went wrong is said', async () => {
    serve('', 404)
    expect(fetchScript('https://raw.githubusercontent.com/a/b/main/c.pine')).rejects.toThrow('Nothing is at that link')
  })
})
