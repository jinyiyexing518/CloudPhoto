import { API_BASE } from "../utils/apiBase";
import { authHeaders, fetchWithTimeout } from "./http";

async function postAccountChange(path: string, data: object, fallback: string): Promise<void> {
  const res = await fetchWithTimeout(`${API_BASE}/auth/${path}`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed" }));
    throw new Error((err as { error?: string }).error ?? fallback);
  }
}

export function addAdminApi(data: { email?: string; username?: string }): Promise<void> {
  return postAccountChange("admins", data, "Failed to add admin");
}

export function changePasswordApi(data: { currentPassword: string; newPassword: string }): Promise<void> {
  return postAccountChange("change-password", data, "Failed to change password");
}
