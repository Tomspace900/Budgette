import type { ReactNode } from 'react'

/** Gras, italique et code en ligne ; tout le reste reste du texte. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![*\w])\*[^*\s][^*]*\*(?![*\w]))/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>
    return part
  })
}

type Block =
  | { kind: 'fence'; lang: string; info: string; body: string[]; closed: boolean }
  | { kind: 'heading'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'paragraph'; lines: string[] }

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/

function blocks(text: string): Block[] {
  const result: Block[] = []
  for (const line of text.split('\n')) {
    const last = result.at(-1)
    const fence = /^\s*```\s*([\w-]*)(?:\s+(.*?))?\s*$/.exec(line)
    if (last?.kind === 'fence' && !last.closed) {
      if (fence && !fence[1] && !fence[2]) last.closed = true
      else last.body.push(line)
      continue
    }
    if (fence) {
      result.push({ kind: 'fence', lang: fence[1].toLowerCase(), info: fence[2] ?? '', body: [], closed: false })
      continue
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const bullet = BULLET.exec(line)
    const numbered = NUMBERED.exec(line)
    if (!line.trim()) {
      result.push({ kind: 'paragraph', lines: [] })
    } else if (heading) {
      result.push({ kind: 'heading', text: heading[1] })
    } else if (bullet || numbered) {
      const ordered = Boolean(numbered)
      const item = (bullet ?? numbered)![1]
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(item)
      else result.push({ kind: 'list', ordered, items: [item] })
    } else if (last?.kind === 'paragraph') {
      last.lines.push(line)
    } else if (last?.kind === 'list' && /^\s+/.test(line)) {
      // Suite d'un élément de liste sur la ligne suivante.
      last.items[last.items.length - 1] += ` ${line.trim()}`
    } else {
      result.push({ kind: 'paragraph', lines: [line] })
    }
  }
  return result.filter((b) => b.kind !== 'paragraph' || b.lines.length > 0)
}

/**
 * Bloc ``` : `info` est le texte qui suit le langage sur la ligne d'ouverture ;
 * `closed` est faux tant que la réponse est en train d'arriver.
 */
export type FenceRenderer = (lang: string, body: string, closed: boolean, info: string) => ReactNode

/**
 * Rendu du Markdown léger produit par le copilote, sans passer par du HTML brut.
 * Les blocs ``` sont confiés à `renderFence` ; à défaut, ils s'affichent comme du code.
 */
export function Markdown({ text, renderFence }: { text: string; renderFence?: FenceRenderer }) {
  return (
    <div className="space-y-3">
      {blocks(text).map((block, i) => {
        if (block.kind === 'fence') {
          const body = block.body.join('\n')
          return (
            <div key={i}>
              {renderFence?.(block.lang, body, block.closed, block.info) ?? (
                <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{body}</pre>
              )}
            </div>
          )
        }
        if (block.kind === 'heading') {
          return (
            <p key={i} className="pt-1 font-semibold text-foreground">
              {inline(block.text)}
            </p>
          )
        }
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <List
              key={i}
              className={`space-y-1 pl-5 marker:text-ai ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, j) => (
                <li key={j} className="pl-1">
                  {inline(item)}
                </li>
              ))}
            </List>
          )
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(line)}
              </span>
            ))}
          </p>
        )
      })}
    </div>
  )
}
