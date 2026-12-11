import type { ThemeId } from '../types/game';

export interface ThemeConfig {
  id: ThemeId;
  name: string;
  isDark: boolean;
  pageBgClass: string;
  cardClass: string;
  cardMutedClass: string;
  borderClass: string;
  textPrimaryClass: string;
  textSecondaryClass: string;
  inputClass: string;
  buttonSecondaryClass: string;
  accentBgClass: string;
  accentHoverClass: string;
  accentSoftClass: string;
  accentTextClass: string;
}

const light = {
  isDark: false,
  pageBgClass: 'bg-slate-50 text-slate-950',
  cardClass: 'bg-white border-slate-200',
  cardMutedClass: 'bg-slate-100 border-slate-200',
  borderClass: 'border-slate-200',
  textPrimaryClass: 'text-slate-950',
  textSecondaryClass: 'text-slate-600',
  inputClass: 'bg-white border-slate-300 text-slate-950',
  buttonSecondaryClass: 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100',
};

const dark = {
  isDark: true,
  pageBgClass: 'bg-slate-950 text-slate-100',
  cardClass: 'bg-slate-900 border-slate-700',
  cardMutedClass: 'bg-slate-800 border-slate-700',
  borderClass: 'border-slate-700',
  textPrimaryClass: 'text-slate-100',
  textSecondaryClass: 'text-slate-300',
  inputClass: 'bg-slate-950 border-slate-700 text-slate-100',
  buttonSecondaryClass: 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700',
};

export const THEMES: Record<ThemeId, ThemeConfig> = {
  classique: {
    ...light, id: 'classique', name: 'Classique',
    accentBgClass: 'bg-indigo-700 text-white', accentHoverClass: 'hover:bg-indigo-800',
    accentSoftClass: 'bg-indigo-100 text-indigo-900 border-indigo-300', accentTextClass: 'text-indigo-700',
  },
  savane: {
    ...light, id: 'savane', name: 'Savane', pageBgClass: 'bg-orange-50 text-slate-950',
    accentBgClass: 'bg-orange-800 text-white', accentHoverClass: 'hover:bg-orange-900',
    accentSoftClass: 'bg-orange-100 text-orange-950 border-orange-300', accentTextClass: 'text-orange-800',
  },
  tropical: {
    ...light, id: 'tropical', name: 'Tropical', pageBgClass: 'bg-emerald-50 text-slate-950',
    accentBgClass: 'bg-emerald-700 text-white', accentHoverClass: 'hover:bg-emerald-800',
    accentSoftClass: 'bg-emerald-100 text-emerald-950 border-emerald-300', accentTextClass: 'text-emerald-800',
  },
  neon: {
    ...dark, id: 'neon', name: 'Néon',
    accentBgClass: 'bg-fuchsia-700 text-white', accentHoverClass: 'hover:bg-fuchsia-800',
    accentSoftClass: 'bg-fuchsia-950 text-fuchsia-200 border-fuchsia-600', accentTextClass: 'text-fuchsia-300',
  },
  sombre: {
    ...dark, id: 'sombre', name: 'Sombre',
    accentBgClass: 'bg-sky-700 text-white', accentHoverClass: 'hover:bg-sky-800',
    accentSoftClass: 'bg-sky-950 text-sky-200 border-sky-600', accentTextClass: 'text-sky-300',
  },
  canari: {
    ...light, id: 'canari', name: 'Canari', pageBgClass: 'bg-yellow-50 text-slate-950',
    accentBgClass: 'bg-yellow-300 text-slate-950', accentHoverClass: 'hover:bg-yellow-400',
    accentSoftClass: 'bg-yellow-100 text-yellow-950 border-yellow-400', accentTextClass: 'text-yellow-800',
  },
  champion: {
    ...dark, id: 'champion', name: 'Champion',
    accentBgClass: 'bg-emerald-700 text-white', accentHoverClass: 'hover:bg-emerald-800',
    accentSoftClass: 'bg-emerald-950 text-emerald-200 border-emerald-600', accentTextClass: 'text-emerald-300',
  },
  royal: {
    ...dark, id: 'royal', name: 'Royal',
    accentBgClass: 'bg-violet-700 text-white', accentHoverClass: 'hover:bg-violet-800',
    accentSoftClass: 'bg-violet-950 text-violet-200 border-violet-600', accentTextClass: 'text-violet-300',
  },
};
