import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class FirebaseErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    let displayMsg = error.message || 'Une erreur inattendue est survenue.';
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && parsed.operationType) {
        displayMsg = `Erreur de synchronisation Firestore (${parsed.operationType} sur ${parsed.path || 'document'}) : ${parsed.error || 'accès refusé'}.`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: displayMsg };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0F172A] text-[#FFFFFF] flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-[#334155] bg-[#1E293B] p-6 space-y-4">
            <h1 className="font-display text-xl font-extrabold text-[#F8FAFC]">
              Incident technique détecté
            </h1>
            <p className="text-sm text-[#CBD5E1] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="w-full rounded-xl bg-[#D91B24] hover:bg-[#B9141C] text-[#FFFFFF] font-bold py-3 px-4 text-sm cursor-pointer"
            >
              Revenir à l&apos;application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
