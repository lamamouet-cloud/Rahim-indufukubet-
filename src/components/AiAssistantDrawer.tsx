import { FormEvent, useState } from 'react';
import { Bot, Globe, Send, Sparkles, X } from 'lucide-react';
import { ThemeConfig } from '../data/themes';
import type { WebSearchMatchItem } from '../types/game';
import { apiRequest } from '../utils/api';

interface AiAssistantDrawerProps {
  theme: ThemeConfig;
  open: boolean;
  onClose: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
}

const QUICK_PROMPTS = [
  'Quels matchs sont en direct en ce moment ?',
  'Résume les affiches ouvertes du jour et les cotes vérifiées.',
  'Comment fonctionnent le transfert joueur et le solde Jeu uniquement ?',
  'Analyse la gestion prudente de ma bankroll en FCFA.',
];

export function AiAssistantDrawer({
  theme,
  open,
  onClose,
}: AiAssistantDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Bonjour ! Je suis l’IA Sportive Intégrée d’INDUFUKUBET (sans clé API externe). Posez-moi une question sur les matchs réels, les cotes, la communauté ou lancez une recherche web de rencontres ci-dessous.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const [webQuery, setWebQuery] = useState('');
  const [webLoading, setWebLoading] = useState(false);
  const [webResults, setWebResults] = useState<WebSearchMatchItem[]>([]);
  const [webError, setWebError] = useState<string | null>(null);

  if (!open) return null;

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await apiRequest<{
        reply: string;
        model: string;
        groundedMatchesCount?: number;
      }>('/api/ai/assistant', {
        method: 'POST',
        body: { prompt: clean },
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          model: res.model,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Impossible de joindre l’IA sportive intégrée pour le moment.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleWebSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = webQuery.trim();
    if (!q || webLoading) return;
    setWebLoading(true);
    setWebError(null);
    try {
      const res = await apiRequest<{
        items: WebSearchMatchItem[];
        sources: string[];
      }>(`/api/ai/web-search?q=${encodeURIComponent(q)}`);
      setWebResults(res.items ?? []);
      if ((res.items ?? []).length === 0) {
        setWebError('Aucune rencontre publique trouvée pour cette recherche.');
      }
    } catch (err) {
      setWebError(
        err instanceof Error ? err.message : 'Erreur lors de la recherche web.'
      );
    } finally {
      setWebLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="IA Sportive Intégrée INDUFUKUBET"
      className="fixed inset-0 z-50 bg-[#0D1526] flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md h-full bg-[#FFFFFF] text-[#111827] border-l border-[#E5E7EB] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#E5E7EB] bg-[#FFFFFF] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#D91B24] text-[#FFFFFF] flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold leading-tight text-[#111827] truncate">
                IA Sportive INDUFUKUBET
              </h2>
              <p className="text-[11px] text-[#059669] font-semibold truncate">
                Intégrée sans clé API · Web &amp; Base
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer l'assistant"
            className="p-2 rounded-xl bg-[#F1F2F4] hover:bg-[#E5E7EB] border border-[#E5E7EB] text-[#111827] cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Recherche Web sans clé API */}
        <div className="p-3 border-b border-[#E5E7EB] bg-[#F8FAFC] space-y-2">
          <form onSubmit={handleWebSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Globe
                className="w-3.5 h-3.5 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={webQuery}
                onChange={(e) => setWebQuery(e.target.value)}
                placeholder="Recherche web matchs (ex: Real Madrid, PSG)..."
                className="w-full rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] text-[#111827] pl-8 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#D91B24]"
              />
            </div>
            <button
              type="submit"
              disabled={webLoading || !webQuery.trim()}
              className="px-3 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-[#FFFFFF] text-xs font-bold cursor-pointer min-h-[38px] whitespace-nowrap disabled:bg-[#94A3B8]"
            >
              {webLoading ? 'Recherche...' : 'Chercher'}
            </button>
          </form>

          {webError && (
            <p className="text-[11px] font-semibold text-[#B9141C]">{webError}</p>
          )}

          {webResults.length > 0 && (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {webResults.slice(0, 5).map((item, idx) => (
                <div
                  key={`${item.homeTeam}-${item.awayTeam}-${idx}`}
                  className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-2.5 text-[11px] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#111827] truncate">
                      {item.homeTeam} vs {item.awayTeam}
                    </div>
                    <div className="text-[#4B5563] truncate">
                      {item.competitionName} · {item.sourceProvider}
                    </div>
                    {item.odds && (
                      <div className="font-mono-tabular text-[#059669] font-bold mt-0.5">
                        1: {item.odds.homeOdd ?? '-'} · N: {item.odds.drawOdd ?? '-'} · 2:{' '}
                        {item.odds.awayOdd ?? '-'}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void sendPrompt(
                        `Analyse le match ${item.homeTeam} vs ${item.awayTeam} (${item.competitionName}) trouvé sur le web.`
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#D91B24] text-[#FFFFFF] font-bold whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Analyser
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F4F5F7]">
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-[#4B5563] flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#D91B24]" aria-hidden="true" />
              <span>Questions rapides</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void sendPrompt(q)}
                  className="text-left text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] hover:bg-[#F1F2F4] border border-[#E5E7EB] text-[#111827] cursor-pointer transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-2xl p-3 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#D91B24] text-[#FFFFFF] ml-8'
                    : 'bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB] mr-6'
                }`}
              >
                {msg.text}
                {msg.model && (
                  <div className="mt-1.5 text-[10px] font-mono-tabular text-[#6B7280]">
                    Moteur : {msg.model}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="rounded-2xl p-3 text-xs bg-[#FFFFFF] border border-[#E5E7EB] text-[#4B5563] mr-6">
                Analyse des rencontres et coupons en cours...
              </div>
            )}
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-3.5 border-t border-[#E5E7EB] bg-[#FFFFFF] flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Posez votre question (matchs, cotes, règles)..."
            className={`flex-1 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm focus:outline-none focus:ring-2 ${theme.inputClass}`}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Envoyer"
            className="p-2.5 rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center disabled:bg-[#F09BA0]"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
