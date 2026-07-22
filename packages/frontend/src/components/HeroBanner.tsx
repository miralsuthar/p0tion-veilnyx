import VeilnyPatternBackground from "./VeilnyPatternBackground"

export default function HeroBanner() {
    return (
        <>
            {/* ── Hero Banner ── */}
            <div className="relative overflow-hidden border-b border-white/[0.08]">
                <VeilnyPatternBackground />

                {/* Black gradient behind text — stripes stay visible on left/right edges */}
                <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                        background: `
                            linear-gradient(
                                90deg,
                                transparent 0%,
                                rgba(0, 0, 0, 0.35) 8%,
                                rgba(0, 0, 0, 0.72) 16%,
                                rgba(0, 0, 0, 0.92) 24%,
                                #000000 50%,
                                #000000 50%,
                                rgba(0, 0, 0, 0.92) 76%,
                                rgba(0, 0, 0, 0.72) 84%,
                                rgba(0, 0, 0, 0.35) 92%,
                                transparent 100%
                            ),
                            radial-gradient(
                                ellipse 48% 88% at 50% 50%,
                                #000000 0%,
                                rgba(0, 0, 0, 0.88) 5%,
                                rgba(0, 0, 0, 0.45) 5%,
                                transparent 100%
                            )
                        `,
                    }}
                />

                <div className="relative mx-auto max-w-3xl px-8 pb-11 pt-14 text-center">
                    <div className="relative">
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
                                VEILNYX TRUSTED SETUP CEREMONY
                            </span>
                        </div>

                        {/* Title */}
                        <h1 className="mb-3.5 text-[40px] font-black leading-[1.12] tracking-[-1.2px] text-white">
                            Privacy meets compliance
                        </h1>

                        {/* Subtitle */}
                        <p className="mx-auto mb-7 max-w-[600px] text-[14.5px] leading-[1.65] text-white/75">
                            This ceremony is the foundation for that vision. Be a part of building it.                       </p>

                        {/* CTA text */}
                        <div className="mb-6">
                            <p className="text-[15px] font-bold text-[#5B9BFF]">Want to contribute?</p>
                            <p className="mt-1 text-[13px] text-white/70">
                                Sign in below to get started.
                            </p>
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
                            <p className="text-[11.5px] leading-[1.55] text-white/70">
                                Runs on{" "}
                                <span className="font-semibold text-white">p0tion</span>, the
                                toolkit behind PSE/Ethereum Foundation ceremonies with 140,000+
                                contributors. Veilnyx never sees or stores your randomness.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </>
    )
}
