import {
  lazy,
  Suspense,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useAuth } from "../../contexts/AuthContext";
import {
  reportLazyBoundaryFailure,
  requestDeploymentRefresh,
} from "../../pwa/deploymentRecovery";
import ErrorBoundary, { renderErrorFallback } from "../shared/ErrorBoundary";
import PasswordField from "./PasswordField";
import type { RegisterFormProps } from "./RegisterForm";

type AuthTab = "login" | "register";

type AuthPageProps = Pick<RegisterFormProps, "onAuthIntent">;

let registerFormPromise: Promise<typeof import("./RegisterForm")> | null = null;

function RegisterFormUnavailable({ active }: RegisterFormProps) {
  return (
    <div
      id="register-panel"
      className="auth-form"
      role="tabpanel"
      aria-labelledby="register-tab"
      hidden={!active}
    >
      {renderErrorFallback(
        "注册表单",
        true,
        requestDeploymentRefresh,
      )}
    </div>
  );
}

const unavailableRegisterFormModule: typeof import("./RegisterForm") = {
  default: RegisterFormUnavailable,
};

const loadRegisterForm = () => {
  registerFormPromise ??= import("./RegisterForm").then(
    (module) => module ?? unavailableRegisterFormModule,
    (error) => {
      reportLazyBoundaryFailure(error);
      return unavailableRegisterFormModule;
    },
  );
  return registerFormPromise;
};
const RegisterForm = lazy(loadRegisterForm);
function InstallGuidance() {
  return <p>浏览器菜单安装；iOS：分享 → 添加到主屏幕。</p>;
}
const installGuidance = { default: InstallGuidance };
const PwaInstallEntry = lazy(() =>
  import("../../pwa/PwaInstallEntry").then(
    (module) => module ?? installGuidance,
    () => installGuidance,
  )
);

export function BasicAuthPage(props: AuthPageProps) {
  return (
    <main className="auth-page">
      <div className="auth-shell auth-basic">
        <AuthPanel {...props} basic />
      </div>
    </main>
  );
}

export default function AuthPage(props: AuthPageProps) {
  if (location.pathname === "/online.html") return <BasicAuthPage {...props} />;
  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-brand" aria-labelledby="auth-brand-title">
          <div className="auth-logo">
            <span className="auth-logo-mark" aria-hidden="true">
              <svg viewBox="0 0 48 48" focusable="false">
                <path d="M15.5 37h20a9.5 9.5 0 0 0 1.1-18.94A13 13 0 0 0 11.48 19.8 8.7 8.7 0 0 0 15.5 37Z" />
                <path d="M19 26.5 23 31l7-8" />
              </svg>
            </span>
            <span className="auth-logo-text" id="auth-brand-title">CloudPhoto</span>
          </div>
          <div className="auth-brand-copy">
            <p className="auth-eyebrow">你的照片时光集</p>
            <h1>把散落的照片，整理成随时可回看的时光</h1>
            <p className="auth-brand-lead">
              按时间浏览、归入相册，在熟悉的设备上继续回顾每段记录。
            </p>
          </div>
          <ul className="auth-value-list">
            {["清晰的时间线浏览", "相册与回忆集中整理", "适配电脑与手机屏幕"].map((text, index) => (
              <li key={text}><span aria-hidden="true">0{index + 1}</span>{text}</li>
            ))}
          </ul>
        </section>
        <AuthPanel {...props} />
      </div>
    </main>
  );
}

