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

export function TaskChat({ taskId }: { taskId: string }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const queryKey = ['task-messages', taskId]

  const messagesQ = useQuery({
    queryKey,
    queryFn: () => api<TaskMessage[]>(`/api/tasks/${taskId}/messages`),
    refetchInterval: 20_000,
  })
  const messages = messagesQ.data || []

  const sendMut = useMutation({
    mutationFn: (body: string) =>
      api<TaskMessage>(`/api/tasks/${taskId}/messages`, { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: (msg) => {
      setDraft('')
      qc.setQueryData<TaskMessage[]>(queryKey, (prev) => [...(prev || []), msg])
    },
    onError: (e) => toast(errorMessage(e, 'Failed to send message'), 'error'),
  })

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length])

  function send() {
    const body = draft.trim()
    if (!body || sendMut.isPending) return
    sendMut.mutate(body)
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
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
            const mine = !!user?.userId && typeof m.sender === 'object' && m.sender?._id === user.userId
            return (
              <div key={m._id} className={`task-chat-msg${mine ? ' is-mine' : ''}`}>
                <div className="task-chat-meta">
                  <strong>{senderName(m)}</strong>
                  <span>{formatStamp(m.createdAt)}</span>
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
