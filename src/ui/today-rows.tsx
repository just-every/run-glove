import type { ReactNode } from 'react'

export function TodayRows({ label, limit = 5, children }: { label: string; limit?: number; children: ReactNode[] }) {
  return <>
    <ul className="rows">{children.slice(0, limit)}</ul>
    {children.length > limit && <details className="today-more">
      <summary>
        <span>Show {children.length - limit} more</span><span>Show fewer</span>
        <span className="visually-hidden"> · {label}</span>
      </summary>
      <ul className="rows">{children.slice(limit)}</ul>
    </details>}
  </>
}
