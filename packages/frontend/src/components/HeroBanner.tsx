import Link from "next/link"

export default function HeroBanner() {
    return (
        <>
            {/* ── Hero Banner ── */}
            <div
                className="relative overflow-hidden border-b border-[#2563eb]/20"
                style={{
                    background: "linear-gradient(135deg, #0A0F1F 0%, #050810 60%, #000 100%)",
                }}
            >
                {/* Radial glow */}
                <div
                    className="pointer-events-none absolute -top-52 left-1/2 h-[500px] w-[900px] -translate-x-1/2"
                    style={{
                        background:
                            "radial-gradient(ellipse, rgba(37,99,235,0.18), transparent 65%)",
                    }}
                />

                {/* Subtle grid */}
                <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                        backgroundImage:
                            "linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)",
                        backgroundSize: "48px 48px",
                        maskImage:
                            "radial-gradient(ellipse at center, black 30%, transparent 75%)",
                    }}
                />

                <div className="relative mx-auto max-w-3xl px-8 pb-11 pt-14 text-center">
                    {/* Eyebrow pill */}
                    <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#2563eb]/25 bg-[#2563eb]/10 px-3.5 py-1.5">
                        <svg
                            width="11"
                            height="11"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="#5B9BFF"
                            strokeWidth="2.5"
                        >
                            <rect x="3" y="9" width="18" height="11" rx="2" />
                            <path d="M7 9 V6 a5 5 0 0 1 10 0 v3" />
                        </svg>
                        <span className="text-[10.5px] font-bold uppercase tracking-[2.5px] text-[#5B9BFF]">
                            MPC Phase 2 Trusted Setup
                        </span>
                    </div>

                    {/* Title */}
                    <h1 className="mb-3.5 text-[40px] font-black leading-[1.12] tracking-[-1.2px] text-white">
                        One honest contributor
                        <br />
                        is <span className="text-[#5B9BFF]">all it takes.</span>
                    </h1>

                    {/* Subtitle */}
                    <p className="mx-auto mb-7 max-w-[600px] text-[14.5px] leading-[1.65] text-white/45">
                        Veilnyx&apos;s privacy circuits need a Phase 2 trusted setup before
                        they&apos;re production-ready. As long as a single participant
                        destroys their randomness afterward, the parameters stay secure —
                        even if everyone else is compromised.
                    </p>

                    {/* CTA buttons */}
                    <div className="mb-6 flex flex-wrap justify-center gap-3">
                        <Link
                            href="/guide"
                            className="flex items-center gap-2 rounded-xl bg-[#2563EB] px-6 py-[15px] text-[14.5px] font-extrabold text-white shadow-[0_8px_24px_rgba(37,99,235,0.35)] transition-opacity hover:opacity-90"
                        >
                            <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                            >
                                <path d="M12 2 L12 14 M8 6 L12 2 L16 6" />
                                <path d="M3 14 V19 a2 2 0 0 0 2 2 H19 a2 2 0 0 0 2-2 V14" />
                            </svg>
                            Start contributing
                        </Link>
                    </div>

                    {/* Premise bar */}
                    <div className="mx-auto flex max-w-[620px] items-center gap-3 rounded-[11px] border border-white/[0.07] bg-white/[0.025] p-3.5 text-left">
                        <div className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-lg bg-[#2563eb]/[0.14]">
                            <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="#5B9BFF"
                                strokeWidth="2"
                            >
                                <circle cx="12" cy="12" r="9" />
                                <path d="M12 8 V12 L15 14" />
                            </svg>
                        </div>
                        <p className="text-[11.5px] leading-[1.55] text-white/45">
                            Runs on{" "}
                            <span className="font-semibold text-white">p0tion</span>, the
                            toolkit behind PSE/Ethereum Foundation ceremonies with 140,000+
                            contributors. Veilnyx never sees or stores your randomness.
                        </p>
                    </div>
                </div>
            </div>
        </>
    )
}