function AuthPanel({ onAuthIntent, basic = false }: AuthPageProps & { basic?: boolean }) {
  const { login, temporary } = useAuth();
  const [tab, setTab] = useState<AuthTab>("login");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [registrationOpened, setRegistrationOpened] = useState(false);

  const loginTabRef = useRef<HTMLButtonElement>(null);
  const registerTabRef = useRef<HTMLButtonElement>(null);

  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const finishAuth = onAuthIntent?.();
    setLoading(true);
    try {
      await login(loginUsername.trim(), loginPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请稍后重试");
    } finally {
      finishAuth?.();
      setLoading(false);
    }
  };

  const switchTab = (nextTab: AuthTab) => {
    if (nextTab === "register") {
      setRegistrationOpened(true);
      void loadRegisterForm();
    }
    setTab(nextTab);
    setError("");
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;

    event.preventDefault();
    const nextTab =
      event.key === "Home"
        ? "login"
        : event.key === "End"
          ? "register"
          : tab === "login"
            ? "register"
            : "login";
    switchTab(nextTab);
    requestAnimationFrame(() => {
      const nextTabButton = nextTab === "login" ? loginTabRef : registerTabRef;
      nextTabButton.current?.focus();
    });
  };

  return (
    <section className="auth-panel" aria-labelledby="auth-panel-title">
      <header className="auth-panel-header">
        <p className="auth-panel-kicker">{basic ? "CloudPhoto · 兼容版" : tab === "login" ? "欢迎回来" : "加入 CloudPhoto"}</p>
        <h2 id="auth-panel-title">{tab === "login" ? "登录账号" : "创建账号"}</h2>
        <p>{temporary
          ? "浏览器限制了存储。登录仅在当前页面有效，关闭或刷新后需重新登录。"
          : tab === "login" ? "继续查看和整理你的照片" : "填写以下信息即可开始使用"}</p>
      </header>

      <div className="auth-tabs" role="tablist" aria-label="账号入口">
        <button
          ref={loginTabRef}
          id="login-tab"
          className={`auth-tab${tab === "login" ? " active" : ""}`}
          type="button"
          role="tab"
          aria-selected={tab === "login"}
          aria-controls="login-panel"
          tabIndex={tab === "login" ? 0 : -1}
          onClick={() => switchTab("login")}
          onKeyDown={handleTabKeyDown}
        >
          登录
        </button>
        <button
          ref={registerTabRef}
          id="register-tab"
          className={`auth-tab${tab === "register" ? " active" : ""}`}
          type="button"
          role="tab"
          aria-selected={tab === "register"}
          aria-controls="register-panel"
          tabIndex={tab === "register" ? 0 : -1}
          onClick={() => switchTab("register")}
          onPointerEnter={() => void loadRegisterForm()}
          onFocus={() => void loadRegisterForm()}
          onKeyDown={handleTabKeyDown}
        >
          注册
        </button>
      </div>

      {tab === "login" && error && (
        <div className="auth-error" role="alert" aria-live="assertive">
          {error}
        </div>
      )}

      {tab === "login" && (
        <div
          id="login-panel"
          role="tabpanel"
          aria-labelledby="login-tab"
        >
          <form
            className="auth-form"
            onSubmit={handleLogin}
            onInput={(event) =>
              (event.target as HTMLInputElement).setCustomValidity("")
            }
            onInvalid={(event) => {
              const input = event.target as HTMLInputElement;
              input.setCustomValidity(input.id === "login-username" ? "请输入用户名" : "请输入密码");
            }}
            aria-busy={loading}
          >
            <div className="auth-field">
              <label htmlFor="login-username">用户名</label>
              <input
                id="login-username"
                type="text"
                value={loginUsername}
                onChange={(event) => setLoginUsername(event.target.value)}
                placeholder="请输入用户名"
                required
                autoComplete="username"
                inputMode="text"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            {basic ? (
              <div className="auth-field">
                <label htmlFor="login-password">密码</label>
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="请输入密码"
                  value={loginPassword}
                  onChange={(event) => setLoginPassword(event.target.value)}
                />
              </div>
            ) : (
              <PasswordField
                id="login-password"
                label="密码"
                value={loginPassword}
                onChange={setLoginPassword}
                placeholder="请输入密码"
                autoComplete="current-password"
              />
            )}
            <button
              className="auth-submit"
              type="submit"
              disabled={loading}
              aria-busy={loading}
            >
              {loading ? "正在登录…" : "登录"}
            </button>
          </form>
        </div>
      )}
      {registrationOpened && (
        <Suspense
          fallback={tab === "register" ? (
            <div
              id="register-panel"
              className="auth-form"
              role="tabpanel"
              aria-labelledby="register-tab"
              aria-live="polite"
            >
              正在加载注册表单…
            </div>
          ) : null}
        >
          <ErrorBoundary fallback={<RegisterFormUnavailable active={tab === "register"} />}>
            <RegisterForm active={tab === "register"} onAuthIntent={onAuthIntent} />
          </ErrorBoundary>
        </Suspense>
      )}
      {!basic && (
        <ErrorBoundary fallback={<InstallGuidance />}>
          <Suspense fallback={null}>
            <PwaInstallEntry />
          </Suspense>
        </ErrorBoundary>
      )}
    </section>
  );
}
