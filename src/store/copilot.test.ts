import { beforeEach, describe, expect, it } from 'vitest'
import { closeCopilot, openCopilot, setCopilotBusy, toggleCopilot, useCopilot } from './copilot'

describe('volet du copilote', () => {
  beforeEach(() => useCopilot.setState({ open: false, question: null, busy: false, unread: false }))

  it("signale une réponse arrivée volet fermé, jusqu'à la réouverture", () => {
    openCopilot('Combien en bars ?')
    expect(useCopilot.getState().question?.text).toBe('Combien en bars ?')
    setCopilotBusy(true)
    closeCopilot()
    setCopilotBusy(false)
    expect(useCopilot.getState()).toMatchObject({ busy: false, unread: true })
    toggleCopilot()
    expect(useCopilot.getState()).toMatchObject({ open: true, unread: false })
  })

  it('ne signale rien quand la réponse arrive volet ouvert, et garde la dernière question', () => {
    openCopilot('Question')
    const { question } = useCopilot.getState()
    setCopilotBusy(true)
    setCopilotBusy(false)
    closeCopilot()
    openCopilot()
    expect(useCopilot.getState()).toMatchObject({ unread: false, question })
  })

  it('ouvre une nouvelle conversation depuis la palette, avec ou sans question', () => {
    openCopilot('Combien en bars ?', { fresh: true })
    expect(useCopilot.getState().question).toMatchObject({ text: 'Combien en bars ?', fresh: true })
    openCopilot(undefined, { fresh: true })
    expect(useCopilot.getState()).toMatchObject({ open: true, question: { text: '', fresh: true } })
  })
})
