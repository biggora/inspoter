-- Optional CPU temperature reported by the metrics agent (v0.2.0+). Nullable:
-- hosts without a readable sensor and older agents send no value, and a push
-- without it overwrites the snapshot with NULL.

-- AlterTable
ALTER TABLE "ServerMetricSnapshot" ADD COLUMN     "cpuTemperatureCelsius" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "ServerMetricSample" ADD COLUMN     "cpuTemperatureCelsius" DOUBLE PRECISION;
