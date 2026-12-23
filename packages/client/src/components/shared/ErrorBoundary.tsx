import {
  Component, createElement, createRef, lazy,
  type Attributes, type ComponentProps, type ComponentType, type ErrorInfo, type ReactNode, type Ref,
} from "react";
import { reportLazyBoundaryFailure } from "../../pwa/deploymentRecovery";

interface Props {
  children: ReactNode;
  /** Shown instead of the default fallback UI (optional) */
  fallback?: ReactNode | ((retry: () => void) => ReactNode);
  /** Label shown in the error card header (e.g. the tab name) */
  label?: string;
}

interface State {
  error: Error | null;
}

class ViewLoadError extends Error {
  constructor(readonly reset: () => void, cause: unknown) {
    super("View could not be loaded", { cause });
  }
}

// React.lazy retains a rejected promise. Reset only that view on explicit retry;
// the surrounding form, session and other mounted panels stay untouched.
export function lazyView<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let pending: ReturnType<typeof load> | undefined;
  const prepare = () => pending ??= load();
  const create = () => lazy(async () => {
    try {
      const module = await prepare();
      if (!module?.default) throw new Error("Missing view module");
      return module;
    } catch (error) {
      throw new ViewLoadError(() => {
        pending = undefined;
        current = create();
      }, error);
    }
  });
  let current = create();

  function View(props: Attributes & ComponentProps<typeof current>) {
    return createElement(current, props);
  }
  View.preload = () => {
    if (!pending) void prepare().catch(reportLazyBoundaryFailure);
  };
  return View;
}

export function renderErrorFallback(
  label: string | undefined,
  onRetry: () => void,
  buttonRef?: Ref<HTMLButtonElement>,
) {
  return (
    <div className="error-boundary-card" role="alert" aria-live="assertive">
      <p className="error-boundary-title">
        {label ?? "页面"}暂时无法加载
      </p>
      <p className="error-boundary-detail">
        {navigator.onLine === false ? "网络已断开，联网后请重试。" : "请稍后重试。"}
      </p>
      <button ref={buttonRef} type="button" className="error-boundary-retry" onClick={onRetry}>重试</button>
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
    if (this.state.error instanceof ViewLoadError) this.state.error.reset();
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    const { children, fallback, label } = this.props;

    if (!error) return children;

    if (fallback !== undefined) {
      return typeof fallback === "function" ? fallback(this.handleReset) : fallback;
    }

    return renderErrorFallback(label, this.handleReset, this.retryButtonRef);
  }
}
