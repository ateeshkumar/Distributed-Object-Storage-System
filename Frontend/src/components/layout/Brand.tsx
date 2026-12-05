export function Brand({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={`relative flex size-9 items-center justify-center overflow-hidden rounded-[11px] ${light ? 'bg-[#a8d8b5] text-[#11372b]' : 'bg-[#167b62] text-white'}`}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[21px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="m4.5 7.8 7.5 4.4 7.5-4.4M12 12.2V21M8 5.3l8 4.5" />
        </svg>
      </span>
      {!compact && <span className={`text-[15px] font-bold tracking-[-0.035em] ${light ? 'text-white' : 'text-[#1c382c]'}`}>ObjectStore</span>}
    </div>
  )
}

