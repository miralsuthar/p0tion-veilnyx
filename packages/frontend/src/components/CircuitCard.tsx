import type { CircuitWithId, ContributionWithId } from "@/lib/types"
import { formatBytes, formatDuration } from "@/lib/utils"

interface CircuitCardProps {
    circuit: CircuitWithId
    contributions: ContributionWithId[]
}

export default function CircuitCard({
    circuit,
    contributions,
}: CircuitCardProps) {
    const validContributions = contributions.filter((c) => c.valid)
    const completedCount =
        circuit.waitingQueue?.completedContributions ?? validContributions.length

    const avgContribTime = circuit.avgTimings?.fullContribution
        ? `${Math.round(circuit.avgTimings.fullContribution / 1000)}s`
        : "N/A"
    const avgVerifyTime = circuit.avgTimings?.verifyCloudFunction
        ? `${Math.round(circuit.avgTimings.verifyCloudFunction / 1000)}s`
        : "N/A"

    const memoryMb = circuit.zKeySizeInBytes
        ? `${(circuit.zKeySizeInBytes / (1024 * 1024)).toFixed(1)} mb`
        : "N/A"

    return (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A]">
            {/* Circuit title */}
            <div className="border-b border-white/[0.06] px-5 py-4">
                <h3 className="text-center text-[13px] font-bold text-white">
                    {circuit.name ||
                        circuit.prefix ||
                        `Circuit #${circuit.sequencePosition ?? "?"}`}
                    {circuit.description && (
                        <span className="font-normal text-white/65">
                            {" "}
                            • {circuit.description}
                        </span>
                    )}
                </h3>
            </div>

            {/* Metadata badges */}
            {circuit.metadata && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 border-b border-white/[0.06] px-5 py-3">
                    <MetaBadge
                        label="Constraints"
                        value={circuit.metadata.constraints.toLocaleString()}
                        className="bg-[#2563eb]/10 text-[#5B9BFF]"
                    />
                    <MetaBadge
                        label="Pot"
                        value={String(circuit.metadata.pot)}
                        className="bg-[#4ade80]/10 text-[#4ADE80]"
                    />
                    <MetaBadge
                        label="Private"
                        value={circuit.metadata.privateInputs.toLocaleString()}
                        className="bg-white/[0.06] text-white/70"
                    />
                    <MetaBadge
                        label="Public"
                        value={String(circuit.metadata.publicInputs)}
                        className="bg-white/[0.06] text-white/70"
                    />
                    <MetaBadge
                        label="Curve"
                        value={circuit.metadata.curve}
                        className="bg-white/[0.06] text-white/70"
                    />
                    <MetaBadge
                        label="Wires"
                        value={circuit.metadata.wires.toLocaleString()}
                        className="bg-white/[0.06] text-white/70"
                    />
                </div>
            )}

            {/* Stats grid */}
            <div className="grid grid-cols-2 gap-y-4 px-5 py-4">
                <StatItem
                    label="Completed Contributions"
                    value={String(completedCount)}
                />
                <StatItem label="Memory Requirement" value={memoryMb} />
                <StatItem label="Avg Contribution Time" value={avgContribTime} />
                <StatItem label="Avg Verify Time" value={avgVerifyTime} />
            </div>
        </div>
    )
}

function MetaBadge({
    label,
    value,
    className,
}: {
    label: string
    value: string
    className: string
}) {
    return (
        <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium ${className}`}
        >
            <span className="opacity-60">{label}:</span>
            <span className="font-bold">{value}</span>
        </span>
    )
}

function StatItem({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <p className="mb-0.5 text-[10.5px] text-white/60">{label}</p>
            <p className="font-mono text-xl font-bold text-[#5B9BFF]">{value}</p>
        </div>
    )
}
