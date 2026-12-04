import type { GameplayState } from './types'

export type GameplayLoadStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface GameplayResourceSnapshot {
  state: GameplayState | null
  status: GameplayLoadStatus
  error: string | null
}

interface GameplayContext {
  identityKey: string
  playerId: string
  raceRef: string | null
}

type LoadGameplayState = (
  playerId: string,
  raceRef: string | null,
  signal: AbortSignal,
) => Promise<GameplayState>

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export class GameplayStateLoader {
  private snapshot: GameplayResourceSnapshot = { state: null, status: 'idle', error: null }
  private context: GameplayContext | null = null
  private listener: ((snapshot: GameplayResourceSnapshot) => void) | null = null
  private controller: AbortController | null = null
  private request: Promise<void> | null = null
  private sequence = 0

  constructor(
    private readonly load: LoadGameplayState,
    private readonly messageFor: (error: unknown) => string,
  ) {}

  subscribe(listener: (snapshot: GameplayResourceSnapshot) => void): () => void {
    this.listener = listener
    listener(this.snapshot)
    return () => { if (this.listener === listener) this.listener = null }
  }

  getSnapshot(): GameplayResourceSnapshot {
    return this.snapshot
  }

  setContext(context: GameplayContext | null): Promise<void> {
    if (this.sameContext(context)) return this.request ?? Promise.resolve()
    this.invalidate()
    this.context = context
    this.publish({ state: null, status: context ? 'loading' : 'idle', error: null })
    return context ? this.refresh(true) : Promise.resolve()
  }

  refresh(force = false): Promise<void> {
    const context = this.context
    if (!context) return Promise.resolve()
    if (this.request && !force) return this.request
    if (force) this.invalidateRequest()

    const sequence = ++this.sequence
    const controller = new AbortController()
    this.controller = controller
    if (!this.snapshot.state) {
      this.publish({ state: null, status: 'loading', error: null })
    }

    const request = this.load(context.playerId, context.raceRef, controller.signal)
      .then((state) => {
        if (!this.isCurrent(sequence, context, controller)) return
        this.publish({ state, status: 'ready', error: null })
      })
      .catch((error: unknown) => {
        if (!this.isCurrent(sequence, context, controller) || isAbort(error)) return
        this.publish({ state: null, status: 'error', error: this.messageFor(error) })
      })
      .finally(() => {
        if (this.isCurrent(sequence, context, controller)) {
          this.controller = null
          this.request = null
        }
      })
    this.request = request
    return request
  }

  markUnavailable(message: string): void {
    if (!this.context) return
    this.invalidateRequest()
    this.publish({ state: null, status: 'error', error: message })
  }

  dispose(): void {
    this.invalidate()
    this.context = null
    this.listener = null
  }

  private sameContext(next: GameplayContext | null): boolean {
    return this.context?.identityKey === next?.identityKey &&
      this.context?.playerId === next?.playerId &&
      this.context?.raceRef === next?.raceRef
  }

  private isCurrent(sequence: number, context: GameplayContext,
    controller: AbortController): boolean {
    return sequence === this.sequence && this.context === context &&
      this.controller === controller && !controller.signal.aborted
  }

  private invalidateRequest(): void {
    this.sequence += 1
    this.controller?.abort()
    this.controller = null
    this.request = null
  }

  private invalidate(): void {
    this.invalidateRequest()
  }

  private publish(snapshot: GameplayResourceSnapshot): void {
    this.snapshot = snapshot
    this.listener?.(snapshot)
  }
}
