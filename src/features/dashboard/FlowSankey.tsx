import { useLayoutEffect, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { ICON_COMPONENTS } from '@/components/CategoryIcon'
import { formatEur } from '@/domain/money'
import type { SankeyGraph, SankeyNode } from '@/domain/sankey'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'

const MOBILE_BREAKPOINT = 560
const NODE_W = 10
const NODE_GAP = 10
const MIN_NODE_H = 18
const PAD_TOP = 24
const PAD_BOTTOM = 8

interface Box {
  node: SankeyNode
  y: number
  h: number
}

/**
 * Diagramme Sankey des flux du mois (Entrées → Ressources → Sorties).
 * Bascule en barres empilées 100 % compactes sous 560 px pour éviter tout doublon avec la liste en dessous.
 */
export function FlowSankey({
  graph,
  hoveredId: controlledHover,
  onHover: controlledOnHover,
  onSelect,
}: {
  graph: SankeyGraph
  hoveredId?: string | null
  onHover?: (id: string | null) => void
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [internalHover, setInternalHover] = useState<string | null>(null)
  const hoveredId = controlledHover !== undefined ? controlledHover : internalHover
  const onHover = controlledOnHover ?? setInternalHover

  useLayoutEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [])

  const isMobile = width > 0 && width < MOBILE_BREAKPOINT

  return (
    <div ref={wrapper}>
      {width > 0 &&
        (isMobile ? (
          <MobileStackedBars graph={graph} hoveredId={hoveredId} onHover={onHover} onSelect={onSelect} />
        ) : (
          <DesktopSankey
            graph={graph}
            width={width}
            hoveredId={hoveredId}
            onHover={onHover}
            onSelect={onSelect}
          />
        ))}
    </div>
  )
}

function DesktopSankey({
  graph,
  width,
  hoveredId,
  onHover,
  onSelect,
}: {
  graph: SankeyGraph
  width: number
  hoveredId: string | null
  onHover: (id: string | null) => void
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  const maxCount = Math.max(graph.inputs.length, graph.outputs.length)
  const height = Math.max(216, maxCount * 34 + PAD_TOP + PAD_BOTTOM)
  const trackH = height - PAD_TOP - PAD_BOTTOM

  const labelW = Math.min(184, Math.max(128, Math.floor(width * 0.27)))
  const xLeft = labelW
  const xRight = width - labelW - NODE_W
  const xCenter = Math.round((xLeft + NODE_W + xRight - NODE_W) / 2)

  const leftBoxes = layoutColumn(graph.inputs, graph.total, PAD_TOP, trackH)
  const rightBoxes = layoutColumn(graph.outputs, graph.total, PAD_TOP, trackH)

  const centerH = Math.min(trackH * 0.88, Math.max(112, trackH - 12))
  const centerY = PAD_TOP + (trackH - centerH) / 2

  const inSlices = stackSlices(graph.inputs, graph.total, centerY, centerH)
  const outSlices = stackSlices(graph.outputs, graph.total, centerY, centerH)

  const maxChars = Math.max(9, Math.floor((labelW - 28) / 6.3))

  const ribbonOpacity = (id: string) => {
    if (hoveredId === null) return 0.26
    return hoveredId === id ? 0.54 : 0.07
  }

  const nodeOpacity = (id: string) => (hoveredId === null || hoveredId === id ? 1 : 0.35)

  const activate = (node: SankeyNode) => {
    if (node.transactions.length > 0) onSelect(node.label, node.transactions)
  }

  const onNodeKeyDown = (e: React.KeyboardEvent, node: SankeyNode) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate(node)
    }
  }

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={`Flux du mois : ${formatEur(graph.total)}`}
      className="block select-none"
      onPointerLeave={() => onHover(null)}
    >
      {/* Rubans Entrées → Ressources */}
      {leftBoxes.map((box, i) => {
        const slice = inSlices[i]
        const clickable = box.node.transactions.length > 0
        const Icon = box.node.icon ? ICON_COMPONENTS[box.node.icon] : null
        const mx = (xLeft + NODE_W + xCenter) / 2
        const my = (box.y + (box.y + box.h) + slice.y0 + slice.y1) / 4
        const mh = (box.h + (slice.y1 - slice.y0)) / 2
        return (
          <g key={`rib-${box.node.id}`}>
            <path
              d={ribbonPath(xLeft + NODE_W, box.y, box.y + box.h, xCenter, slice.y0, slice.y1)}
              fill={box.node.color}
              fillOpacity={ribbonOpacity(box.node.id)}
              className={cn('transition-[fill-opacity] duration-150', clickable && 'cursor-pointer')}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') onHover(box.node.id)
              }}
              onClick={() => activate(box.node)}
            />
            {Icon && mh >= 16 && (
              <g opacity={nodeOpacity(box.node.id)} className="pointer-events-none transition-opacity duration-150">
                <circle
                  cx={mx}
                  cy={my}
                  r={10}
                  fill="var(--card)"
                  fillOpacity={0.85}
                  stroke={box.node.color}
                  strokeOpacity={0.45}
                  strokeWidth={1}
                />
                <Icon x={mx - 6} y={my - 6} width={12} height={12} color={box.node.color} strokeWidth={2.2} aria-hidden />
              </g>
            )}
          </g>
        )
      })}

      {/* Rubans Ressources → Sorties */}
      {rightBoxes.map((box, i) => {
        const slice = outSlices[i]
        const clickable = box.node.transactions.length > 0
        const Icon = box.node.icon ? ICON_COMPONENTS[box.node.icon] : null
        const mx = (xCenter + NODE_W + xRight) / 2
        const my = (slice.y0 + slice.y1 + box.y + (box.y + box.h)) / 4
        const mh = (slice.y1 - slice.y0 + box.h) / 2
        return (
          <g key={`rib-${box.node.id}`}>
            <path
              d={ribbonPath(xCenter + NODE_W, slice.y0, slice.y1, xRight, box.y, box.y + box.h)}
              fill={box.node.color}
              fillOpacity={ribbonOpacity(box.node.id)}
              className={cn('transition-[fill-opacity] duration-150', clickable && 'cursor-pointer')}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') onHover(box.node.id)
              }}
              onClick={() => activate(box.node)}
            />
            {Icon && mh >= 16 && (
              <g opacity={nodeOpacity(box.node.id)} className="pointer-events-none transition-opacity duration-150">
                <circle
                  cx={mx}
                  cy={my}
                  r={10}
                  fill="var(--card)"
                  fillOpacity={0.85}
                  stroke={box.node.color}
                  strokeOpacity={0.45}
                  strokeWidth={1}
                />
                <Icon x={mx - 6} y={my - 6} width={12} height={12} color={box.node.color} strokeWidth={2.2} aria-hidden />
              </g>
            )}
          </g>
        )
      })}

      {/* Pivot central : Ressources */}
      <g>
        <text
          x={xCenter + NODE_W / 2}
          y={centerY - 9}
          textAnchor="middle"
          className="fill-muted-foreground text-[11px]"
        >
          Ressources · <tspan className="num fill-foreground">{formatEur(graph.total)}</tspan>
        </text>
        <rect
          x={xCenter}
          y={centerY}
          width={NODE_W}
          height={centerH}
          rx={3}
          fill="var(--foreground)"
          fillOpacity={0.75}
        />
      </g>

      {/* Nœuds d'entrée (gauche) */}
      {leftBoxes.map(({ node, y, h }) => {
        const clickable = node.transactions.length > 0
        const mid = y + h / 2
        const textX = xLeft - 8
        return (
          <g
            key={node.id}
            opacity={nodeOpacity(node.id)}
            className={cn('transition-opacity duration-150', clickable && 'cursor-pointer')}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            aria-label={clickable ? `${node.label} : ${formatEur(node.amount)}` : undefined}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') onHover(node.id)
            }}
            onClick={() => activate(node)}
            onKeyDown={(e) => onNodeKeyDown(e, node)}
          >
            <rect x={xLeft} y={y} width={NODE_W} height={h} rx={3} fill={node.color} />
            <text x={textX} y={mid - 2} textAnchor="end" className="fill-foreground text-[11px]">
              {truncate(node.label, maxChars)}
            </text>
            <text x={textX} y={mid + 10} textAnchor="end" className="num fill-muted-foreground text-[10px]">
              {formatEur(node.amount)} · {pct(node.amount, graph.total)} %
            </text>
          </g>
        )
      })}

      {/* Nœuds de sortie (droite) */}
      {rightBoxes.map(({ node, y, h }) => {
        const clickable = node.transactions.length > 0
        const mid = y + h / 2
        const textX = xRight + NODE_W + 8
        return (
          <g
            key={node.id}
            opacity={nodeOpacity(node.id)}
            className={cn('transition-opacity duration-150', clickable && 'cursor-pointer')}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            aria-label={clickable ? `${node.label} : ${formatEur(node.amount)}` : undefined}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') onHover(node.id)
            }}
            onClick={() => activate(node)}
            onKeyDown={(e) => onNodeKeyDown(e, node)}
          >
            <rect x={xRight} y={y} width={NODE_W} height={h} rx={3} fill={node.color} />
            <text x={textX} y={mid - 2} textAnchor="start" className="fill-foreground text-[11px]">
              {truncate(node.label, maxChars)}
            </text>
            <text x={textX} y={mid + 10} textAnchor="start" className="num fill-muted-foreground text-[10px]">
              {formatEur(node.amount)} · {pct(node.amount, graph.total)} %
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function MobileStackedBars({
  graph,
  hoveredId,
  onHover,
  onSelect,
}: {
  graph: SankeyGraph
  hoveredId: string | null
  onHover: (id: string | null) => void
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  return (
    <div className="space-y-2.5" onPointerLeave={() => onHover(null)}>
      <StackedRow
        title="Entrées"
        nodes={graph.inputs}
        total={graph.total}
        hoveredId={hoveredId}
        onHover={onHover}
        onSelect={onSelect}
      />
      <StackedRow
        title="Sorties"
        nodes={graph.outputs}
        total={graph.total}
        hoveredId={hoveredId}
        onHover={onHover}
        onSelect={onSelect}
      />
    </div>
  )
}

function StackedRow({
  title,
  nodes,
  total,
  hoveredId,
  onHover,
  onSelect,
}: {
  title: string
  nodes: SankeyNode[]
  total: number
  hoveredId: string | null
  onHover: (id: string | null) => void
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-xs text-muted-foreground">
        <span>{title}</span>
        <Amount cents={total} className="text-foreground" />
      </div>
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-secondary">
        {nodes.map((node) => {
          const share = Math.max((node.amount / total) * 100, 1.5)
          const clickable = node.transactions.length > 0
          const dimmed = hoveredId !== null && hoveredId !== node.id
          return (
            <button
              key={node.id}
              type="button"
              disabled={!clickable}
              title={`${node.label} : ${formatEur(node.amount)} (${pct(node.amount, total)} %)`}
              aria-label={`${node.label} : ${formatEur(node.amount)}`}
              style={{ width: `${share}%`, backgroundColor: node.color }}
              className={cn(
                'h-full transition-opacity duration-150 first:rounded-l-full last:rounded-r-full',
                clickable && 'cursor-pointer',
                dimmed && 'opacity-30',
              )}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') onHover(node.id)
              }}
              onClick={() => {
                if (clickable) onSelect(node.label, node.transactions)
              }}
            />
          )
        })}
      </div>
    </div>
  )
}

function layoutColumn(nodes: SankeyNode[], total: number, top: number, availTrack: number): Box[] {
  const n = nodes.length
  if (n === 0) return []
  const gap = n > 1 ? Math.min(NODE_GAP, (availTrack * 0.3) / (n - 1)) : 0
  const usable = Math.max(availTrack - gap * Math.max(0, n - 1), 1)
  const minH = Math.min(MIN_NODE_H, usable / n)

  const heights = nodes.map((node) => (node.amount / total) * usable)
  let deficit = 0
  let surplus = 0
  for (let i = 0; i < n; i++) {
    if (heights[i] < minH) {
      deficit += minH - heights[i]
      heights[i] = minH
    } else {
      surplus += heights[i] - minH
    }
  }
  if (deficit > 0 && surplus > 0) {
    const scale = Math.max(0, (surplus - deficit) / surplus)
    for (let i = 0; i < n; i++) {
      if (heights[i] > minH) heights[i] = minH + (heights[i] - minH) * scale
    }
  }

  const totalH = heights.reduce((s, h) => s + h, 0) + gap * Math.max(0, n - 1)
  let y = top + (availTrack - totalH) / 2
  return nodes.map((node, i) => {
    const h = heights[i]
    const box = { node, y, h }
    y += h + gap
    return box
  })
}

function stackSlices(
  nodes: SankeyNode[],
  total: number,
  top: number,
  height: number,
): { y0: number; y1: number }[] {
  let cursor = top
  return nodes.map((node, i) => {
    const y0 = cursor
    const y1 = i === nodes.length - 1 ? top + height : cursor + (node.amount / total) * height
    cursor = y1
    return { y0, y1 }
  })
}

function ribbonPath(x0: number, y0Top: number, y0Bot: number, x1: number, y1Top: number, y1Bot: number): string {
  const mx = (x0 + x1) / 2
  return `M${x0},${y0Top} C${mx},${y0Top} ${mx},${y1Top} ${x1},${y1Top} L${x1},${y1Bot} C${mx},${y1Bot} ${mx},${y0Bot} ${x0},${y0Bot} Z`
}

function pct(amount: number, total: number): number {
  return Math.round((amount / total) * 100)
}

function truncate(label: string, max: number): string {
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`
}
