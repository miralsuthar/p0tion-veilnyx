import Link from "next/link"
import type { CeremonyWithId } from "@/lib/types"
import Badge from "./Badge"
import {
  formatDate,
  getDeadlineText,
  getCeremonyStateColor,
  shortenHash,
} from "@/lib/utils"

interface CeremonyCardProps {
  ceremony: CeremonyWithId
}

export default function CeremonyCard({ ceremony }: CeremonyCardProps) {
  const timeoutLabel =
    ceremony.timeoutMechanismType === "DYNAMIC" ? "Flexible" : "Fixed"

  return (
    <Link href={`/ceremony?id=${ceremony.id}`} className="block">
      <div className="group rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-5 transition-all hover:border-[#2563eb]/30 hover:bg-[#0d0d0d]">
        <h3 className="mb-1 text-[14.5px] font-bold text-white transition-colors group-hover:text-[#5B9BFF]">
          {ceremony.title}
        </h3>
        <p className="mb-3.5 line-clamp-2 text-sm leading-relaxed text-white/45">
          {ceremony.description}
        </p>

        <div className="mb-3.5 flex flex-wrap gap-1.5">
          <Badge
            label={timeoutLabel}
            className="text-[#4ADE80] bg-[#4ade80]/10"
          />
          <Badge
            label={`Penalty ${ceremony.penalty}m`}
            className="text-white/50 bg-white/[0.06]"
          />
          <Badge
            label={ceremony.state}
            className={getCeremonyStateColor(ceremony.state)}
          />
          <Badge
            label={ceremony.type}
            className="text-[#5B9BFF] bg-[#2563eb]/10"
          />
          <Badge
            label={shortenHash(ceremony.prefix, 5)}
            className="font-mono text-white/30 bg-white/[0.04]"
          />
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] text-white/30">
          <span>{formatDate(ceremony.startDate)}</span>
          <span className="text-white/15">•</span>
          <span>{getDeadlineText(ceremony.endDate)}</span>
        </div>
      </div>
    </Link>
  )
}
