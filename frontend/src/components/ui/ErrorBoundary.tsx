import { Component, ErrorInfo, ReactNode } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** Optional label shown in the error UI to identify which area failed */
  area?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[ErrorBoundary${this.props.area ? ` — ${this.props.area}` : ""}]`,
      error,
      info.componentStack,
    );
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      return (
        <div
          role="alert"
          className="m-4 overflow-hidden rounded-md border border-destructive/40 bg-elevated shadow-sm"
        >
          <div className="flex flex-col items-center justify-center gap-3 bg-destructive/10 p-6 text-center">
            <AlertCircle
              size={24}
              aria-hidden="true"
              className="shrink-0 text-destructive"
            />
            <div className="min-w-0 max-w-md space-y-1">
              <p className="break-words text-sm font-semibold leading-tight text-text-primary">
                {this.props.area
                  ? `${this.props.area} encountered an error`
                  : "Something went wrong"}
              </p>
              {this.state.error && (
                <p className="break-words text-xs leading-relaxed text-text-secondary">
                  {this.state.error.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleReset}
              className="btn btn-danger btn-sm"
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
