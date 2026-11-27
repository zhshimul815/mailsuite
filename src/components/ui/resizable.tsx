"use client"

import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels"
import { cn } from "cn"

/**
 * Resizable panels with the shadcn-style API the inbox uses:
 * ResizablePanelGroup / ResizablePanel / ResizableHandle.
 */
function ResizablePanelGroup({
  className,
  direction = "horizontal",
  children,
}: {
  className?: string
  direction?: "horizontal" | "vertical"
  children: React.ReactNode
}) {
  return (
    <PanelGroup
      direction={direction}
      className={cn("flex h-full w-full", direction === "vertical" && "flex-col", className)}
    >
      {children}
    </PanelGroup>
  )
}

function ResizablePanel({
  defaultSize,
  minSize,
  maxSize,
  children,
  className,
}: {
  defaultSize?: number
  minSize?: number
  maxSize?: number
  children: React.ReactNode
  className?: string
}) {
  return (
    <Panel
      defaultSize={defaultSize}
      minSize={minSize}
      maxSize={maxSize}
      className={cn("min-h-0 min-w-0", className)}
    >
      {children}
    </Panel>
  )
}

function ResizableHandle({
  withHandle,
  className,
}: {
  withHandle?: boolean
  className?: string
}) {
  return (
    <PanelResizeHandle
      className={cn(
        "relative flex w-px items-center justify-center bg-border transition-colors hover:bg-primary/40 focus-visible:bg-primary/50",
        className
      )}
    >
      {withHandle && <span className="z-10 h-8 w-1 rounded-full bg-border" />}
    </PanelResizeHandle>
  )
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle }
