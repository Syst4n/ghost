import { Component, type ReactNode } from 'react'

/** When a part of the app breaks, React takes the whole window down and only the start-up ghost stays, which looks like
 *  loading forever (KHA-159). This says what happened and offers a way back. */
export class CrashScreen extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null }

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: unknown) {
    console.error('Ghost Bot stopped', error)
  }

  render() {
    if (this.state.message === null) return this.props.children
    return (
      <div className="startup-screen" role="alert" data-tauri-drag-region>
        <strong>Something went wrong</strong>
        <small className="selectable">{this.state.message}</small>
        <button type="button" className="pill-btn primary" onClick={() => location.reload()}>Try again</button>
      </div>
    )
  }
}
