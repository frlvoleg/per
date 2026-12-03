export interface WebhookEvent {
  id: string;
  type: string;
  at: number;
}

export function dedupeEvents(events: WebhookEvent[]): WebhookEvent[] {
  throw new Error('TODO: A01 — see problem.md');
}

export function dedupeEventsWithin(events: WebhookEvent[], windowMs: number): WebhookEvent[] {
  throw new Error('TODO: A01 follow-up — see problem.md');
}
