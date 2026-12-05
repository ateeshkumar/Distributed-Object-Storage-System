import { Icon } from '../ui/Icon'

export function DecorativeBucket({ name, size, progress }: { name: string; size: string; progress: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-[#102720]/55 px-3.5 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#b4dfbe]/10 text-[#a8d8b5]">
        <Icon name="folder" className="size-[17px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <span className="truncate text-xs font-medium text-emerald-50/85">{name}</span>
          <span className="shrink-0 text-[10px] text-emerald-50/40">{size}</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full bg-[#a8d8b5]/75 ${progress}`} />
        </div>
      </div>
    </div>
  )
}

