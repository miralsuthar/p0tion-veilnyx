"use client"

import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import type {
    CeremonyWithId,
    CircuitWithId,
    ContributionWithId,
    ParticipantWithId,
} from "@/lib/types"
import Badge from "./Badge"
import CircuitCard from "./CircuitCard"
import ContributionsTab from "./ContributionsTab"
import DownloadZkeyTab from "./DownloadZkeyTab"
import InlineContributeFlow from "./InlineContributeFlow"
import {
    formatDate,
    getCeremonyStateColor,
} from "@/lib/utils"

const tabs = ["Live Data", "Contributions", "Download Zkey"] as const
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

    const totalContributions = circuits.reduce(
        (sum, c) => sum + (c.waitingQueue?.completedContributions ?? 0),
        0
    )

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
                {/* <h1 className="text-2xl font-black tracking-tight text-white"> */}
                {/*     {ceremony.title} */}
                {/* </h1> */}
                <p className="mt-2 font-mono text-[11.5px] text-white/60">
                    {formatDate(ceremony.startDate)}
                </p>
                <p className="mt-1 text-[12px] text-white/65">{stateDescription}</p>

                {/* Total contributions */}
                <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-4 py-1.5">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5B9BFF" strokeWidth="2">
                        <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />
                    </svg>
                    <span className="text-[12px] font-semibold text-white">
                        {totalContributions}
                    </span>
                    <span className="text-[11px] text-white/60">
                        {totalContributions === 1 ? "contribution" : "contributions"}
                    </span>
                </div>

                {/* Badges */}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
                    <Badge
                        label={ceremony.state}
                        className={getCeremonyStateColor(ceremony.state)}
                    />
                    <Badge
                        label={timeoutLabel}
                        className="text-[#4ADE80] bg-[#4ade80]/10"
                    />
                    {/* <Badge */}
                    {/*     label={`Penalty ${ceremony.penalty}m`} */}
                    {/*     className="text-white/70 bg-white/[0.06]" */}
                    {/* /> */}

                    <Badge
                        label={ceremony.type}
                        className="text-[#5B9BFF] bg-[#2563eb]/10"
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
                                    className="relative flex h-9 w-9 items-center justify-center rounded-full border-2 border-black bg-dark-border text-[10px] font-medium text-white/70"
                                    style={{ zIndex: 0 }}
                                >
                                    +{participants.length - 8}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {ceremony.state === "OPENED" && (
                    <div className="mt-6">
                        <InlineContributeFlow ceremonyId={ceremony.id} ceremonyPrefix={ceremony.prefix} />
                        <p className="mt-3 text-center">
                            <Link
                                href="/guide"
                                className="text-[12px] font-semibold text-[#5B9BFF] transition-colors hover:text-[#7CB3FF]"
                            >
                                Contribute using CLI instead →
                            </Link>
                        </p>
                    </div>
                )}

                {/* Tab navigation */}
                <div className="mt-6 flex items-stretch justify-center gap-8 border-b border-white/[0.08]">
                    {tabs.map((tab) => (
                        <button
                            key={tab}
                            onClick={() => setActiveTab(tab)}
                            className={`relative pb-3 text-[13px] font-semibold transition-colors ${activeTab === tab
                                ? "text-white"
                                : "text-white/65 hover:text-white/90"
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

                {/* {activeTab === "About" && ( */}
                {/*     <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-6"> */}
                {/*         <h3 className="mb-3 text-[14.5px] font-bold text-white">About</h3> */}
                {/*         <p className="text-sm leading-relaxed text-white/75"> */}
                {/*             {ceremony.description} */}
                {/*         </p> */}
                {/*         <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3"> */}
                {/*             <InfoItem */}
                {/*                 label="Coordinator" */}
                {/*                 value={shortenHash(ceremony.coordinatorId, 8)} */}
                {/*             /> */}
                {/*             <InfoItem label="Type" value={ceremony.type} /> */}
                {/*             <InfoItem label="State" value={ceremony.state} /> */}
                {/*             <InfoItem label="Timeout" value={timeoutLabel} /> */}
                {/*             <InfoItem label="Penalty" value={`${ceremony.penalty} min`} /> */}
                {/*             <InfoItem label="Circuits" value={String(circuits.length)} /> */}
                {/*         </div> */}
                {/*     </div> */}
                {/* )} */}

                {activeTab === "Download Zkey" && (
                    <DownloadZkeyTab
                        ceremony={ceremony}
                        circuits={circuits}
                        contributionsByCircuit={contributionsByCircuit}
                    />
                )}
            </div>
        </div>
    )
}

function InfoItem({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <p className="mb-0.5 text-[10.5px] text-white/60">{label}</p>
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
