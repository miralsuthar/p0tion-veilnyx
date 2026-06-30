import Link from "next/link"

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center py-24">
      <h2 className="mb-2 text-2xl font-bold text-white">Not Found</h2>
      <p className="mb-6 text-dark-text-secondary">
        The ceremony you&apos;re looking for doesn&apos;t exist.
      </p>
      <Link
        href="/"
        className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-purple/80"
      >
        Back to Ceremonies
      </Link>
    </div>
  )
}
