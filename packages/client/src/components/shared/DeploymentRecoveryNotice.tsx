import { useEffect, useState } from "react";
import {
  dismissDeploymentRecovery,
  getDeploymentRecoveryState,
  requestDeploymentRefresh,
  subscribeDeploymentRecovery,
  type DeploymentRecoveryState,
} from "../../pwa/deploymentRecovery";

export default function DeploymentRecoveryNotice() {
  const [state, setState] = useState<DeploymentRecoveryState>(
    getDeploymentRecoveryState,
  );

  useEffect(() => subscribeDeploymentRecovery(setState), []);

  if (state.status === "idle") return null;
  const refreshDisabled = state.status === "blocked-operation" || state.status === "blocked-offline";

  return (
    <div className="deployment-recovery-notice" role="status">
      <div>
        <strong>加载遇到问题</strong>
        <span>{state.message}</span>
      </div>
      <div className="deployment-recovery-actions">
        <button
          type="button"
          disabled={refreshDisabled}
          onClick={requestDeploymentRefresh}
        >
          打开兼容版
        </button>
        <button type="button" className="deployment-recovery-later" onClick={dismissDeploymentRecovery}>
          关闭
        </button>
      </div>
    </div>
  );
}
