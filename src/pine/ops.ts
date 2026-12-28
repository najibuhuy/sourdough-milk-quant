// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

/** The arithmetic of + - * / %, null for another operator. A division by 0
 *  is na. */
export function arith(op: string): ((a: number, b: number) => number) | null {
  switch (op) {
    case '+':
      return (a, b) => a + b
    case '-':
      return (a, b) => a - b
    case '*':
      return (a, b) => a * b
    case '/':
      return (a, b) => (b === 0 ? NaN : a / b)
    case '%':
      return (a, b) => (b === 0 ? NaN : a % b)
  }
  return null
}
