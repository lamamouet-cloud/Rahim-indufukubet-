import { OddsFormat } from '../types/game';

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function formatDisplayOdds(
  decimalOdds: number,
  format: OddsFormat = 'DECIMAL'
): string {
  const n = Number(decimalOdds);
  if (!Number.isFinite(n) || n <= 1) return format === 'AMERICAN' ? '+100' : '1.00';

  if (format === 'AMERICAN') {
    if (n >= 2) {
      return `+${Math.round((n - 1) * 100)}`;
    }
    return `-${Math.round(100 / (n - 1))}`;
  }

  if (format === 'FRACTIONAL') {
    const net = n - 1;
    const denom = 20;
    const num = Math.max(1, Math.round(net * denom));
    const div = gcd(num, denom);
    return `${num / div}/${denom / div}`;
  }

  const rounded = Math.round(n * 1000) / 1000;
  if (Math.abs(rounded * 100 - Math.round(rounded * 100)) < 0.001) {
    return rounded.toFixed(2);
  }
  return rounded.toFixed(3);
}

export function calcImpliedProbPercent(decimalOdds: number): number {
  const n = Number(decimalOdds);
  if (!Number.isFinite(n) || n <= 1) return 100;
  return Math.round((100 / n) * 10) / 10;
}

export function calcMarketMarginPercent(oddsList: number[]): number | null {
  const valid = oddsList.filter((o) => Number.isFinite(o) && o > 1);
  if (valid.length < 2) return null;
  const sumImplied = valid.reduce((acc, o) => acc + 100 / o, 0);
  return Math.round((sumImplied - 100) * 10) / 10;
}

export function calcQuarterKellyStake(
  bankrollFcfa: number,
  decimalOdds: number,
  estimatedWinProbPct: number
): number {
  if (bankrollFcfa <= 0 || decimalOdds <= 1.01) return 0;
  const p = Math.max(0.01, Math.min(0.99, estimatedWinProbPct / 100));
  const q = 1 - p;
  const b = decimalOdds - 1;
  const fullKelly = (b * p - q) / b;
  if (fullKelly <= 0) return 0;
  const quarter = (fullKelly * 0.25) * bankrollFcfa;
  return Math.max(50, Math.round(quarter / 50) * 50);
}

export function countCombinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let num = 1;
  let den = 1;
  for (let i = 0; i < k; i++) {
    num *= n - i;
    den *= i + 1;
  }
  return Math.round(num / den);
}
