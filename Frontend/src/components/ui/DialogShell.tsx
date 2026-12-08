import type { ReactNode } from 'react'

interface DialogShellProps {
  children: ReactNode
  onClose: () => void
  labelledBy: string
}

export function DialogShell({ children, onClose, labelledBy }: DialogShellProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#102720]/45 p-4 backdrop-blur-[3px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="max-h-[calc(100vh-2rem)] w-full max-w-[440px] overflow-y-auto rounded-[22px] border border-white/70 bg-white p-6 shadow-[0_24px_90px_rgba(12,35,26,0.24)] sm:p-7"
      >
        {children}
      </section>
    </div>
  )
}
