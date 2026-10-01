import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
  /** Proposé en plus de « Recharger » : revenir à un écran sain. */
  onReset?: () => void
  resetLabel?: string
}

interface State {
  error: Error | null
  stack: string
}

/**
 * Un écran qui plante affiche l'erreur au lieu d'une page blanche : la navigation reste
 * utilisable, et le message peut être relevé pour corriger.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, stack: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack)
    this.setState({ stack: (info.componentStack ?? '').trim().split('\n').slice(0, 6).join('\n') })
  }

  render() {
    const { error, stack } = this.state
    if (!error) return this.props.children
    return (
      <div role="alert" className="mx-auto max-w-lg space-y-3 px-4 py-10 text-sm">
        <h2 className="text-base font-medium">Cet écran a rencontré une erreur</h2>
        <p className="text-muted-foreground">
          Le reste de l'application fonctionne. Si cela se reproduit, une capture de ce message
          permet de corriger.
        </p>
        <pre className="num max-h-60 overflow-auto rounded-lg border bg-card p-3 text-xs whitespace-pre-wrap">
          {error.name}: {error.message}
          {stack && `\n\n${stack}`}
        </pre>
        <div className="flex flex-wrap gap-2">
          {this.props.onReset && (
            <Button
              variant="secondary"
              onClick={() => {
                this.setState({ error: null, stack: '' })
                this.props.onReset!()
              }}
            >
              {this.props.resetLabel ?? 'Revenir'}
            </Button>
          )}
          <Button variant="ghost" onClick={() => window.location.reload()}>
            Recharger
          </Button>
        </div>
      </div>
    )
  }
}
