import { useEffect, useState } from "react";
import type { Photo } from "../../services/photoApi";
import { reportLazyBoundaryFailure } from "../../pwa/deploymentRecovery";
import { getAuthGeneration } from "../../services/http";
import { readGpsCoordinates } from "../../utils/gpsCoordinates";

function workspaceForPhoto(name: string): string {
  const [kind = "", owner = ""] = name.split("/");
  return `${kind}/${owner}`;
}

export function usePhotoLocationAddress(photo: Photo | null): {
  address: string | null;
  loading: boolean;
  status: "missing-coordinates" | "loading" | "resolved" | "unavailable";
} {
  const photoName = photo?.name ?? "";
  const gps = readGpsCoordinates(photo?.gpsLat, photo?.gpsLon);
  const lat = gps?.lat ?? Number.NaN;
  const lon = gps?.lon ?? Number.NaN;
  const identity = `${photoName}:${photo?.gpsLat ?? ""}:${photo?.gpsLon ?? ""}`;
  const hasCoordinates = Boolean(photoName) && Number.isFinite(lat) && Number.isFinite(lon);
  const [result, setResult] = useState<{
    identity: string;
    address: string | null;
    loading: boolean;
    status: "missing-coordinates" | "loading" | "resolved" | "unavailable";
  }>({ identity: "", address: null, loading: false, status: "missing-coordinates" });

  useEffect(() => {
    if (!hasCoordinates) {
      setResult(current => current.identity === "" ? current : {
        identity: "", address: null, loading: false, status: "missing-coordinates",
      });
      return;
    }
    const generation = getAuthGeneration();
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && generation === getAuthGeneration();
    const resolve = async () => {
      try {
        const { reverseGeocode } = await import("../../utils/geocode");
        if (!isCurrent()) return;
        const value = await reverseGeocode(lat, lon, {
          signal: controller.signal,
          workspace: workspaceForPhoto(photoName),
        });
        if (!isCurrent()) return;
        setResult({ identity, address: value, loading: false, status: value ? "resolved" : "unavailable" });
      } catch (error) {
        if (!isCurrent()) return;
        reportLazyBoundaryFailure(error);
        setResult({ identity, address: null, loading: false, status: "unavailable" });
      }
    };
    setResult({ identity, address: null, loading: true, status: "loading" });
    void resolve();
    return () => controller.abort(new DOMException("Photo changed", "AbortError"));
  }, [hasCoordinates, identity, lat, lon, photoName]);

  return result.identity === identity
    ? { address: result.address, loading: result.loading, status: result.status }
    : {
        address: null,
        loading: hasCoordinates,
        status: hasCoordinates ? "loading" : "missing-coordinates",
      };
}
