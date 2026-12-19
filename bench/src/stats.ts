/** A share between 0 and 1 with its 95% interval. */
export interface Estimate {
  value: number;
  low: number;
  high: number;
}

const Z_95 = 1.959964;

/**
 * Wilson score interval. Unlike the textbook formula it stays honest for small
 * samples and for shares near 0 or 1. Returns null when there is nothing to count.
 */
export function wilson(successes: number, total: number): Estimate | null {
  if (total === 0) return null;
  const share = successes / total;
  const z2 = Z_95 ** 2;
  const center = (share + z2 / (2 * total)) / (1 + z2 / total);
  const spread = (Z_95 * Math.sqrt((share * (1 - share)) / total + z2 / (4 * total ** 2))) / (1 + z2 / total);
  return { value: share, low: Math.max(0, center - spread), high: Math.min(1, center + spread) };
}

export interface Counts {
  right: number;
  wrong: number;
  missed: number;
}

export function f1({ right, wrong, missed }: Counts): number | null {
  const total = 2 * right + wrong + missed;
  return total === 0 ? null : (2 * right) / total;
}

const RESAMPLES = 2000;

/**
 * F1 has no simple interval formula, so whole cases are drawn again and again
 * with replacement. The fixed seed makes the same results give the same interval.
 */
export function bootstrapF1(cases: readonly Counts[], seed = 1): Estimate | null {
  const sum = (items: readonly Counts[]): Counts =>
    items.reduce(
      (total, item) => ({
        right: total.right + item.right,
        wrong: total.wrong + item.wrong,
        missed: total.missed + item.missed,
      }),
      { right: 0, wrong: 0, missed: 0 },
    );
  const value = f1(sum(cases));
  if (value === null) return null;

  const random = generator(seed);
  const samples: number[] = [];
  for (let i = 0; i < RESAMPLES; i++) {
    const drawn = cases.map(() => cases[Math.floor(random() * cases.length)] ?? { right: 0, wrong: 0, missed: 0 });
    const sample = f1(sum(drawn));
    if (sample !== null) samples.push(sample);
  }
  samples.sort((a, b) => a - b);
  const at = (share: number) => samples[Math.round(share * (samples.length - 1))] ?? value;
  return { value, low: at(0.025), high: at(0.975) };
}

/** Mulberry32: small, fast and repeatable. Not for anything secret. */
export function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
