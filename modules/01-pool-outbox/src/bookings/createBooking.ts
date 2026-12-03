import type { Pool, PoolClient } from 'pg';
import { TodoError } from '../errors';
import type { BookingInput, CreatedBooking } from './types';

// TODO(T5): inside the CALLER's transaction: save the booking + its outbox jobs. No network here. Contract: TASKS.md → T5.
export async function insertBookingWithJobs(client: PoolClient, input: BookingInput): Promise<CreatedBooking> {
  throw new TodoError('T5', 'insertBookingWithJobs');
}

// TODO(T5): one short transaction around insertBookingWithJobs. Contract: TASKS.md → T5.
export async function createBooking(pool: Pool, input: BookingInput): Promise<CreatedBooking> {
  throw new TodoError('T5', 'createBooking');
}
