"use client"

import Link from "next/link"
import Image from "next/image"
import { usePathname } from "next/navigation"

export default function Header() {
    const pathname = usePathname()

    return (
        <header className="sticky top-0 z-50 border-b border-white/[0.07] bg-black/80 backdrop-blur-md">
            <div className="mx-auto flex h-[56px] max-w-6xl items-stretch justify-between px-9">
                {/* Logo */}
                <Link href="/" className="flex items-center gap-1.5">
                    <div className="flex h-32 w-32 items-center justify-center overflow-hidden rounded">
                        <Image
                            src="/logo.svg"
                            alt="Veilnyx"
                            width={28}
                            height={28}
                            className="h-full w-full object-contain"
                            unoptimized
                        />
                    </div>
                </Link>

                {/* Nav */}
                <nav className="flex items-stretch gap-[26px]">
                    <NavLink href="/" active={pathname === "/"}>
                        Ceremonies
                    </NavLink>
                    <NavLink href="/guide" active={pathname === "/guide"}>
                        Guide
                    </NavLink>
                </nav>
            </div>
        </header>
    )
}

function NavLink({
    href,
    active,
    children,
}: {
    href: string
    active: boolean
    children: React.ReactNode
}) {
    return (
        <Link
            href={href}
            className={`relative flex items-center text-[13px] font-semibold transition-colors ${active ? "text-white" : "text-white/45 hover:text-white/70"
                }`}
        >
            {children}
            {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#2563EB]" />
            )}
        </Link>
    )
}
