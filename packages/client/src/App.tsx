import { Suspense } from "react";
import AuthPage, { BasicAuthPage } from "./components/auth/AuthPage";
import ErrorBoundary, { lazyView } from "./components/shared/ErrorBoundary";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import { setDangerousOperationActivity } from "./pwa/dangerousOperationGate";
import { reportLazyBoundaryFailure } from "./pwa/deploymentRecovery";
import { getToken, preloadApiHedgePolicy } from "./services/http";

const importWorkspace = () => import("./AuthenticatedApp");
const AuthenticatedApp = lazyView(() => importWorkspace().catch(async (error) => {
  const { default: retryWorkspace } = await import("./pwa/retryWorkspace");
  return retryWorkspace(error, importWorkspace);
}));

function loadAuthenticatedApp() {
  void preloadApiHedgePolicy().catch(reportLazyBoundaryFailure);
  AuthenticatedApp.preload();
}

let authSequence = 0;
function beginAuthIntent() {
  // A missing preload must not navigate away before the form saves its session.
  const operation = `auth:${++authSequence}`;
  setDangerousOperationActivity(operation, true, "正在验证账号");
  loadAuthenticatedApp();
  return () => setDangerousOperationActivity(operation, false, "");
}

export function preloadSavedWorkspace() {
  if (getToken()) loadAuthenticatedApp();
}

function AppSplash() {
  return (
    <div className="app-splash">
      <div className="app-splash-icon">📷</div>
      <div className="app-splash-title">Cloud Photo</div>
      <div className="app-splash-dots">
        <span /><span /><span />
      </div>
    </div>
  );
}

function App() {
  const { user, loading } = useAuth();

  return (
    <ToastProvider key={user?.id}>
      {loading ? <AppSplash /> : !user ? (
        <ErrorBoundary fallback={<BasicAuthPage onAuthIntent={beginAuthIntent} />}>
          <AuthPage onAuthIntent={beginAuthIntent} />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary label="照片空间">
          <Suspense fallback={<AppSplash />}>
            <AuthenticatedApp />
          </Suspense>
        </ErrorBoundary>
      )}
    </ToastProvider>
  );
}

function AppWithProvider() {
  return (
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

export default AppWithProvider;
