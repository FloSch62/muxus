import { queryOptions, useQuery } from '@tanstack/react-query';
import { fetchPasswordVaultStatus } from './password-vault.js';

export const passwordVaultStatusQuery = queryOptions({
  queryKey: ['password-vault'],
  queryFn: fetchPasswordVaultStatus,
});

export function usePasswordVaultStatus(enabled = true) {
  return useQuery({ ...passwordVaultStatusQuery, enabled });
}
