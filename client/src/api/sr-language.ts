import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SrLanguageId, SrLanguageStatus } from '@muxus/shared';
import { apiFetch } from './http.js';

const STATUS_KEY = ['sr-language'] as const;

/** The srpls program and the YANG models on this computer, for the settings. */
export function useSrLanguageStatus(enabled = true) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => apiFetch<SrLanguageStatus>('/api/sr-language'),
    enabled,
    refetchInterval: 5_000,
  });
}

export function useRemoveSrModels() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ language, version }: { language: SrLanguageId; version: string }) =>
      apiFetch<{ ok: true }>(
        `/api/sr-language/models/${encodeURIComponent(language)}/${encodeURIComponent(version)}`,
        { method: 'DELETE' },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  });
}
