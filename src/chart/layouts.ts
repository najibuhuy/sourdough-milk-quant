/** The single chart and TradingView's 41 grids of two to eight, as OpenBar's
 *  layout.go writes them: `c` splits across, `r` down, numbers are charts. */

export const LAYOUTS: { id: string; tree: string }[][] = [
  [{ id: 's', tree: '0' }],
  [{ id: '2h', tree: 'c(0,1)' }, { id: '2v', tree: 'r(0,1)' }],
  [{ id: '3h', tree: 'c(0,1,2)' }, { id: '3s', tree: 'c(0,r(1,2))' }, { id: '3r', tree: 'c(r(0,1),2)' }, { id: '2-1', tree: 'r(c(0,2),1)' }, { id: '1-2', tree: 'r(0,c(1,2))' }, { id: '3v', tree: 'r(0,1,2)' }],
  [{ id: '4', tree: 'r(c(0,2),c(1,3))' }, { id: '4h', tree: 'c(0,1,2,3)' }, { id: '1-3', tree: 'r(0,c(1,2,3))' }, { id: '3-1', tree: 'r(c(0,1,2),3)' }, { id: '4s', tree: 'c(0,r(1,2,3))' }, { id: '4s-l', tree: 'c(r(1,2,3),0)' }, { id: '2-2-l', tree: 'c(0,1,r(2,3))' }, { id: '2-2-r', tree: 'c(r(0,1),2,3)' }, { id: '2-2', tree: 'r(c(0,1),2,3)' }, { id: '4v', tree: 'r(0,1,2,3)' }],
  [{ id: '1-4', tree: 'r(0,c(1,2,3,4))' }, { id: '5h', tree: 'c(0,1,2,3,4)' }, { id: '4-1', tree: 'r(c(0,1,2,3),4)' }, { id: '2-3', tree: 'r(c(0,1),c(2,3,4))' }, { id: '3-2', tree: 'r(c(0,1,2),c(3,4))' }, { id: '5s', tree: 'c(0,r(1,2,3,4))' }, { id: '5s-l', tree: 'c(r(1,2,3,4),0)' }, { id: '2-3-l', tree: 'c(0,1,r(2,3,4))' }, { id: '2-3-r', tree: 'c(r(0,1,2),3,4)' }, { id: '5v', tree: 'r(0,1,2,3,4)' }],
  [{ id: '6', tree: 'r(c(0,2,4),c(1,3,5))' }, { id: '6h', tree: 'c(0,1,2,3,4,5)' }, { id: '6c', tree: 'r(c(0,1),c(2,3),c(4,5))' }, { id: '2-4', tree: 'r(c(0,1),c(2,3,4,5))' }, { id: '4-2', tree: 'r(c(0,1,2,3),c(4,5))' }, { id: '6v', tree: 'r(0,1,2,3,4,5)' }],
  [{ id: '4-3', tree: 'r(c(0,1,2,3),c(4,5,6))' }, { id: '7h', tree: 'c(0,1,2,3,4,5,6)' }, { id: '7s', tree: 'c(0,r(1,2,3,4,5,6))' }],
  [{ id: '8', tree: 'r(c(0,2,4,6),c(1,3,5,7))' }, { id: '8c', tree: 'r(c(0,1),c(2,3),c(4,5),c(6,7))' }, { id: '8h', tree: 'c(0,1,2,3,4,5,6,7)' }, { id: '8v', tree: 'r(0,1,2,3,4,5,6,7)' }],
]

export interface Split {
  /** a chart's number; -1 when it holds others */
  chart: number
  across: boolean
  kids: Split[]
  /** its place among the splits that hold others, depth first */
  node: number
}

export function parseLayout(id: string): { root: Split; count: number } {
  for (let n = 0; n < LAYOUTS.length; n++) {
    const kind = LAYOUTS[n].find((k) => k.id === id)
    if (!kind) continue
    let pos = 0
    let nodes = 0
    const s = kind.tree
    const read = (): Split => {
      if (s[pos] === 'c' || s[pos] === 'r') {
        const out: Split = { chart: -1, across: s[pos] === 'c', kids: [], node: nodes++ }
        pos += 2
        for (;;) {
          out.kids.push(read())
          if (s[pos++] === ')') return out
        }
      }
      const from = pos
      while (pos < s.length && s[pos] >= '0' && s[pos] <= '9') pos++
      return { chart: Number(s.slice(from, pos)), across: false, kids: [], node: -1 }
    }
    return { root: read(), count: n + 1 }
  }
  return { root: { chart: 0, across: false, kids: [], node: -1 }, count: 1 }
}
