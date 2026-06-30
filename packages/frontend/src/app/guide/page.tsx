import Link from "next/link"

export default function GuidePage() {
    return (
        <div className="mx-auto max-w-3xl">
            {/* Back link */}
            <Link
                href="/"
                className="mb-8 inline-flex items-center gap-1 text-sm text-dark-text-secondary transition-colors hover:text-white"
            >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                Back to ceremonies
            </Link>

            <h1 className="text-3xl font-bold text-white">Participation Guide</h1>
            <p className="mt-2 text-dark-text-secondary">
                Everything you need to know about contributing to a Phase 2 Trusted Setup ceremony.
            </p>

            {/* What is a Trusted Setup */}
            <Section title="What is a Trusted Setup Ceremony?">
                <p>
                    A Trusted Setup ceremony is a multi-party computation (MPC) process used in
                    zkSNARK-based systems. During Phase 2, multiple participants contribute randomness
                    (called &quot;toxic waste&quot;) to generate the final proving and verification keys for
                    a circuit. As long as <strong>at least one participant</strong> honestly destroys their
                    randomness, the entire ceremony is secure.
                </p>
                <p className="mt-3">
                    phase2cli automates this process: you authenticate, join a queue, download the previous
                    contribution, mix in your entropy, upload the result, and the system verifies it
                    automatically.
                </p>
            </Section>

            {/* Eligibility */}
            <Section title="Eligibility Criteria">
                <p className="mb-4">
                    To prevent sybil attacks, participants must meet reputation requirements through one
                    of the supported authentication methods. Only accounts that pass these checks can
                    contribute.
                </p>

                <SubSection title="GitHub Authentication">
                    <p className="mb-3">
                        Your GitHub account must meet <strong>all</strong> of the following criteria:
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <CriteriaCard
                            icon={
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                                </svg>
                            }
                            title="Minimum Followers"
                            description="Your account must have a minimum 2 followers set by the coordinator."
                        />
                        <CriteriaCard
                            icon={
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                                </svg>
                            }
                            title="Minimum Following"
                            description="Your account must be following a minimum 5 users."
                        />
                        <CriteriaCard
                            icon={
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                                </svg>
                            }
                            title="Public Repositories"
                            description="Your account must have a minimum 2 public repositories."
                        />
                        <CriteriaCard
                            icon={
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                            }
                            title="Account Age"
                            description="Your GitHub account must be older than a minimum age (typically 30 days)."
                        />
                    </div>
                    <div className="mt-4 rounded-md border border-amber-800/50 bg-amber-950/30 p-4 text-sm text-amber-200/80">
                        <strong className="text-amber-200">Note:</strong> If your GitHub profile is private,
                        the system may not be able to verify your statistics. Consider making your profile
                        public for the duration of the contribution.
                    </div>
                </SubSection>

                <SubSection title="Bandada (Zero-Knowledge Proof)">
                    <p>
                        Bandada is a privacy-preserving alternative that uses Semaphore zero-knowledge proofs
                        for authentication. You prove membership in a credential group (e.g., &quot;GitHub
                        accounts with more than 2 followers&quot;) without revealing your identity. This
                        method is ideal for anonymous contributions.
                    </p>
                </SubSection>
            </Section>

            {/* How to Participate */}
            <Section title="How to Participate">
                <div className="space-y-6">
                    <Step number={1} title="Install the CLI">
                        <p>Install the p0tion Phase 2 CLI tool globally:</p>
                        <CodeBlock>npm install -g @veilnyx-sdk/phase2cli</CodeBlock>
                    </Step>

                    <Step number={2} title="Authenticate">
                        <p>
                            Run the authentication command to link your GitHub account via OAuth 2.0 device
                            flow:
                        </p>
                        <CodeBlock>phase2cli auth</CodeBlock>
                        <p className="mt-2 text-sm text-dark-text-secondary">
                            This will open your browser to authorize the CLI. Only read/write permission for
                            gists is required (to publish your contribution transcript).
                        </p>
                        <p className="mt-2 text-sm text-dark-text-secondary">
                            For Bandada or SIWE authentication, refer to the CLI help:
                        </p>
                        <CodeBlock>phase2cli auth --help</CodeBlock>
                    </Step>

                    <Step number={3} title="Choose a ceremony and contribute">
                        <p>Start the contribution process:</p>
                        <CodeBlock>phase2cli contribute</CodeBlock>
                    </Step>

                    <Step number={4} title="Wait in the queue">
                        <p>
                            Each circuit processes one contributor at a time. The CLI shows your position
                            in the waiting queue and an estimated wait time. When it&apos;s your turn, the
                            contribution begins automatically.
                        </p>
                    </Step>

                    <Step number={5} title="Contribution is computed">
                        <p>
                            The CLI will automatically handle three steps for each circuit:
                        </p>
                        <ol className="mt-2 list-inside list-decimal space-y-1 text-dark-text-secondary">
                            <li>
                                <strong className="text-dark-text">Download</strong> — fetch the latest zKey from the previous contributor
                            </li>
                            <li>
                                <strong className="text-dark-text">Compute</strong> — mix your entropy into the zKey (this is the CPU-intensive part)
                            </li>
                            <li>
                                <strong className="text-dark-text">Upload</strong> — upload your new contribution to storage
                            </li>
                        </ol>
                        <p className="mt-2 text-sm text-dark-text-secondary">
                            After upload, the coordinator&apos;s cloud function automatically verifies your
                            contribution.
                        </p>
                    </Step>

                    <Step number={6} title="Get your attestation">
                        <p>
                            Once all circuit contributions are verified, the CLI generates a public attestation
                            and publishes it as a GitHub Gist. You can also share a pre-generated tweet to
                            announce your participation.
                        </p>
                    </Step>
                </div>
            </Section>

            {/* Timeouts & Resuming */}
            <Section title="Timeouts & Resuming">
                <p>
                    To prevent a single contributor from blocking the queue, ceremonies enforce a timeout
                    mechanism:
                </p>
                <ul className="mt-3 list-inside list-disc space-y-2 text-dark-text-secondary">
                    <li>
                        <strong className="text-dark-text">Dynamic timeout</strong> — adjusts based on average
                        contribution time for the circuit
                    </li>
                    <li>
                        <strong className="text-dark-text">Fixed timeout</strong> — a fixed time window set by
                        the coordinator
                    </li>
                </ul>
                <p className="mt-3">
                    If you time out, you must wait for a penalty period before rejoining. The CLI supports
                    <strong> resuming</strong> contributions — if your process crashes during download,
                    compute, or upload, you can re-run the contribute command and pick up from the last
                    completed step (uploaded chunks are preserved).
                </p>
            </Section>

            {/* System Requirements */}
            <Section title="System Requirements">
                <p className="mb-3">
                    Contribution requirements depend on the circuit size. The CLI will check your disk
                    space before each contribution:
                </p>
                <ul className="list-inside list-disc space-y-2 text-dark-text-secondary">
                    <li>
                        <strong className="text-dark-text">Disk space</strong> — at least 2x the zKey size for
                        the circuit (download + compute). Check the &quot;Memory Requirement&quot; on each circuit
                        card for the specific amount.
                    </li>
                    <li>
                        <strong className="text-dark-text">Stable internet</strong> — for downloading and
                        uploading large zKey files (can be hundreds of MBs to GBs)
                    </li>
                    <li>
                        <strong className="text-dark-text">Node.js 20+</strong> — required to run the CLI
                    </li>
                </ul>
            </Section>

            {/* FAQ */}
            <Section title="FAQ">
                <div className="space-y-4">
                    <FaqItem question="Why was my account rejected?">
                        Your GitHub account didn&apos;t meet the minimum reputation criteria. Check that your
                        profile is public and you meet the follower, following, repository, and account age
                        requirements. Contact the ceremony coordinator if you believe this is an error.
                    </FaqItem>
                    <FaqItem question="Can I contribute to multiple ceremonies?">
                        Yes. Each ceremony is independent. Authenticate once, and you can contribute to any
                        open ceremony.
                    </FaqItem>
                    <FaqItem question="What happens if my contribution fails verification?">
                        The system will mark your contribution as invalid. You may need to re-contribute
                        depending on the ceremony settings. The CLI will guide you through the process.
                    </FaqItem>
                    <FaqItem question="Is my identity public?">
                        If you use GitHub auth, your GitHub handle will be associated with your contribution.
                        For anonymous contributions, use Bandada (Semaphore ZK proof) authentication.
                    </FaqItem>
                    <FaqItem question="Can I stop midway and resume later?">
                        Yes. If you stop during download, compute, or upload, you can resume by re-running
                        the contribute command. Uploaded chunks are preserved. However, if you stop during
                        the compute step, that step restarts from scratch.
                    </FaqItem>
                </div>
            </Section>
        </div>
    )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-10">
            <h2 className="mb-4 text-xl font-bold text-white">{title}</h2>
            <div className="text-[15px] leading-relaxed text-dark-text">{children}</div>
        </section>
    )
}

