export type ScoutRank = {
  level: number;
  name: string;
  minXp: number;
  maxXp: number;
  color: string;
  icon: string;
};

export const XP_PER_LEVEL = 100;

export const RANKS: ScoutRank[] = [
  { level: 1, name: 'Getting Started', minXp: 0, maxXp: 499, color: 'text-text-tertiary', icon: '💼' },
  { level: 6, name: 'Active Seeker', minXp: 500, maxXp: 1499, color: 'text-success', icon: '📈' },
  { level: 16, name: 'Strong Candidate', minXp: 1500, maxXp: 3099, color: 'text-primary', icon: '⭐' },
  { level: 31, name: 'Top Candidate', minXp: 3100, maxXp: Infinity, color: 'text-warning', icon: '🏆' },
];

export function getLevelFromXp(xp: number): number {
  return Math.floor(Math.max(0, xp) / XP_PER_LEVEL) + 1;
}

export function getRankFromXp(xp: number): ScoutRank {
  return RANKS.find((r) => xp >= r.minXp && xp <= r.maxXp) || RANKS[0];
}

export function getProgressToNextLevel(xp: number): number {
  const progress = xp % XP_PER_LEVEL;
  return Math.min(100, Math.max(0, (progress / XP_PER_LEVEL) * 100));
}
