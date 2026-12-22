import { classifyDeploymentChunkFailure } from "./deploymentRecovery";

export default async function retryWorkspace<T>(error: unknown, load: () => Promise<T>): Promise<T> {
  const failure = classifyDeploymentChunkFailure(error, location.origin);
  if (!failure) throw error;
  if (failure.kind === "css") {
    // Vite remembers the failed link as preloaded. A second import alone would
    // mount an unstyled workspace, so restore this build's CSS before retrying.
    const { default: css } = await import("../authenticated.css?inline");
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  }
  return load();
}
