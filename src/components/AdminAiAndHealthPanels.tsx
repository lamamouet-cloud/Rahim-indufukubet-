import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import {
  AiAgentConfig,
  AiAgentRunRecord,
  RiskAlertRecord,
  SportDivision,
  SystemHealthReport,
} from '../types/game';
import { apiRequest } from '../utils/api';

const AGENT_SPORTS: Array<{ id: SportDivision; label: string }> = [
  { id: 'FOOTBALL', label: 'Football' },
  { id: 'BASKETBALL', label: 'Basketball' },
  { id: 'TENNIS', label: 'Tennis' },
  { id: 'HOCKEY', label: 'Hockey' },
];

export function AdminAiAgentPanel({
  theme,
  onDashboardRefresh,
}: {
  theme: ThemeConfig;
  onDashboardRefresh: () => void;
}) {
  const [config, setConfig] = useState<AiAgentConfig | null>(null);
  const [runs, setRuns] = useState<AiAgentRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningNow, setRunningNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadAgentStatus = async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await apiRequest<{
        config: AiAgentConfig;
        runs: AiAgentRunRecord[];
      }>('/api/admin/ai-agent/status');
      setConfig(res.config);
      setRuns(res.runs);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : 'Impossible de charger l’Agent IA Sportif.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAgentStatus();
  }, []);

  const handleSaveConfig = async (next: Partial<AiAgentConfig>) => {
    if (!config) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<{
        config: AiAgentConfig;
        message?: string;
      }>('/api/admin/ai-agent/config', {
        method: 'PATCH',
        body: next,
      });
      setConfig(res.config);
      setMsg('Configuration Agent IA enregistrée.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur sauvegarde config.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    setRunningNow(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        run?: AiAgentRunRecord;
      }>('/api/admin/ai-agent/run', { method: 'POST' });
      setMsg(res.message);
      await loadAgentStatus();
      onDashboardRefresh();
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : 'Échec exécution Agent IA Sportif.'
      );
    } finally {
      setRunningNow(false);
    }
  };

  if (loading && !config) {
    return (
      <div className={`rounded-2xl border p-6 text-sm ${theme.cardClass}`}>
        Chargement de l’Agent IA Sportif...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {err && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400"
        >
          {err}
        </div>
      )}
      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${theme.accentSoftClass}`}
        >
          {msg}
        </div>
      )}

      {config && (
        <section
          className={`rounded-2xl border p-5 sm:p-6 space-y-5 ${theme.cardClass}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${theme.accentBgClass}`}
              >
                <Bot className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold">
                  Algorithme &amp; Agent IA Sportif Autonome
                </h2>
                <p className={`text-xs ${theme.textSecondaryClass}`}>
                  Collecte multi-sources (ESPN Public + Gemini Grounding sans
                  fabrication de cotes)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  void handleSaveConfig({ enabled: !config.enabled })
                }
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  config.enabled
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {config.enabled ? (
                  <>
                    <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mettre en pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Activer l’Agent</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={runningNow}
                onClick={() => void handleRunNow()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${runningNow ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {runningNow ? 'Recherche en cours...' : 'Exécuter maintenant'}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div
              className={`rounded-xl border p-3.5 space-y-2 ${theme.cardMutedClass}`}
            >
              <label className="block font-bold">
                Intervalle automatique (secondes)
              </label>
              <input
                type="number"
                min={30}
                max={900}
                value={config.intervalSeconds}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    intervalSeconds: Math.max(
                      30,
                      Math.min(900, Number(e.target.value) || 60)
                    ),
                  })
                }
                className={`w-full rounded-lg border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
              />
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-2 ${theme.cardMutedClass}`}
            >
              <label className="block font-bold">
                Limite de matchs / cycle
              </label>
              <input
                type="number"
                min={2}
                max={30}
                value={config.batchLimit}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    batchLimit: Math.max(
                      2,
                      Math.min(30, Number(e.target.value) || 12)
                    ),
                  })
                }
                className={`w-full rounded-lg border px-3 py-2 font-mono-tabular ${theme.inputClass}`}
              />
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-2 ${theme.cardMutedClass}`}
            >
              <div className="font-bold">Gemini Google Search Grounding</div>
              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={config.useGeminiSearch}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      useGeminiSearch: e.target.checked,
                    })
                  }
                />
                <span>Enrichir matchs &amp; scores via Gemini Web</span>
              </label>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-bold">Sports surveillés :</div>
            <div className="flex flex-wrap gap-2">
              {AGENT_SPORTS.map((sp) => {
                const active = config.enabledSports.includes(sp.id);
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? config.enabledSports.filter((s) => s !== sp.id)
                        : [...config.enabledSports, sp.id];
                      setConfig({
                        ...config,
                        enabledSports:
                          next.length > 0 ? next : ['FOOTBALL'],
                      });
                    }}
                    className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      active ? theme.accentBgClass : theme.buttonSecondaryClass
                    }`}
                  >
                    {sp.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void handleSaveConfig({
                intervalSeconds: config.intervalSeconds,
                batchLimit: config.batchLimit,
                enabledSports: config.enabledSports,
                useGeminiSearch: config.useGeminiSearch,
              })
            }
            className={`px-5 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${theme.accentBgClass}`}
          >
            Enregistrer les paramètres de l’Agent
          </button>
        </section>
      )}

      {/* Historique des exécutions */}
      <section
        className={`rounded-2xl border p-5 sm:p-6 space-y-3 ${theme.cardClass}`}
      >
        <h3 className="font-display text-lg font-bold">
          Journal des exécutions ({runs.length})
        </h3>
        {runs.length === 0 ? (
          <p className={`text-xs ${theme.textSecondaryClass}`}>
            Aucun cycle enregistré pour l’instant. Cliquez sur « Exécuter
            maintenant ».
          </p>
        ) : (
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto text-xs">
            {runs.map((run) => (
              <div
                key={run.id}
                className={`rounded-xl border p-3.5 space-y-1.5 ${theme.cardMutedClass}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        run.status === 'SUCCESS'
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                          : run.status === 'PARTIAL'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400'
                            : 'bg-red-500/20 text-red-600 dark:text-red-400'
                      }`}
                    >
                      {run.status}
                    </span>
                    <span className="font-mono-tabular">{run.triggerType}</span>
                    <span>· {run.sportsChecked.join(', ')}</span>
                  </div>
                  <span className="font-mono-tabular opacity-75">
                    {new Date(run.startedAt).toLocaleString('fr-FR')}
                  </span>
                </div>
                <p>{run.summary}</p>
                <div className="flex flex-wrap gap-3 font-mono-tabular text-[11px] opacity-80">
                  <span>Trouvés : {run.matchesFound}</span>
                  <span>Importés : {run.matchesImported}</span>
                  <span>Mis à jour : {run.matchesUpdated}</span>
                  <span>Rejetés : {run.matchesRejected}</span>
                  <span>Coupons réglés : {run.settledTickets}</span>
                </div>
                {run.errors.length > 0 && (
                  <div className="text-[11px] text-red-600 dark:text-red-400">
                    Alertes : {run.errors.join(' | ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface CacheStatsData {
  engine: string;
  ttlSeconds: number;
  cachedMatches: number;
  hits: number;
  misses: number;
  invalidations: number;
  hitRatePercent: number;
}

export function AdminSystemHealthPanel({ theme }: { theme: ThemeConfig }) {
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStatsData | null>(null);
  const [riskAlerts, setRiskAlerts] = useState<RiskAlertRecord[]>([]);
  const [diagnosticText, setDiagnosticText] = useState<string | null>(null);
  const [diagModel, setDiagModel] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [diagLoading, setDiagLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadHealth = async () => {
    setLoading(true);
    setErr(null);
    try {
      const [healthRes, cacheRes, riskRes] = await Promise.all([
        apiRequest<SystemHealthReport>('/api/admin/system-health'),
        apiRequest<{ cache: CacheStatsData }>('/api/admin/cache-stats').catch(
          () => null
        ),
        apiRequest<{ alerts: RiskAlertRecord[] }>('/api/admin/risk-alerts').catch(
          () => null
        ),
      ]);
      setReport(healthRes);
      if (cacheRes?.cache) setCacheStats(cacheRes.cache);
      if (riskRes?.alerts) setRiskAlerts(riskRes.alerts);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : 'Erreur chargement santé système.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHealth();
    const onRiskAlert = () => {
      void loadHealth();
    };
    window.addEventListener('indufuku:risk-alert', onRiskAlert);
    return () => {
      window.removeEventListener('indufuku:risk-alert', onRiskAlert);
    };
  }, []);

  const handleResolveRiskAlert = async (alertId: string) => {
    try {
      await apiRequest(`/api/admin/risk-alerts/${encodeURIComponent(alertId)}/resolve`, {
        method: 'PATCH',
      });
      setRiskAlerts((prev) =>
        prev.map((a) => (a.id === alertId ? { ...a, resolved: true } : a))
      );
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : 'Impossible de clôturer cette alerte.'
      );
    }
  };

  const handleRunAiDiagnostic = async () => {
    setDiagLoading(true);
    setErr(null);
    try {
      const res = await apiRequest<{
        diagnostic: string;
        model: string;
      }>('/api/admin/ai/diagnostic', { method: 'POST' });
      setDiagnosticText(res.diagnostic);
      setDiagModel(res.model);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : 'Impossible de générer le diagnostic IA.'
      );
    } finally {
      setDiagLoading(false);
    }
  };

  if (loading && !report) {
    return (
      <div className={`rounded-2xl border p-6 text-sm ${theme.cardClass}`}>
        Analyse de l’état technique en cours...
      </div>
    );
  }

  const unresolvedAlerts = riskAlerts.filter((a) => !a.resolved);

  return (
    <div className="space-y-6">
      {err && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B9141C]"
        >
          {err}
        </div>
      )}

      {report && (
        <>
          <section
            className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Activity
                  className={`w-6 h-6 ${theme.accentTextClass}`}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="font-display text-xl font-bold">
                    Moniteur Santé Technique &amp; Intégrité
                  </h2>
                  <p className={`text-xs ${theme.textSecondaryClass}`}>
                    Vérifié le{' '}
                    {new Date(report.checkedAt).toLocaleString('fr-FR')}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-lg border text-xs font-extrabold uppercase ${
                    report.overallStatus === 'OPERATIONAL'
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                      : report.overallStatus === 'DEGRADED'
                        ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                        : 'border-[#FECACA] bg-[#FEF2F2] text-[#B9141C]'
                  }`}
                >
                  Statut : {report.overallStatus}
                </span>
                <button
                  type="button"
                  onClick={() => void loadHealth()}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${theme.buttonSecondaryClass}`}
                >
                  Actualiser
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {report.services.map((srv) => (
                <div
                  key={srv.key}
                  className={`rounded-xl border p-3.5 space-y-1.5 ${theme.cardMutedClass}`}
                >
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span>{srv.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        srv.status === 'OK'
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                          : srv.status === 'WARN'
                            ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                            : 'border-[#FECACA] bg-[#FEF2F2] text-[#B9141C]'
                      }`}
                    >
                      {srv.status}
                    </span>
                  </div>
                  <p className={theme.textSecondaryClass}>{srv.detail}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-2">
              <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                <div className="opacity-75">Matchs Live</div>
                <div className="font-mono-tabular text-lg font-extrabold">
                  {report.metrics.liveMatches}
                </div>
              </div>
              <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                <div className="opacity-75">À venir / Ouverts</div>
                <div className="font-mono-tabular text-lg font-extrabold">
                  {report.metrics.scheduledMatches}
                </div>
              </div>
              <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                <div className="opacity-75">Matchs avec cotes</div>
                <div className="font-mono-tabular text-lg font-extrabold">
                  {report.metrics.matchesWithVerifiedOdds}
                </div>
              </div>
              <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                <div className="opacity-75">Coupons ouverts</div>
                <div className="font-mono-tabular text-lg font-extrabold">
                  {report.metrics.openTickets}
                </div>
              </div>
            </div>
          </section>

          {cacheStats && (
            <section
              className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu
                    className={`w-5 h-5 ${theme.accentTextClass}`}
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-lg font-bold">
                    Cache RAM Cotes Actives &amp; Concurrence
                  </h3>
                </div>
                <span className="px-2.5 py-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-bold">
                  {cacheStats.engine} · TTL {cacheStats.ttlSeconds}s
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className="opacity-75">Taux de succès cache</div>
                  <div className="font-mono-tabular text-lg font-extrabold text-[#065F46]">
                    {cacheStats.hitRatePercent}%
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className="opacity-75">Matchs en cache</div>
                  <div className="font-mono-tabular text-lg font-extrabold">
                    {cacheStats.cachedMatches}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className="opacity-75">Cache Hits</div>
                  <div className="font-mono-tabular text-lg font-extrabold">
                    {cacheStats.hits}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className="opacity-75">Cache Misses</div>
                  <div className="font-mono-tabular text-lg font-extrabold">
                    {cacheStats.misses}
                  </div>
                </div>
                <div className={`rounded-xl border p-3 ${theme.cardMutedClass}`}>
                  <div className="opacity-75">Invalidations</div>
                  <div className="font-mono-tabular text-lg font-extrabold">
                    {cacheStats.invalidations}
                  </div>
                </div>
              </div>
            </section>
          )}

          <section
            className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className="w-5 h-5 text-[#D91B24]"
                  aria-hidden="true"
                />
                <h3 className="font-display text-lg font-bold">
                  Détection Jeu Responsable &amp; Comportements à Risque
                </h3>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${
                  unresolvedAlerts.length > 0
                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B9141C]'
                    : 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                }`}
              >
                {unresolvedAlerts.length} alerte(s) active(s)
              </span>
            </div>

            {riskAlerts.length === 0 ? (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Aucun comportement à risque (hausse brutale de mise, rafale de
                tickets ou série de pertes consécutives) détecté pour le moment.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1 text-xs">
                {riskAlerts.map((al) => (
                  <div
                    key={al.id}
                    className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      al.resolved
                        ? theme.cardMutedClass
                        : al.severity === 'HIGH'
                          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#111827]'
                          : 'border-[#FDE68A] bg-[#FFFBEB] text-[#111827]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-bold">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                            al.severity === 'HIGH'
                              ? 'bg-[#D91B24] text-[#FFFFFF]'
                              : al.severity === 'MEDIUM'
                                ? 'bg-[#D97706] text-[#FFFFFF]'
                                : 'bg-[#374151] text-[#FFFFFF]'
                          }`}
                        >
                          {al.severity}
                        </span>
                        <span>@{al.username}</span>
                        <span className="font-mono-tabular text-[11px] text-[#4B5563]">
                          {new Date(al.createdAt).toLocaleString('fr-FR')}
                        </span>
                      </div>
                      <p className="font-medium text-[#111827]">{al.reason}</p>
                      <div className="flex flex-wrap gap-3 font-mono-tabular text-[11px] text-[#4B5563]">
                        {al.metrics.recentBets10Min !== undefined && (
                          <span>Tickets 10 min : {al.metrics.recentBets10Min}</span>
                        )}
                        {al.metrics.stakeSpikeRatio !== undefined && (
                          <span>Ratio mise : x{al.metrics.stakeSpikeRatio}</span>
                        )}
                        {al.metrics.consecutiveLosses !== undefined && (
                          <span>Pertes suivies : {al.metrics.consecutiveLosses}</span>
                        )}
                      </div>
                    </div>

                    {al.resolved ? (
                      <span className="px-2.5 py-1 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] font-bold shrink-0">
                        Traité
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleResolveRiskAlert(al.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-[#FFFFFF] font-bold cursor-pointer shrink-0"
                      >
                        Marquer comme traité
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section
            className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${theme.cardClass}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles
                  className={`w-5 h-5 ${theme.accentTextClass}`}
                  aria-hidden="true"
                />
                <h3 className="font-display text-lg font-bold">
                  Diagnostic IA Administrateur
                </h3>
              </div>
              <button
                type="button"
                disabled={diagLoading}
                onClick={() => void handleRunAiDiagnostic()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${theme.accentBgClass} ${theme.accentHoverClass}`}
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {diagLoading
                    ? 'Diagnostic en cours...'
                    : 'Lancer un Diagnostic IA'}
                </span>
              </button>
            </div>

            {diagnosticText ? (
              <div
                className={`rounded-xl border p-4 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed space-y-2 ${theme.cardMutedClass}`}
              >
                <div className="flex items-center gap-1.5 font-bold text-[#065F46]">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>Rapport généré ({diagModel})</span>
                </div>
                <div>{diagnosticText}</div>
              </div>
            ) : (
              <p className={`text-xs ${theme.textSecondaryClass}`}>
                Lancez un diagnostic IA complet pour auditer les matchs sans
                cotes, les coupons en vérification et l’état de synchronisation
                temps réel.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
