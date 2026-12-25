import type {
  PlatformExtendRequest,
  PlatformLibraryResponse,
  PlatformLive,
  PlatformOverview,
  PlatformPayment,
  PlatformSchool,
  PlatformSchoolDetail,
  PlatformUser,
} from "@school/shared";
import { apiFetch } from "../../shared/api-client.js";

export const getOverview = () => apiFetch<PlatformOverview>("/platform/overview");
export const getLive = () => apiFetch<PlatformLive>("/platform/live");
export const getSchools = () => apiFetch<PlatformSchool[]>("/platform/schools");
export const getSchool = (id: string) => apiFetch<PlatformSchoolDetail>(`/platform/schools/${id}`);
export const getPayments = () => apiFetch<PlatformPayment[]>("/platform/payments?limit=500");
export const getUsers = (f: { q?: string; role?: string; state?: string; limit?: number }) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) qs.set(k, String(v));
  return apiFetch<PlatformUser[]>(`/platform/users?${qs}`);
};
export const extendSchool = (id: string, body: PlatformExtendRequest) =>
  apiFetch<PlatformSchoolDetail>(`/platform/schools/${id}/extend`, { method: "POST", body: JSON.stringify(body) });

/** Э15.5: пространство библиотеки «Матиса» (заводится при первом открытии). */
export const openLibrary = () => apiFetch<PlatformLibraryResponse>("/platform/library", { method: "POST" });

/** Э15.4: блокировка пространства / аккаунта. */
export const blockSchool = (id: string, blocked: boolean) =>
  apiFetch<PlatformSchoolDetail>(`/platform/schools/${id}/block`, { method: "POST", body: JSON.stringify({ blocked }) });
export const blockUser = (id: string, blocked: boolean) =>
  apiFetch<{ ok: true }>(`/platform/users/${id}/block`, { method: "POST", body: JSON.stringify({ blocked }) });
