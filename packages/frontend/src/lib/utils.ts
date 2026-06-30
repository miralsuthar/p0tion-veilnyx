import { formatDistanceToNow } from "date-fns"
import type { CeremonyState } from "./types"

export function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("en-US", {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  })
}

export function timeAgo(timestamp: number): string {
  return formatDistanceToNow(new Date(timestamp), { addSuffix: true })
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)

  if (hours > 0) return `${hours}h ${minutes % 60}m`
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`
  return `${seconds}s`
}

export function shortenHash(hash: string, chars = 6): string {
  if (hash.length <= chars * 2) return hash
  return `${hash.slice(0, chars)}...${hash.slice(-chars)}`
}

export function getCeremonyStateColor(state: CeremonyState): string {
  switch (state) {
    case "OPENED":
      return "text-[#4ADE80] bg-[#4ade80]/10"
    case "CLOSED":
      return "text-red-400 bg-red-400/10"
    case "FINALIZED":
      return "text-[#5B9BFF] bg-[#2563eb]/10"
    case "SCHEDULED":
      return "text-yellow-400 bg-yellow-400/10"
    case "PAUSED":
      return "text-orange-400 bg-orange-400/10"
    default:
      return "text-white/40 bg-white/[0.06]"
  }
}

export function getDeadlineText(endDate: number): string {
  const now = Date.now()
  if (endDate < now) {
    return `Deadline: ${timeAgo(endDate)}`
  }
  return `Deadline: in ${formatDistanceToNow(new Date(endDate))}`
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B"
  const k = 1024
  const sizes = ["B", "KB", "MB", "GB", "TB"]
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`
}
