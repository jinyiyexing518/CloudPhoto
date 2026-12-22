import { Component, createRef, ErrorInfo, ReactNode, useSyncExternalStore, type Ref } from "react";
import { getDangerousOperationSnapshot, subscribeDangerousOperation } from "../../pwa/dangerousOperationGate";
import { isTemporarySession } from "../../services/http";
import {
  classifyDeploymentChunkFailure,
  requestDeploymentRefresh,
} from "../../pwa/deploymentRecovery";

interface Props {
  children: ReactNode;
  /** Shown instead of the default fallback UI (optional) */
  fallback?: ReactNode | ((error: Error) => ReactNode);
  /** Label shown in the error card header (e.g. the tab name) */
  label?: string;
  recovery?: boolean;
}

interface State {
  error: Error | null;
}

function watchAvailability(notify: () => void) {
  const unsubscribe = subscribeDangerousOperation(notify);
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    unsubscribe();
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

function compatibilityBlock() {
  if (getDangerousOperationSnapshot().active) return "当前操作完成后可打开兼容版";
  return navigator.onLine === false ? "联网后可打开兼容版" : "";
}

function CompatibilityButton({ buttonRef, onRetry }: { buttonRef?: Ref<HTMLButtonElement>; onRetry: () => void }) {
  const block = useSyncExternalStore(watchAvailability, compatibilityBlock);
  return (
    <button ref={buttonRef} type="button" className="error-boundary-retry" disabled={!!block} onClick={onRetry}>
      {block || "打开兼容版"}
    </button>
  );
}

export function renderErrorFallback(
  label: string | undefined,
  recovery: boolean | undefined,
  onRetry: () => void,
  buttonRef?: Ref<HTMLButtonElement>,
) {
  return (
    <div className="error-boundary-card" role="alert" aria-live="assertive">
      <p className="error-boundary-title">
        {label ?? "页面"}暂时无法加载
      </p>
      <p className="error-boundary-detail">
        {recovery
          ? isTemporarySession()
            ? "可以切换到兼容版，临时登录需要重新验证。"
            : "可以用兼容版继续，无需清理浏览器数据。"
          : "请稍后重试。"}
      </p>
      {recovery
        ? <CompatibilityButton buttonRef={buttonRef} onRetry={onRetry} />
        : <button ref={buttonRef} type="button" className="error-boundary-retry" onClick={onRetry}>重试</button>}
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

    const offerCompatibility = recovery && classifyDeploymentChunkFailure(error, window.location.origin) !== null;
    return renderErrorFallback(
      label,
      offerCompatibility,
      offerCompatibility ? requestDeploymentRefresh : this.handleReset,
      this.retryButtonRef,
    );
  }
}
