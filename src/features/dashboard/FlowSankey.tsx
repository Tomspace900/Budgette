import { ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { formatEur } from '@/domain/money'
import type { SankeyGraph, SankeyNode } from '@/domain/sankey'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'

const MOBILE_BREAKPOINT = 560
const NODE_W = 10
const NODE_GAP = 10
const MIN_NODE_H = 18
const PAD_TOP = 26
const PAD_BOTTOM = 10

interface Box {
  node: SankeyNode
  y: number
  h: number
}

/**
 * Diagramme Sankey des flux du mois (Entrées → Ressources → Sorties).
 * Bascule automatiquement en barres horizontales proportionnelles sous 560 px.
 */
export function FlowSankey({
  graph,
  onSelect,
}: {
  graph: SankeyGraph
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hoveredId, setHoveredId] = useState<string | null>(null)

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
          <MobileBars graph={graph} onSelect={onSelect} />
        ) : (
          <DesktopSankey
            graph={graph}
            width={width}
            hoveredId={hoveredId}
            onHover={setHoveredId}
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
  const height = Math.max(236, maxCount * 36 + PAD_TOP + PAD_BOTTOM)
  const trackH = height - PAD_TOP - PAD_BOTTOM

  const labelW = Math.min(164, Math.max(112, Math.floor(width * 0.24)))
  const xLeft = labelW
  const xRight = width - labelW - NODE_W
  const xCenter = Math.round((xLeft + NODE_W + xRight - NODE_W) / 2)

  const leftBoxes = layoutColumn(graph.inputs, graph.total, PAD_TOP, trackH)
  const rightBoxes = layoutColumn(graph.outputs, graph.total, PAD_TOP, trackH)

  const centerH = Math.min(trackH * 0.88, Math.max(120, trackH - 12))
  const centerY = PAD_TOP + (trackH - centerH) / 2

  const inSlices = stackSlices(graph.inputs, graph.total, centerY, centerH)
  const outSlices = stackSlices(graph.outputs, graph.total, centerY, centerH)

  const maxChars = Math.max(10, Math.floor((labelW - 12) / 6.3))
  const allNodes = [...graph.inputs, ...graph.outputs]
  const activeNode = hoveredId ? allNodes.find((n) => n.id === hoveredId) ?? null : null
  const savingsNode = graph.outputs.find((n) => n.id === 'out:real-savings')
  const deficitNode = graph.inputs.find((n) => n.id === 'in:deficit')

  const ribbonOpacity = (id: string) => {
    if (hoveredId === null) return 0.26
    return hoveredId === id ? 0.48 : 0.08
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
    <div>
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
          return (
            <path
              key={`rib-${box.node.id}`}
              d={ribbonPath(xLeft + NODE_W, box.y, box.y + box.h, xCenter, slice.y0, slice.y1)}
              fill={box.node.color}
              fillOpacity={ribbonOpacity(box.node.id)}
              className={cn('transition-[fill-opacity] duration-150', clickable && 'cursor-pointer')}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') onHover(box.node.id)
              }}
              onClick={() => activate(box.node)}
            />
          )
        })}

        {/* Rubans Ressources → Sorties */}
        {rightBoxes.map((box, i) => {
          const slice = outSlices[i]
          const clickable = box.node.transactions.length > 0
          return (
            <path
              key={`rib-${box.node.id}`}
              d={ribbonPath(xCenter + NODE_W, slice.y0, slice.y1, xRight, box.y, box.y + box.h)}
              fill={box.node.color}
              fillOpacity={ribbonOpacity(box.node.id)}
              className={cn('transition-[fill-opacity] duration-150', clickable && 'cursor-pointer')}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') onHover(box.node.id)
              }}
              onClick={() => activate(box.node)}
            />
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
            className="fill-foreground"
          />
        </g>

        {/* Nœuds d'entrée (gauche) */}
        {leftBoxes.map(({ node, y, h }) => {
          const clickable = node.transactions.length > 0
          const mid = y + h / 2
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
              <text x={xLeft - 8} y={mid - 2} textAnchor="end" className="fill-foreground text-[11px]">
                {truncate(node.label, maxChars)}
              </text>
              <text x={xLeft - 8} y={mid + 10} textAnchor="end" className="num fill-muted-foreground text-[10px]">
                {formatEur(node.amount)} · {pct(node.amount, graph.total)} %
              </text>
            </g>
          )
        })}

        {/* Nœuds de sortie (droite) */}
        {rightBoxes.map(({ node, y, h }) => {
          const clickable = node.transactions.length > 0
          const mid = y + h / 2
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
              <text x={xRight + NODE_W + 8} y={mid - 2} textAnchor="start" className="fill-foreground text-[11px]">
                {truncate(node.label, maxChars)}
              </text>
              <text
                x={xRight + NODE_W + 8}
                y={mid + 10}
                textAnchor="start"
                className="num fill-muted-foreground text-[10px]"
              >
                {formatEur(node.amount)} · {pct(node.amount, graph.total)} %
              </text>
            </g>
          )
        })}
      </svg>

      {/* Ligne récapitulative discrète sous le SVG */}
      <p className="mt-2 flex min-h-4 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {activeNode ? (
          <>
            <span className="flex items-center gap-1.5 text-foreground">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: activeNode.color }}
                aria-hidden
              />
              {activeNode.label}
            </span>
            <span className="num text-foreground">{formatEur(activeNode.amount)}</span>
            <span className="num">{pct(activeNode.amount, graph.total)} % des ressources</span>
            {activeNode.transactions.length > 0 && (
              <span className="num">
                {activeNode.transactions.length} opération{activeNode.transactions.length > 1 ? 's' : ''}
              </span>
            )}
          </>
        ) : (
          <>
            <span>
              Ressources <span className="num text-foreground">{formatEur(graph.total)}</span>
            </span>
            {savingsNode && (
              <span>
                Épargne réelle <span className="num text-gain">{formatEur(savingsNode.amount)}</span>{' '}
                <span className="num">({pct(savingsNode.amount, graph.total)} %)</span>
              </span>
            )}
            {deficitNode && (
              <span>
                Déficit <span className="num text-loss">{formatEur(deficitNode.amount)}</span>{' '}
                <span className="num">({pct(deficitNode.amount, graph.total)} %)</span>
              </span>
            )}
          </>
        )}
      </p>
    </div>
  )
}

