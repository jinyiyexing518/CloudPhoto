import { Component, createRef, ErrorInfo, ReactNode, type Ref } from "react";
import {
  classifyDeploymentChunkFailure,
  getDeploymentRecoveryState,
  requestDeploymentRefresh,
} from "../../pwa/deploymentRecovery";

interface Props {
  children: ReactNode;
  /** Shown instead of the default fallback UI (optional) */
  fallback?: ReactNode | ((error: Error) => ReactNode);
  /** Label shown in the error card header (e.g. the tab name) */
  label?: string;
  recovery?: boolean;
  onError?: (error: Error) => void;
}

interface State {
  error: Error | null;
}

export function renderErrorFallback(
  label: string | undefined,
  recovery: boolean | undefined,
  onRetry: () => void,
  buttonRef?: Ref<HTMLButtonElement>,
) {
  return (
    <div className="error-boundary-card" role="alert" aria-live="assertive">
      <div className="error-boundary-icon">⚠️</div>
      <p className="error-boundary-title">
        {label ? `「${label}」暂时无法加载` : "页面暂时无法加载"}
      </p>
      <p className="error-boundary-detail">
        {recovery
          ? "应用可能已有新版本，请刷新新版资源后继续。"
          : "请稍后重试；如果问题持续，请刷新页面。"}
      </p>
      <button
        ref={buttonRef}
        type="button"
        className="error-boundary-retry"
        onClick={onRetry}
      >
        {recovery ? "刷新新版" : "重试"}
      </button>
    </div>
  );
}

/**
 * Catches render / lifecycle errors in the subtree and shows a recovery UI
 * instead of letting the whole app go white.
 *
 * Usage:
 *   <ErrorBoundary key={activeTab} label={activeTab}>
 *     {tabContent}
 *   </ErrorBoundary>
 *
 * The `key` prop is intentional: when the user switches tabs React remounts
 * this component, clearing any previous error state automatically.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };
  private retryButtonRef = createRef<HTMLButtonElement>();

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary] Caught render error:", error, info.componentStack);
    this.props.onError?.(error);
    this.retryButtonRef.current?.focus();
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    const { children, fallback, label, recovery } = this.props;

    if (!error) return children;

    if (fallback !== undefined) {
      return typeof fallback === "function" ? fallback(error) : fallback;
    }

    // Vite may swallow a failed import, leaving React with only a render error.
    const refresh = recovery && (
      getDeploymentRecoveryState().status !== "idle"
      || classifyDeploymentChunkFailure(error, window.location.origin) !== null
    );
    return renderErrorFallback(
      label,
      refresh,
      refresh ? requestDeploymentRefresh : this.handleReset,
      this.retryButtonRef,
    );
  }
}
