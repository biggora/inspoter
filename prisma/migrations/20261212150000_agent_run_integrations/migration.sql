-- Per-run snapshot of the app connections an agent run may use (FR-AGT-004,
-- AC-AGT-014): the effective access per connection, computed once when the run
-- is created so editing the agent or a connection never widens a run in flight.
-- Additive only; existing rows get '{}', which the runtime reads as "no apps".

-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN "snapshotIntegrations" JSONB NOT NULL DEFAULT '{}';
