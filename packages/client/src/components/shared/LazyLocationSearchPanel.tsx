import { Suspense, type ComponentProps } from "react";
import ErrorBoundary, { lazyView } from "./ErrorBoundary";

const LocationSearchPanel = lazyView(() => import("./LocationSearchPanel"));

export default function LazyLocationSearchPanel(props: ComponentProps<typeof LocationSearchPanel>) {
  return (
    <ErrorBoundary label="位置搜索">
      <Suspense fallback={<span role="status">正在加载位置搜索…</span>}>
        <LocationSearchPanel {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
