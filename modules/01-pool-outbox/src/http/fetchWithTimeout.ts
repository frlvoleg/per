import { TodoError } from '../errors';

// TODO(T3): never wait for a provider forever. Contract: TASKS.md → T3.
export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  throw new TodoError('T3', 'fetchWithTimeout');
}
