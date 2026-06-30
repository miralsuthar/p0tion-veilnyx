import type { Metadata } from "next"
import { Inter, Space_Mono } from "next/font/google"
import "./globals.css"
import Header from "@/components/Header"

const inter = Inter({ subsets: ["latin"] })
const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-space-mono",
})

export const metadata: Metadata = {
  title: "Veilnyx - MPC Ceremonies",
  description:
    "MPC Phase 2 trusted setup ceremony dashboard for Veilnyx privacy circuits",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${inter.className} ${spaceMono.variable} min-h-screen bg-black`}
      >
        <Header />
        <main className="w-full">{children}</main>
      </body>
    </html>
  )
}
