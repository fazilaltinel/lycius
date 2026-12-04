// Fixed-point helpers. 1 tile = FP units. All sim positions are integers.
export const FP = 256;

export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let x = Math.floor(Math.sqrt(n)); // sqrt is correctly rounded in IEEE-754; fix up anyway
  while (x * x > n) x--;
  while ((x + 1) * (x + 1) <= n) x++;
  return x;
}

/** Integer division rounding toward zero. */
export function idiv(a: number, b: number): number {
  return (a / b) | 0;
}
