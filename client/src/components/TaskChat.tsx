import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/entity'

type TaskMessage = {
  _id: string
  body: string
  createdAt?: string
  sender?: { _id: string; username?: string; displayName?: string } | string | null
  /** Local-only flag while the POST is in flight. */
  pending?: boolean
}

function senderName(m: TaskMessage) {
  if (m.sender && typeof m.sender === 'object') return m.sender.displayName || m.sender.username || 'User'
  return 'User'
}

function formatStamp(value?: string) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function normalizeMessage(raw: unknown): TaskMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const id = m._id != null ? String(m._id) : ''
  const body = typeof m.body === 'string' ? m.body : ''
  if (!id || !body) return null
  return {
    _id: id,
    body,
    createdAt: typeof m.createdAt === 'string' ? m.createdAt : m.createdAt ? String(m.createdAt) : undefined,
    sender: (m.sender as TaskMessage['sender']) ?? null,
  }
}

export function TaskChat({ taskId }: { taskId: string }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const queryKey = ['task-messages', taskId] as const

  const messagesQ = useQuery({
    queryKey,
    queryFn: async () => {
      const data = await api<unknown>(`/api/tasks/${taskId}/messages`)
      const list = Array.isArray(data) ? data : []
      return list.map(normalizeMessage).filter((m): m is TaskMessage => !!m)
    },
    refetchInterval: 8_000,
  })
  const messages = messagesQ.data || []

  const sendMut = useMutation({
    mutationFn: async (body: string) => {
      const raw = await api<unknown>(`/api/tasks/${taskId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      })
      const msg = normalizeMessage(raw)
      if (!msg) throw new Error('Server did not return the new message')
      return msg
    },
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey })
      const previous = qc.getQueryData<TaskMessage[]>(queryKey)
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const optimistic: TaskMessage = {
        _id: tempId,
        body,
        createdAt: new Date().toISOString(),
        pending: true,
        sender: {
          _id: user?.userId || 'me',
          displayName: user?.displayName || user?.username || 'You',
          username: user?.username,
        },
      }
      qc.setQueryData<TaskMessage[]>(queryKey, (prev) => [...(prev || []), optimistic])
      setDraft('')
      return { previous, tempId }
    },
    onSuccess: (msg, _body, ctx) => {
      qc.setQueryData<TaskMessage[]>(queryKey, (prev) => {
        const list = prev || []
        const withoutTemp = list.filter((m) => m._id !== ctx?.tempId && m._id !== msg._id)
        return [...withoutTemp, msg]
      })
    },
    onError: (e, _body, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKey, ctx.previous)
      else if (ctx?.tempId) {
        qc.setQueryData<TaskMessage[]>(queryKey, (prev) => (prev || []).filter((m) => m._id !== ctx.tempId))
      }
      toast(errorMessage(e, 'Failed to send message'), 'error')
    },
  })

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, messages[messages.length - 1]?._id])

  function send() {
    const body = draft.trim()
    if (!body || sendMut.isPending) return
    sendMut.mutate(body)
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    send()
  }

  return (
    <div className="task-chat">
      <div className="task-chat-list" ref={listRef}>
        {messagesQ.isLoading ? (
          <div className="form-hint">Loading messages…</div>
        ) : messagesQ.isError ? (
          <div className="form-hint">{errorMessage(messagesQ.error, 'Could not load messages')}</div>
        ) : messages.length === 0 ? (
          <div className="form-hint">No messages yet. Start the discussion below.</div>
        ) : (
          messages.map((m) => {
            const mine =
              !!user?.userId &&
              ((typeof m.sender === 'object' && m.sender?._id === user.userId) || m.pending)
            return (
              <div
                key={m._id}
                className={`task-chat-msg${mine ? ' is-mine' : ''}${m.pending ? ' is-pending' : ''}`}
              >
                <div className="task-chat-meta">
                  <strong>{senderName(m)}</strong>
                  <span>{m.pending ? 'Sending…' : formatStamp(m.createdAt)}</span>
                </div>
                <div className="task-chat-body">{m.body}</div>
              </div>
            )
          })
        )}
      </div>
      <form className="task-chat-form" onSubmit={onSubmit}>
        <textarea
          rows={2}
          placeholder="Write a message…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              e.stopPropagation()
              send()
            }
          }}
        />
        <button type="submit" className="btn" disabled={!draft.trim() || sendMut.isPending}>
          {sendMut.isPending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </div>
  )
}

export default TaskChat
