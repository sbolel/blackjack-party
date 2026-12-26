import type { CSSProperties } from "react"
import { Toaster as Sonner } from "sonner"

function Toaster() {
  return (
    <Sonner
      theme="dark"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as CSSProperties
      }
    />
  )
}

export { Toaster }
