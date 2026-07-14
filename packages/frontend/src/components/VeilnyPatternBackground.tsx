"use client"

import { useEffect, useRef, useState } from "react"

const BAR_WIDTH = 20
const BAR_GAP = 4

const WAVE_BARS: { color: string; height: number }[] = [
  { color: "#f723ff", height: 48 },
  { color: "#2e62ff", height: 100 },
  { color: "#b6ec05", height: 58 },
  { color: "#f7ff00", height: 92 },
  { color: "#2e62ff", height: 68 },
  { color: "#f723ff", height: 65 },
  { color: "#1100ff", height: 88 },
  { color: "#b6ec05", height: 100 },
  { color: "#b6ec05", height: 62 },
  { color: "#2e62ff", height: 78 },
  { color: "#f723ff", height: 60 },
  { color: "#2e62ff", height: 52 },
  { color: "#b6ec05", height: 66 },
  { color: "#b6ec05", height: 82 },
  { color: "#2e62ff", height: 50 },
  { color: "#f723ff", height: 56 },
  { color: "#1100ff", height: 44 },
  { color: "#b6ec05", height: 54 },
]

function barGradient(color: string): string {
  return `linear-gradient(180deg, color-mix(in srgb, ${color} 25%, #000) 0%, ${color} 38%, ${color} 62%, color-mix(in srgb, ${color} 25%, #000) 100%)`
}

function repeatCountForWidth(width: number): number {
  const unit = WAVE_BARS.length * (BAR_WIDTH + BAR_GAP)
  return Math.max(6, Math.ceil(width / unit) + 1)
}

type Props = {
  className?: string
}

export default function VeilnyPatternBackground({ className = "" }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [repeatCount, setRepeatCount] = useState(12)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const update = () => {
      setRepeatCount(repeatCountForWidth(el.offsetWidth))
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const bars = Array.from({ length: repeatCount }, () => WAVE_BARS).flat()

  return (
    <div
      ref={containerRef}
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <div className="absolute inset-0 flex w-full items-center">
        <div
          className="flex w-full items-center"
          style={{ gap: BAR_GAP, height: "72%", maxHeight: 280 }}
        >
          {bars.map((bar, index) => (
            <div
              key={index}
              className="min-w-0 flex-1 rounded-[2px]"
              style={{
                height: `${bar.height}%`,
                background: barGradient(bar.color),
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
