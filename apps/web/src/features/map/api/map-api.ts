import type { SystemMap } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const mapApi = {
  getMap: () => apiClient.get<SystemMap>('/api/map'),
};