function MobileBars({
  graph,
  onSelect,
}: {
  graph: SankeyGraph
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  return (
    <div className="space-y-4">
      <BarGroup title="Entrées" nodes={graph.inputs} total={graph.total} onSelect={onSelect} />
      <BarGroup title="Sorties" nodes={graph.outputs} total={graph.total} onSelect={onSelect} />
    </div>
  )
}

function BarGroup({
  title,
  nodes,
  total,
  onSelect,
}: {
  title: string
  nodes: SankeyNode[]
  total: number
  onSelect: (label: string, transactions: Transaction[]) => void
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-xs text-muted-foreground">
        <span>{title}</span>
        <Amount cents={total} className="text-foreground" />
      </div>
      <ul className="space-y-0.5">
        {nodes.map((node) => {
          const clickable = node.transactions.length > 0
          const ratio = (node.amount / total) * 100
          const inner = (
            <>
              <span className="flex items-baseline justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: node.color }}
                    aria-hidden
                  />
                  <span className="truncate text-foreground">{node.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <Amount cents={node.amount} className="text-foreground" />
                  <span className="num w-9 text-right text-muted-foreground">{pct(node.amount, total)} %</span>
                  {clickable && <ChevronRight className="size-3 text-muted-foreground" aria-hidden />}
                </span>
              </span>
              <span className="block h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${Math.max(ratio, 1)}%`, backgroundColor: node.color }}
                />
              </span>
            </>
          )
          return (
            <li key={node.id}>
              {clickable ? (
                <button
                  type="button"
                  onClick={() => onSelect(node.label, node.transactions)}
                  className="flex w-full flex-col gap-1.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent active:scale-[0.99]"
                >
                  {inner}
                </button>
              ) : (
                <div className="flex w-full flex-col gap-1.5 px-2 py-2">{inner}</div>
              )}
            </li>
          )
        })}
      </ul>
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
