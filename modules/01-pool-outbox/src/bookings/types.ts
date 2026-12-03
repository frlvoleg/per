import { createHash } from 'node:crypto';
import { ValidationError } from '../errors';

export interface BookingInput {
  doctorId: number;
  patientName: string;
  patientPhone: string;
  /** ISO 8601, e.g. 2026-12-10T09:00:00.000Z */
  startsAt: string;
  /** Money in minor units: 150.00 PLN → 15000 */
  amountMinor: number;
  /** ISO 4217, e.g. PLN */
  currency: string;
}

export interface CreatedBooking {
  id: number;
  paymentStatus: 'pending' | 'paid';
}

/** The same string is sent to the provider as `reference` and used by scripts to count charges per booking. */
export const providerReference = (bookingId: number) => `booking-${bookingId}`;

export function parseBookingInput(body: unknown): BookingInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const fail = (msg: string): never => {
    throw new ValidationError(msg);
  };
  if (!Number.isInteger(b.doctorId) || (b.doctorId as number) <= 0) fail('doctorId must be a positive integer');
  if (typeof b.patientName !== 'string' || !b.patientName.trim()) fail('patientName is required');
  if (typeof b.patientPhone !== 'string' || !/^\+?[0-9]{7,15}$/.test(b.patientPhone)) fail('patientPhone must look like +48500100200');
  if (typeof b.startsAt !== 'string' || Number.isNaN(Date.parse(b.startsAt))) fail('startsAt must be an ISO date');
  if (!Number.isInteger(b.amountMinor) || (b.amountMinor as number) <= 0) fail('amountMinor must be a positive integer (minor units)');
  if (typeof b.currency !== 'string' || !/^[A-Z]{3}$/.test(b.currency)) fail('currency must be ISO 4217, e.g. PLN');
  return {
    doctorId: b.doctorId as number,
    patientName: (b.patientName as string).trim(),
    patientPhone: b.patientPhone as string,
    startsAt: new Date(b.startsAt as string).toISOString(),
    amountMinor: b.amountMinor as number,
    currency: b.currency as string,
  };
}

/** Stable fingerprint of a request body: same input → same hash regardless of key order. */
export function requestHash(input: BookingInput): string {
  const canonical = JSON.stringify(Object.keys(input).sort().map((k) => [k, input[k as keyof BookingInput]]));
  return createHash('sha256').update(canonical).digest('hex');
}
