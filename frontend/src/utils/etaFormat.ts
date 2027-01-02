export function formatEta(etaSeconds?: number | null): string | null {
  if (etaSeconds == null || !Number.isFinite(etaSeconds) || etaSeconds < 0) {
    return null;
  }

  const totalSeconds = Math.round(etaSeconds);
  if (totalSeconds < 5) {
    return "< 5s left";
  }
  if (totalSeconds < 60) {
    return `~${totalSeconds}s left`;
  }
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds > 0 ? `~${minutes}m ${seconds}s left` : `~${minutes}m left`;
  }

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return minutes > 0 ? `~${hours}h ${minutes}m left` : `~${hours}h left`;
}
