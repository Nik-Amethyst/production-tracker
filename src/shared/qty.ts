/** Round a quantity to 3 decimal places (avoids float drift such as 0.1 + 0.2). */
export function roundQty(x: number): number {
  return Math.round(x * 1000) / 1000 + 0; // + 0 normalises -0 to 0
}
