import type {
  MinecraftBackup,
  MinecraftBackupActionResult,
  MinecraftConfig,
  MinecraftCrashReportDetail,
  MinecraftCrashReportItem,
  MinecraftDatapackItem,
  MinecraftGracefulPowerBody,
  MinecraftGracefulPowerResult,
  MinecraftIconResult,
  MinecraftJsonConfigName,
  MinecraftJsonConfigResponse,
  MinecraftJvmConfig,
  MinecraftLivePing,
  MinecraftMod,
  MinecraftModrinthInstallBody,
  MinecraftModrinthInstallResult,
  MinecraftModrinthSearchResponse,
  MinecraftPlayerActionBody,
  MinecraftPlayerActionResult,
  MinecraftPlayersOverview,
  MinecraftPropertiesResponse,
  MinecraftRconResult,
  MinecraftStatus,
  MinecraftWorldInfo,
  ProjectsOverview,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';
import { uploadMultipartWithProgress } from '@/features/files/api/files.api';

export const appsApi = {
  getProjects: () => apiClient.get<ProjectsOverview>('/api/apps/projects'),

  // Minecraft core
  getMinecraftStatus: () => apiClient.get<MinecraftStatus>('/api/apps/minecraft/status'),
  getMinecraftPing: () => apiClient.get<MinecraftLivePing>('/api/apps/minecraft/ping'),
  saveMinecraftConfig: (body: MinecraftConfig) =>
    apiClient.put<MinecraftConfig>('/api/apps/minecraft/config', body),
  minecraftPower: (action: 'start' | 'stop' | 'restart') =>
    apiClient.post<{ ok: boolean }>(`/api/apps/minecraft/power/${action}`),
  minecraftGracefulPower: (body: MinecraftGracefulPowerBody) =>
    apiClient.post<MinecraftGracefulPowerResult>('/api/apps/minecraft/power/graceful', body),
  minecraftRcon: (command: string) =>
    apiClient.post<MinecraftRconResult>('/api/apps/minecraft/rcon', { command }),

  // Server Icon (64×64 PNG)
  minecraftIconUrl: (cacheBust?: number | string) =>
    `/api/apps/minecraft/icon${cacheBust !== undefined ? `?v=${encodeURIComponent(String(cacheBust))}` : ''}`,
  uploadMinecraftIcon: (dataBase64: string) =>
    apiClient.put<MinecraftIconResult>('/api/apps/minecraft/icon', { dataBase64 }),
  deleteMinecraftIcon: () => apiClient.delete<MinecraftIconResult>('/api/apps/minecraft/icon'),

  // Players & Access Control
  getMinecraftPlayers: () => apiClient.get<MinecraftPlayersOverview>('/api/apps/minecraft/players'),
  playerAvatarUrl: (nameOrUuid: string) =>
    `/api/apps/minecraft/players/${encodeURIComponent(nameOrUuid)}/avatar`,
  executePlayerAction: (body: MinecraftPlayerActionBody) =>
    apiClient.post<MinecraftPlayerActionResult>('/api/apps/minecraft/players/action', body),

  // Mods & Modrinth
  listMods: () => apiClient.get<MinecraftMod[]>('/api/apps/minecraft/mods'),
  toggleMod: (fileName: string, enable: boolean) =>
    apiClient.post<{ ok: boolean }>('/api/apps/minecraft/mods/toggle', { fileName, enable }),
  uploadMod: (file: File, onProgress?: (percent: number) => void) =>
    uploadMultipartWithProgress<MinecraftMod>('/api/apps/minecraft/mods/upload', file, onProgress),
  deleteMod: (fileName: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/apps/minecraft/mods/${encodeURIComponent(fileName)}`),
  searchModrinth: (params: { q: string; gameVersion?: string; loader?: string }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.gameVersion !== undefined) qs.set('gameVersion', params.gameVersion);
    if (params.loader !== undefined) qs.set('loader', params.loader);
    return apiClient.get<MinecraftModrinthSearchResponse>(
      `/api/apps/minecraft/modrinth/search?${qs.toString()}`,
    );
  },
  installModrinthMod: (body: MinecraftModrinthInstallBody) =>
    apiClient.post<MinecraftModrinthInstallResult>('/api/apps/minecraft/modrinth/install', body),

  // Properties & JSON configs
  getProperties: () => apiClient.get<MinecraftPropertiesResponse>('/api/apps/minecraft/properties'),
  updateProperties: (entries: Array<{ key: string; value: string }>, opts?: { merge?: boolean }) =>
    apiClient.put<MinecraftPropertiesResponse>('/api/apps/minecraft/properties', {
      entries,
      ...(opts?.merge ? { merge: true } : {}),
    }),

  getJsonConfig: (fileName: MinecraftJsonConfigName) =>
    apiClient.get<MinecraftJsonConfigResponse>(
      `/api/apps/minecraft/json/${encodeURIComponent(fileName)}`,
    ),
  updateJsonConfig: (fileName: MinecraftJsonConfigName, raw: string) =>
    apiClient.put<MinecraftJsonConfigResponse>(
      `/api/apps/minecraft/json/${encodeURIComponent(fileName)}`,
      { raw },
    ),

  // Crash reports, Worlds, Datapacks, JVM
  listCrashReports: () =>
    apiClient.get<MinecraftCrashReportItem[]>('/api/apps/minecraft/crash-reports'),
  readCrashReport: (fileName: string) =>
    apiClient.get<MinecraftCrashReportDetail>(
      `/api/apps/minecraft/crash-reports/${encodeURIComponent(fileName)}`,
    ),
  listWorlds: () => apiClient.get<MinecraftWorldInfo[]>('/api/apps/minecraft/worlds'),
  toggleDatapack: (worldName: string, fileName: string, enable: boolean) =>
    apiClient.post<{ ok: boolean }>('/api/apps/minecraft/datapacks/toggle', {
      worldName,
      fileName,
      enable,
    }),
  uploadDatapack: (worldName: string, file: File, onProgress?: (percent: number) => void) =>
    uploadMultipartWithProgress<MinecraftDatapackItem>(
      `/api/apps/minecraft/worlds/${encodeURIComponent(worldName)}/datapacks/upload`,
      file,
      onProgress,
    ),
  getJvmConfig: () => apiClient.get<MinecraftJvmConfig>('/api/apps/minecraft/jvm'),
  updateJvmConfig: (rawArgs: string) =>
    apiClient.put<MinecraftJvmConfig>('/api/apps/minecraft/jvm', { rawArgs }),

  // Backups
  listBackups: () => apiClient.get<MinecraftBackup[]>('/api/apps/minecraft/backups'),
  createBackup: () => apiClient.post<MinecraftBackupActionResult>('/api/apps/minecraft/backups'),
  restoreBackup: (fileName: string) =>
    apiClient.post<MinecraftBackupActionResult>(
      `/api/apps/minecraft/backups/${encodeURIComponent(fileName)}/restore`,
    ),
  backupDownloadUrl: (fileName: string) =>
    `/api/apps/minecraft/backups/${encodeURIComponent(fileName)}/download`,
  uploadBackup: (file: File, onProgress?: (percent: number) => void) =>
    uploadMultipartWithProgress<MinecraftBackup>(
      '/api/apps/minecraft/backups/upload',
      file,
      onProgress,
    ),
  deleteBackup: (fileName: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/apps/minecraft/backups/${encodeURIComponent(fileName)}`),
};
