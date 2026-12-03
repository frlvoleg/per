import type { Pool } from 'pg';
import { TodoError } from '../errors';
import type { BookingInput, CreatedBooking } from './types';

export interface IdempotentResult {
  /** true = this key was seen before and we returned the saved response */
  replayed: boolean;
  booking: CreatedBooking;
}

// TODO(T10): a repeated client request with the same Idempotency-Key must not create a second booking. Contract: TASKS.md → T10.
export async function createBookingIdempotent(pool: Pool, idempotencyKey: string, input: BookingInput): Promise<IdempotentResult> {
  throw new TodoError('T10', 'createBookingIdempotent');
}
