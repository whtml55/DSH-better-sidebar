/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import type { Context } from '../src/context-types.ts'
import { PromptOverview } from '../src/client/PromptOverview.tsx'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined

afterEach(() => {
  if (root !== undefined) act(() => { root!.unmount() })
  root = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function setup(history: ReturnType<typeof vi.fn>, sessionId: string) {
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600,
    toJSON: () => ({}),
  })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => window.setTimeout(() => fn(0), 16))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
  document.body.innerHTML = '<div id="root"><section><div data-slot="conversation"><div data-conversation-scroll><div data-chat-flow><div data-chat-flow-kind="user" data-chat-anchor-key="question">Latest question</div></div></div></div></section><div id="rail"></div></div>'
  const flow = document.querySelector('[data-chat-flow]')!
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => flow.firstElementChild })
  const ctx = { connection: { api: { sessions: { history } } } } as unknown as Context
  root = createRoot(document.querySelector('#rail')!)
  const render = async (id: string) => {
    await act(async () => { root!.render(createElement(PromptOverview, { ctx, sessionId: id })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(40) })
  }
  await render(sessionId)
  const request = async () => {
    const nav = document.querySelector('nav[data-dsh-prompt-overview]')!
    expect(nav).not.toBeNull()
    await act(async () => { nav.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
  }
  return { render, request }
}

describe('prompt overview demand loading', () => {
  it('does not duplicate transcript loading on mount, and requests history only after pointer intent', async () => {
    const history = vi.fn().mockResolvedValue({ result: { ok: true, value: { events: [], hasMore: false } } })
    const { request, render } = await setup(history, 'lazy-pointer')
    expect(history).not.toHaveBeenCalled()
    expect(document.querySelector('nav')!.textContent).not.toContain('undefined')
    await request()
    expect(history).toHaveBeenCalledTimes(1)
    expect(history.mock.calls[0]![0]).toEqual({ sessionId: 'lazy-pointer', maxMessages: 20 })
    await render('lazy-pointer')
    await request()
    expect(history).toHaveBeenCalledTimes(1)
  })

  it('supports keyboard intent and aborts an in-flight old-session walk on switch', async () => {
    const history = vi.fn().mockImplementation(() => new Promise(() => {}))
    const { render } = await setup(history, 'lazy-keyboard-a')
    expect(history).not.toHaveBeenCalled()
    await act(async () => { document.querySelector('nav button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })
    expect(history).toHaveBeenCalledTimes(1)
    const signal = history.mock.calls[0]![1] as AbortSignal
    expect(signal.aborted).toBe(false)
    await render('lazy-keyboard-b')
    expect(signal.aborted).toBe(true)
    expect(history).toHaveBeenCalledTimes(1)
    await act(async () => { document.querySelector('nav button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })
    expect(history).toHaveBeenCalledTimes(2)
    expect(history.mock.calls[1]![0].sessionId).toBe('lazy-keyboard-b')
    const secondSignal = history.mock.calls[1]![1] as AbortSignal
    await render('lazy-keyboard-a')
    expect(secondSignal.aborted).toBe(true)
    expect(history).toHaveBeenCalledTimes(2) // revisiting must not implicitly opt in
  })

  it('keeps current prompt navigation usable if optional index loading fails', async () => {
    const history = vi.fn().mockRejectedValue(new Error('offline'))
    const { request } = await setup(history, 'lazy-offline')
    await request()
    await act(async () => { await vi.advanceTimersByTimeAsync(40) })
    expect(document.querySelector('nav button')!.getAttribute('aria-label')).toContain('Latest question')
  })
})
