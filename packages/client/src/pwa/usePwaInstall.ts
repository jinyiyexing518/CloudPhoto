import { useEffect, useState } from "react";
import type { PwaInstallController, PwaInstallSnapshot } from "./installPrompt";

interface InstallState extends PwaInstallSnapshot {
  requestInstall: PwaInstallController["requestInstall"];
  instructions: string[];
}

export function usePwaInstall() {
  const [install, setInstall] = useState<InstallState>({
    mode: "manual",
    platform: "other",
    outcome: null,
    requestInstall: async () => ({ status: "guidance" }),
    instructions: ["从浏览器菜单选择“添加到主屏幕”或“安装应用”。"],
  });

  useEffect(() => {
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    // Installation and display-mode APIs must not be required to mount the album.
    void import("./installPrompt").then(({ getPwaInstallController, getPwaInstallGuidance }) => {
      if (closed) return;
      const controller = getPwaInstallController();
      const update = () => {
        const snapshot = controller.getSnapshot();
        setInstall({
          ...snapshot,
          instructions: getPwaInstallGuidance(snapshot.platform),
          requestInstall: controller.requestInstall,
        });
      };
      unsubscribe = controller.subscribe(update);
      update();
    }).catch(() => console.warn("[PWA] Native install unavailable; using browser instructions"));
    return () => {
      closed = true;
      unsubscribe?.();
    };
  }, []);
  return install;
}
