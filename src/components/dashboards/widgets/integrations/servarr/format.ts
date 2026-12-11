// Byte sizes as the Servarr apps print them: binary steps, short unit names,
// one decimal from GB up ("4.3 TB", "812 MB"). Unit names are the universal
// abbreviations, so they need no translation.

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatServarrBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit >= 3 ? 1 : 0)} ${UNITS[unit]}`;
}
