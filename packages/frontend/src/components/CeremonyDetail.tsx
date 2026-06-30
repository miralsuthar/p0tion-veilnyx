"use client"

import { useState } from "react"
import Image from "next/image"
import type {
  CeremonyWithId,
  CircuitWithId,
  ContributionWithId,
  ParticipantWithId,
} from "@/lib/types"
import Badge from "./Badge"
import CircuitCard from "./CircuitCard"
import ContributionsTab from "./ContributionsTab"
import {
  formatDate,
  getDeadlineText,
  getCeremonyStateColor,
  shortenHash,
} from "@/lib/utils"

const tabs = ["Live Data", "Contributions", "About", "Download Zkey"] as const
type Tab = (typeof tabs)[number]

interface CeremonyDetailProps {
  ceremony: CeremonyWithId
  circuits: CircuitWithId[]
  contributionsByCircuit: Record<string, ContributionWithId[]>
  participants: ParticipantWithId[]
  avatars: Record<string, string>
}

export default function CeremonyDetail({
  ceremony,
  circuits,
  contributionsByCircuit,
  participants,
  avatars,
}: CeremonyDetailProps) {
  const [activeTab, setActiveTab] = useState<Tab>("Live Data")

  const timeoutLabel =
    ceremony.timeoutMechanismType === "DYNAMIC" ? "Flexible" : "Fixed"

  const stateDescription =
    ceremony.state === "FINALIZED"
      ? "This ceremony is finalized."
      : ceremony.state === "OPENED"
        ? "This ceremony is open for contributions."
        : ceremony.state === "CLOSED"
          ? "This ceremony is closed."
          : ceremony.state === "SCHEDULED"
            ? "This ceremony is scheduled."
            : "This ceremony is paused."

  const contributorAvatars = participants
    .filter(
      (p) =>
        p.status === "DONE" ||
        p.status === "CONTRIBUTED" ||
        p.status === "FINALIZED"
    )
    .slice(0, 8)

  return (
    <div>
      {/* Ceremony header */}
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-black tracking-tight text-white">
          {ceremony.title}
        </h1>
        <p className="mt-2 font-mono text-[11.5px] text-white/35">
          {formatDate(ceremony.startDate)} • {getDeadlineText(ceremony.endDate)}
        </p>
        <p className="mt-1 text-[12px] text-white/40">{stateDescription}</p>

        {/* Badges */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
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

        {/* Contributor avatars */}
        {contributorAvatars.length > 0 && (
          <div className="mt-5 flex items-center justify-center">
            <div className="flex -space-x-2">
              {contributorAvatars.map((p, i) => (
                <div
                  key={p.id}
                  className="relative h-9 w-9 overflow-hidden rounded-full border-2 border-black"
                  style={{ zIndex: contributorAvatars.length - i }}
                  title={p.userId}
                >
                  {avatars[p.id] ? (
                    <Image
                      src={avatars[p.id]}
                      alt={p.userId}
                      fill
                      className="object-cover"
                      sizes="36px"
                    />
                  ) : (
                    <div
                      className="flex h-full w-full items-center justify-center text-xs font-bold text-white"
                      style={{ backgroundColor: getAvatarColor(i) }}
                    >
                      {p.userId.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>
              ))}
              {participants.length > 8 && (
                <div
                  className="relative flex h-9 w-9 items-center justify-center rounded-full border-2 border-black bg-dark-border text-[10px] font-medium text-white/50"
                  style={{ zIndex: 0 }}
                >
                  +{participants.length - 8}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab navigation */}
        <div className="mt-6 flex items-stretch justify-center gap-8 border-b border-white/[0.08]">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`relative pb-3 text-[13px] font-semibold transition-colors ${
                activeTab === tab
                  ? "text-white"
                  : "text-white/40 hover:text-white/70"
              }`}
            >
              {tab}
              {activeTab === tab && (
                <span className="absolute bottom-0 left-0 h-[2px] w-full bg-[#2563EB]" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div>
        {activeTab === "Live Data" && (
          <div className="space-y-3">
            {circuits.map((circuit) => (
              <CircuitCard
                key={circuit.id}
                circuit={circuit}
                contributions={contributionsByCircuit[circuit.id] || []}
              />
            ))}
          </div>
        )}

        {activeTab === "Contributions" && (
          <ContributionsTab
            circuits={circuits}
            contributionsByCircuit={contributionsByCircuit}
          />
        )}

        {activeTab === "About" && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-6">
            <h3 className="mb-3 text-[14.5px] font-bold text-white">About</h3>
            <p className="text-sm leading-relaxed text-white/45">
              {ceremony.description}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
              <InfoItem
                label="Coordinator"
                value={shortenHash(ceremony.coordinatorId, 8)}
              />
              <InfoItem label="Type" value={ceremony.type} />
              <InfoItem label="State" value={ceremony.state} />
              <InfoItem label="Timeout" value={timeoutLabel} />
              <InfoItem label="Penalty" value={`${ceremony.penalty} min`} />
              <InfoItem label="Circuits" value={String(circuits.length)} />
            </div>
          </div>
        )}

        {activeTab === "Download Zkey" && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-6">
            <h3 className="mb-3 text-[14.5px] font-bold text-white">
              Download Final Zkeys
            </h3>
            {circuits.length === 0 ? (
              <p className="text-sm text-white/45">No circuits available.</p>
            ) : (
              <div className="space-y-2">
                {circuits.map((circuit) => (
                  <div
                    key={circuit.id}
                    className="flex items-center justify-between rounded-xl border border-white/[0.06] p-4"
                  >
                    <div>
                      <p className="text-[13px] font-semibold text-white">
                        {circuit.name ||
                          circuit.prefix ||
                          `Circuit #${circuit.sequencePosition}`}
                      </p>
                      {circuit.files?.initialZkeyFilename && (
                        <p className="mt-0.5 font-mono text-[10.5px] text-white/35">
                          {circuit.files.initialZkeyFilename}
                        </p>
                      )}
                    </div>
                    <span className="rounded-md border border-[#2563eb]/25 bg-[#2563eb]/10 px-2.5 py-1 text-[10.5px] font-bold text-[#5B9BFF]">
                      S3
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-0.5 text-[10.5px] text-white/35">{label}</p>
      <p className="text-[13px] font-semibold text-white">{value}</p>
    </div>
  )
}

const avatarColors = [
  "#2563eb",
  "#ec4899",
  "#f59e0b",
  "#10b981",
  "#4ade80",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
]

function getAvatarColor(index: number): string {
  return avatarColors[index % avatarColors.length]
}
