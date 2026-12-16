/**
 * Minimal in-memory store for demo purposes.
 *
 * In production, replace this with your real database (Prisma, Drizzle, Supabase, etc.):
 * - Add a `creditferry_wallet_id` TEXT column to your `users` table.
 * - Persist processed CreditFerry webhook event IDs in a unique-indexed table for deduplication.
 */

export interface WalletStore {
  getWalletId(userId: string): string | undefined;
  setWalletId(userId: string, walletId: string): void;
  hasSeenWebhookEvent(eventId: string): boolean;
  markWebhookEventSeen(eventId: string): void;
}

class InMemoryWalletStore implements WalletStore {
  private readonly wallets = new Map<string, string>();
  private readonly seenWebhookEvents = new Set<string>();

  getWalletId(userId: string): string | undefined {
    return this.wallets.get(userId);
  }

  setWalletId(userId: string, walletId: string): void {
    this.wallets.set(userId, walletId);
  }

  hasSeenWebhookEvent(eventId: string): boolean {
    return this.seenWebhookEvents.has(eventId);
  }

  markWebhookEventSeen(eventId: string): void {
    this.seenWebhookEvents.add(eventId);
  }
}

const globalForStore = globalThis as unknown as { __creditferryDemoStore?: WalletStore };

export function createMemoryWalletStore(): WalletStore {
  return new InMemoryWalletStore();
}

export const defaultWalletStore: WalletStore =
  globalForStore.__creditferryDemoStore ?? (globalForStore.__creditferryDemoStore = new InMemoryWalletStore());
