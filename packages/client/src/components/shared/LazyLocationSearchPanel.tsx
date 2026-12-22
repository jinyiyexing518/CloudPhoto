import { lazy, Suspense, type ComponentProps } from "react";
import { reportLazyBoundaryFailure } from "../../pwa/deploymentRecovery";
import ErrorBoundary from "./ErrorBoundary";

const LocationSearchPanel = lazy(() => import("./LocationSearchPanel"));

export default function LazyLocationSearchPanel(props: ComponentProps<typeof LocationSearchPanel>) {
  return (
    <ErrorBoundary label="位置搜索" recovery onError={reportLazyBoundaryFailure}>
      <Suspense fallback={<span role="status">正在加载位置搜索…</span>}>
        <LocationSearchPanel {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
