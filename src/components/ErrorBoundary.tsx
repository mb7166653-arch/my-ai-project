import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Pyari AI ErrorBoundary caught error:', error, errorInfo);
  }

  private handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-white text-[#0d0d0d] flex flex-col items-center justify-center px-6 text-center">
          <h1 className="text-xl font-semibold tracking-tight mb-2">Something went wrong</h1>
          <p className="text-sm text-[#666666] max-w-sm mb-6">
            Pyari AI ran into a temporary issue. Please reload the app to continue your conversation.
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="min-h-[44px] px-6 rounded-full bg-[#0d0d0d] text-white text-sm font-medium hover:bg-[#262626] transition-colors cursor-pointer"
          >
            Reload Pyari AI
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
