import type {
  MinecraftBackup,
  MinecraftBackupActionResult,
  MinecraftConfig,
  MinecraftJsonConfigName,
  MinecraftJsonConfigResponse,
  MinecraftMod,
  MinecraftPropertiesResponse,
  MinecraftRconResult,
  MinecraftStatus,
  ProjectsOverview,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';
import { uploadMultipartWithProgress } from '@/features/files/api/files.api';

export const appsApi = {
  getProjects: () => apiClient.get<ProjectsOverview>('/api/apps/projects'),

  // Minecraft
  getMinecraftStatus: () => apiClient.get<MinecraftStatus>('/api/apps/minecraft/status'),
  saveMinecraftConfig: (body: MinecraftConfig) =>
    apiClient.put<MinecraftConfig>('/api/apps/minecraft/config', body),
  minecraftPower: (action: 'start' | 'stop' | 'restart') =>
    apiClient.post<{ ok: boolean }>(`/api/apps/minecraft/power/${action}`),
  minecraftRcon: (command: string) =>
    apiClient.post<MinecraftRconResult>('/api/apps/minecraft/rcon', { command }),

  listMods: () => apiClient.get<MinecraftMod[]>('/api/apps/minecraft/mods'),
  toggleMod: (fileName: string, enable: boolean) =>
    apiClient.post<{ ok: boolean }>('/api/apps/minecraft/mods/toggle', { fileName, enable }),
  uploadMod: (file: File, onProgress?: (percent: number) => void) =>
    uploadMultipartWithProgress<MinecraftMod>('/api/apps/minecraft/mods/upload', file, onProgress),
  deleteMod: (fileName: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/apps/minecraft/mods/${encodeURIComponent(fileName)}`),

  getProperties: () => apiClient.get<MinecraftPropertiesResponse>('/api/apps/minecraft/properties'),
  updateProperties: (entries: Array<{ key: string; value: string }>) =>
    apiClient.put<MinecraftPropertiesResponse>('/api/apps/minecraft/properties', { entries }),

  getJsonConfig: (fileName: MinecraftJsonConfigName) =>
    apiClient.get<MinecraftJsonConfigResponse>(
      `/api/apps/minecraft/json/${encodeURIComponent(fileName)}`,
    ),
  updateJsonConfig: (fileName: MinecraftJsonConfigName, raw: string) =>
    apiClient.put<MinecraftJsonConfigResponse>(
      `/api/apps/minecraft/json/${encodeURIComponent(fileName)}`,
      { raw },
    ),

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
