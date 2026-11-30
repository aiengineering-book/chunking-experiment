// 95% bootstrap intervals over questions, with a fixed seed so reruns print
// the same intervals.

function rng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

export function bootstrapMean(xs: number[], rounds = 2000): { mean: number; lo: number; hi: number } {
  const r = rng();
  const means: number[] = [];
  for (let k = 0; k < rounds; k++) {
    let sum = 0;
    for (let i = 0; i < xs.length; i++) sum += xs[Math.floor(r() * xs.length)]!;
    means.push(sum / (xs.length || 1));
  }
  means.sort((a, b) => a - b);
  return { mean: mean(xs), lo: means[Math.floor(0.025 * rounds)]!, hi: means[Math.floor(0.975 * rounds)]! };
}

/** Paired difference a - b over the same questions, resampling questions. */
export function pairedDiff(a: number[], b: number[], rounds = 2000) {
  if (a.length !== b.length) throw new Error('paired samples differ in length');
  return bootstrapMean(a.map((x, i) => x - b[i]!), rounds);
}
