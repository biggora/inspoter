import { pruneOrphanWorkspaceImages } from "@/lib/services/workspace-images";

// In-process scheduler that deletes workspace images no entity references: an
// upload that was abandoned (dialog closed, icon replaced or bookmark deleted
// afterwards). Same pattern and fixed constants as
// note-image-retention-scheduler.ts.

// An upload is referenced when the form is saved, so the cutoff is the longest
// an author may keep a dialog open after uploading.
const ORPHAN_AFTER_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 60 * 60 * 1000;
const BATCH_SIZE = 500;

// Exactly one instance per process: guarded by a globalThis flag so Next.js's
// dev-mode hot-reload doesn't spawn a second interval.
const globalForWorkspaceImageRetentionScheduler = globalThis as unknown as {
  __inspoterWorkspaceImageRetentionSchedulerStarted?: boolean;
};

// Reentrancy guard: skip a tick that fires while the previous one is still
// running instead of letting ticks pile up.
let tickInFlight = false;

async function tick(): Promise<void> {
  if (tickInFlight) return;
  tickInFlight = true;
  try {
    const cutoff = new Date(Date.now() - ORPHAN_AFTER_MS);
    const deleted = await pruneOrphanWorkspaceImages(cutoff, BATCH_SIZE);
    if (deleted > 0) {
      console.log(
        `[workspace-image-retention-scheduler] pruned ${deleted} orphan images`,
      );
    }
  } catch (error) {
    console.error("[workspace-image-retention-scheduler] tick failed:", error);
  } finally {
    tickInFlight = false;
  }
}

export function startWorkspaceImageRetentionScheduler(): void {
  if (
    globalForWorkspaceImageRetentionScheduler.__inspoterWorkspaceImageRetentionSchedulerStarted
  )
    return;
  globalForWorkspaceImageRetentionScheduler.__inspoterWorkspaceImageRetentionSchedulerStarted = true;

  setInterval(() => {
    void tick();
  }, TICK_MS);
}