function SubSection({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <div className="mt-5">
            <h3 className="mb-2 text-base font-semibold text-white">{title}</h3>
            <div className="text-dark-text">{children}</div>
        </div>
    )
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
    return (
        <div className="flex gap-4">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-purple text-sm font-bold text-white">
                {number}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
                <h3 className="text-base font-semibold text-white">{title}</h3>
                <div className="mt-1 text-dark-text">{children}</div>
            </div>
        </div>
    )
}

function CodeBlock({ children }: { children: React.ReactNode }) {
    return (
        <pre className="mt-2 overflow-x-auto rounded-lg border border-dark-border bg-dark-bg p-3 font-mono text-sm text-emerald-400">
            <code>{children}</code>
        </pre>
    )
}

function CriteriaCard({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
    return (
        <div className="rounded-lg border border-dark-border bg-dark-bg/50 p-4">
            <div className="mb-2 flex items-center gap-2 text-brand-purple">
                {icon}
                <h4 className="text-sm font-semibold text-white">{title}</h4>
            </div>
            <p className="text-sm text-dark-text-secondary">{description}</p>
        </div>
    )
}

function FaqItem({ question, children }: { question: string; children: React.ReactNode }) {
    return (
        <div className="rounded-lg border border-dark-border bg-dark-bg/50 p-4">
            <h4 className="font-semibold text-white">{question}</h4>
            <p className="mt-1 text-sm text-dark-text-secondary">{children}</p>
        </div>
    )
}
