'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

import {
  deleteChatConversation,
  getChatConversation,
  listChatConversations,
  sendChatMessage,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { ChatConversationListItem, ChatMessage, ChatQuota } from '@/lib/types';
import { useBilling } from '@/components/billing/BillingProvider';

type ChatSurfaceMode = 'widget' | 'page';

const starterPrompts = [
  { title: 'Review my CV', prompt: 'Review my CV for impact, clarity, and ATS keywords.' },
  { title: 'Prepare interview answers', prompt: 'Help me prepare for an interview for this role.' },
  { title: 'Tailor my application', prompt: 'Tailor my application for this job description.' },
  { title: 'Improve outreach', prompt: 'Write a short outreach message to a hiring manager.' },
];

function CareerChatIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className={className}>
      <path
        d="M6.5 8.75h15a2.75 2.75 0 0 1 2.75 2.75v6a2.75 2.75 0 0 1-2.75 2.75H15l-4.25 3.5v-3.5H6.5a2.75 2.75 0 0 1-2.75-2.75v-6A2.75 2.75 0 0 1 6.5 8.75Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M10.25 8.75V7.5A2.25 2.25 0 0 1 12.5 5.25h3A2.25 2.25 0 0 1 17.75 7.5v1.25"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path d="M9 14.25h10M9 17h6.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path d="M10 4.5v11M4.5 10h11" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function SendIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3.5 10l12-6.5-3.8 6.2L15.5 16 3.5 10Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path d="M8 10h8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path
        d="M7 5.5h6M8 5.5l.4-1.4c.1-.4.5-.6.9-.6h1.3c.4 0 .8.2.9.6l.4 1.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M6 5.5h8l-.5 9A1.5 1.5 0 0 1 12 16H8a1.5 1.5 0 0 1-1.5-1.5l-.5-9Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}


function formatTimestamp(value?: string | null): string {
  if (!value) return '';
  try {
    return new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function getErrorStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }
  return undefined;
}

function ComposerPromptButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-primary/25 hover:text-text-primary"
    >
      {label}
    </button>
  );
}

export function ChatWidget({ mode = 'widget' }: { mode?: ChatSurfaceMode } = {}) {
  const { isAuthenticated, isLoading } = useAuth();
  const prefersReducedMotion = useReducedMotion();

  const [open, setOpen] = useState(mode === 'page');
  const [projectsCollapsed, setProjectsCollapsed] = useState(false);
  const [conversations, setConversations] = useState<ChatConversationListItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const { status: billingStatus, setStatus: setBillingStatus } = useBilling();

  const quota = billingStatus ? {
    limit: billingStatus.chat_messages_limit ?? null,
    used: billingStatus.chat_messages_used ?? 0,
    remaining: billingStatus.chat_messages_remaining ?? null,
  } : null;
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  const skipNextAutoLoad = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);


  useEffect(() => {
    if (mode === 'page') return;
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, open]);

  useEffect(() => {
    if (!open || !isAuthenticated) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    listChatConversations()
      .then((rows) => {
        if (cancelled) return;
        setConversations(rows);

        if (rows.length > 0) {
          const nextActive =
            activeConversationId && rows.some((row) => row.id === activeConversationId)
              ? activeConversationId
              : rows[0].id;
          setActiveConversationId(nextActive);
        } else {
          setActiveConversationId(null);
          setMessages([]);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed load chats');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, isAuthenticated, open]);

  useEffect(() => {
    if (!open || !isAuthenticated || !activeConversationId) return;

    if (skipNextAutoLoad.current) {
      skipNextAutoLoad.current = false;
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    getChatConversation(activeConversationId)
      .then((thread) => {
        if (!cancelled) setMessages(thread.messages);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed load chat thread');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, isAuthenticated, open]);

  useEffect(() => {
    if (!open) return;
    const element = textareaRef.current;
    if (!element) return;

    element.style.height = '0px';
    element.style.height = `${Math.min(element.scrollHeight, 132)}px`;
  }, [draft, open]);

  useEffect(() => {
    if (!open || messages.length === 0) return;
    messageEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages, open, activeConversationId]);

  const handleNewChat = () => {
    setActiveConversationId(null);
    setMessages([]);
    setDraft('');
    setError(null);
    setShowUpgradeModal(false);
    setOpen(true);
    textareaRef.current?.focus();
  };

  const handleSelectConversation = async (conversationId: string) => {
    setLoading(true);
    setError(null);

    try {
      const thread = await getChatConversation(conversationId);
      setActiveConversationId(conversationId);
      setMessages(thread.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed load chat thread');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    setError(null);

    try {
      await deleteChatConversation(conversationId);
      const next = conversations.filter((row) => row.id !== conversationId);
      setConversations(next);

      if (activeConversationId === conversationId) {
        setActiveConversationId(next[0]?.id ?? null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed archive chat');
    }
  };

  const submitMessage = async () => {
    const message = draft.trim();
    if (!message || sending) return;

    setSending(true);
    setError(null);

    // Optimistic UI update
    setBillingStatus((prev) => prev ? {
      ...prev,
      chat_messages_used: (prev.chat_messages_used ?? 0) + 1,
      chat_messages_remaining: prev.chat_messages_remaining != null ? Math.max(0, prev.chat_messages_remaining - 1) : null,
    } : null);

    try {
      const response = await sendChatMessage({
        conversation_id: activeConversationId ?? undefined,
        message,
      });

      skipNextAutoLoad.current = true;
      setActiveConversationId(response.conversation.id);
      setMessages(response.messages);
      setConversations((current) => {
        const filtered = current.filter((row) => row.id !== response.conversation.id);
        return [response.conversation, ...filtered];
      });
      
      // Update global state with the accurate quota from server
      setBillingStatus((prev) => prev ? {
        ...prev,
        chat_messages_limit: response.quota.limit,
        chat_messages_used: response.quota.used,
        chat_messages_remaining: response.quota.remaining,
      } : null);
      
      setDraft('');
      setShowUpgradeModal(false);
    } catch (err) {
      if (getErrorStatus(err) === 402) setShowUpgradeModal(true);
      setError(err instanceof Error ? err.message : 'Failed send message');
      
      // Revert optimistic update on failure
      setBillingStatus((prev) => prev ? {
        ...prev,
        chat_messages_used: Math.max(0, (prev.chat_messages_used ?? 0) - 1),
        chat_messages_remaining: prev.chat_messages_remaining != null ? prev.chat_messages_remaining + 1 : null,
      } : null);
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submitMessage();
  };

  const handleComposerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  const handlePromptSelect = (prompt: string) => {
    setDraft(prompt);
    textareaRef.current?.focus();
  };

  if (isLoading || !isAuthenticated) return null;

  const hasQuota = quota?.remaining == null || (quota?.remaining ?? 0) > 0;
  const hasMessages = messages.length > 0;
  const recentConversations = conversations.slice(0, 4);
  const visible = mode === 'page' || open;

  const pageShell = (
    <div
      className={
        mode === 'page'
          ? 'min-h-[calc(100vh-5rem)] overflow-hidden rounded-[28px] border border-border bg-background shadow-floating md:h-[calc(100vh-5rem)]'
          : 'flex h-full w-full flex-col overflow-hidden rounded-none border-0 bg-surface shadow-floating md:h-full md:w-[min(96vw,1200px)] md:rounded-[28px] md:border md:border-border'
      }
    >
      <div className="border-b border-border bg-surface-raised px-4 py-4 md:px-5 md:py-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-text-primary shadow-sm ring-1 ring-border">
                <CareerChatIcon className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-text-primary">Career Coach</p>
              </div>
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-text-secondary">
              Ask for CV feedback, interview prep, outreach help, or plan your next application move.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'page' ? (
              <Link
                href="/dashboard"
                className="inline-flex h-9 items-center justify-center rounded-full border border-border bg-surface px-3 text-sm font-medium text-text-primary transition-colors hover:bg-card-hover"
              >
                Back
              </Link>
            ) : null}
            {mode === 'page' ? (
              <button
                type="button"
                onClick={() => setProjectsCollapsed((value) => !value)}
                className="inline-flex h-9 items-center justify-center rounded-full border border-border bg-surface px-3 text-sm font-medium text-text-primary transition-colors hover:bg-card-hover"
              >
                {projectsCollapsed ? 'Expand rail' : 'Collapse rail'}
              </button>
            ) : null}
            {mode === 'widget' ? (
              <Link
                href="/coach"
                className="hidden h-9 items-center justify-center rounded-full border border-border bg-surface px-3 text-sm font-medium text-text-primary transition-colors hover:bg-card-hover md:inline-flex"
              >
                Open page
              </Link>
            ) : null}
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface text-text-primary shadow-sm ring-1 ring-border transition-colors hover:bg-card-hover"
              aria-label="Start new chat"
            >
              <PlusIcon className="h-4 w-4" />
            </button>
            {mode === 'widget' ? (
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface text-text-primary shadow-sm ring-1 ring-border transition-colors hover:bg-card-hover"
                aria-label="Close chat"
              >
                <span className="text-lg leading-none">×</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <span className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-medium text-text-secondary">
            CV feedback
          </span>
          <span className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-medium text-text-secondary">
            Interviews
          </span>
          <span className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-medium text-text-secondary">
            Outreach
          </span>
          <span className="rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-medium text-text-secondary">
            Role strategy
          </span>
        </div>
      </div>

      <div
        className={
          'grid min-h-0 flex-1 ' +
          (projectsCollapsed ? 'md:grid-cols-[84px_minmax(0,1fr)]' : 'md:grid-cols-[340px_minmax(0,1fr)]')
        }
      >
        <aside className="hidden min-h-0 overflow-y-auto border-r border-border bg-surface p-5 pb-6 md:block">
          {projectsCollapsed ? (
            <div className="flex h-full min-h-0 flex-col items-center gap-3 px-2 py-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-text-primary shadow-sm ring-1 ring-border">
                <CareerChatIcon className="h-6 w-6" />
              </div>
              <button
                type="button"
                onClick={() => setProjectsCollapsed(false)}
                className="rounded-full border border-border bg-surface px-3 py-1.5 text-[11px] font-medium text-text-primary transition-colors hover:bg-card-hover"
              >
                Expand
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                className="rounded-full border border-border bg-surface px-3 py-1.5 text-[11px] font-medium text-text-primary transition-colors hover:bg-card-hover"
              >
                New
              </button>
              <div className="mt-2 rounded-2xl bg-surface px-3 py-2 text-center shadow-sm ring-1 ring-border">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Chats</p>
                <p className="mt-1 text-sm font-semibold text-text-primary">{recentConversations.length}</p>
              </div>
            </div>
          ) : (
            <div className="flex min-h-full flex-col gap-4">
              <div className="rounded-[24px] border border-border bg-surface p-4 shadow-card">
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">Project</p>
                <h2 className="mt-2 text-xl font-semibold tracking-tight text-text-primary">
                  Career Coach workspace
                </h2>
                <p className="mt-2 text-sm leading-6 text-text-secondary">
                  Keep your job search context in one place: CV edits, interview prep, outreach, application
                  strategy.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="rounded-full bg-surface-raised px-2.5 py-1 text-[11px] font-medium text-text-secondary">
                    CV
                  </span>
                  <span className="rounded-full bg-surface-raised px-2.5 py-1 text-[11px] font-medium text-text-secondary">
                    Interviews
                  </span>
                  <span className="rounded-full bg-surface-raised px-2.5 py-1 text-[11px] font-medium text-text-secondary">
                    Outreach
                  </span>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">
                  Suggested tasks
                </p>
                <div className="mt-3 grid gap-2">
                  {starterPrompts.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => handlePromptSelect(item.prompt)}
className="rounded-2xl border border-border bg-surface px-3 py-3 text-left transition-colors hover:border-primary hover:bg-card-hover"
                    >
<span className="block text-sm font-semibold text-text-primary">{item.title}</span>
<span className="mt-1 block text-xs leading-5 text-text-secondary">{item.prompt}</span>
                    </button>
                  ))}
                </div>
              </div>

<div className="min-h-0 flex-1 rounded-[24px] border border-border bg-surface p-4">
                <div className="flex items-center justify-between">
<p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">
                    Recent chats
                  </p>
<span className="rounded-full bg-surface-raised px-2 py-1 text-xs font-medium text-text-secondary">
                    {recentConversations.length}
                  </span>
                </div>
                <div className="mt-3 space-y-2 overflow-y-auto pr-1">
                  {recentConversations.length > 0 ? (
                    recentConversations.map((conversation) => (
                      <div
                        key={conversation.id}
                        className={
                          'flex items-center gap-2 rounded-2xl border px-3 py-2 ' +
                          (conversation.id === activeConversationId
? 'border-primary bg-card-hover'
: 'border-border bg-surface')
                        }
                      >
                        <button
                          type="button"
                          onClick={() => void handleSelectConversation(conversation.id)}
                          className="min-w-0 flex-1 text-left"
                        >
<span className="block truncate text-sm font-medium text-text-primary">
                            {conversation.title}
                          </span>
<span className="block text-[11px] text-text-tertiary">
                            {formatTimestamp(conversation.updated_at)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteConversation(conversation.id)}
className="text-text-tertiary transition-colors hover:text-text-primary"
                          aria-label={`Archive ${conversation.title}`}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  ) : (
<div className="rounded-2xl border border-dashed border-border bg-card-hover px-3 py-4 text-sm text-text-secondary">
                      Saved conversations and follow-ups will appear here.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </aside>

        <section className="flex min-h-0 flex-col bg-background">
          <div className="flex min-h-0 flex-1 flex-col">
            {mode === 'page' ? (
              <motion.div
                className="sticky top-0 z-10 hidden border-b border-border bg-surface/95 px-4 py-3 backdrop-blur md:block md:px-6"
                initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
                animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => handlePromptSelect(item.prompt)}
                      className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-slate-400 hover:bg-card-hover hover:text-text-primary"
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              </motion.div>
            ) : (
              <div className="border-b border-border px-4 py-3 md:hidden">
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.slice(0, 3).map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => handlePromptSelect(item.prompt)}
                      className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-secondary"
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6 md:py-6">
              {loading && !hasMessages ? (
<div className="rounded-[24px] border border-dashed border-border bg-card-hover px-4 py-5 text-sm text-text-secondary">
                  Loading chat history...
                </div>
              ) : hasMessages ? (
                <div className="flex min-h-full flex-col justify-end gap-4">
                  {messages.map((message) => (
                    <div
                      key={message.id}
                      className={
                        'flex items-end gap-2 ' +
                        (message.role === 'assistant' ? 'justify-start' : 'justify-end')
                      }
                    >
                      {message.role === 'assistant' ? (
<div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-raised text-text-primary ring-1 ring-border">
                          <CareerChatIcon className="h-4 w-4" />
                        </div>
                      ) : null}

                      <div
                        className={
                          'max-w-[88%] rounded-[28px] px-4 py-3 text-sm leading-6 shadow-sm ' +
                          (message.role === 'assistant'
  ? 'border border-border bg-surface text-text-primary'
  : 'border border-slate-900 bg-primary text-primary-foreground')
                        }
                      >
                        {message.content}
                      </div>
                    </div>
                  ))}

                  {sending ? (
                    <div className="flex items-end gap-2 justify-start">
<div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-raised text-text-primary ring-1 ring-border">
                        <CareerChatIcon className="h-4 w-4" />
                      </div>
<div className="rounded-[28px] border border-border bg-surface px-4 py-3 shadow-sm">
                        <div className="flex items-center gap-1.5" aria-label="Assistant is typing">
<span className="h-2 w-2 rounded-full bg-card-hover0 animate-bounce [animation-delay:-0.2s]" />
<span className="h-2 w-2 rounded-full bg-card-hover0 animate-bounce [animation-delay:-0.1s]" />
<span className="h-2 w-2 rounded-full bg-card-hover0 animate-bounce" />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div ref={messageEndRef} />
                </div>
              ) : (
                <div className="flex min-h-full items-center justify-center py-6">
<div className="w-full max-w-[540px] rounded-[30px] border border-border bg-surface/95 p-5 shadow-card md:p-6">
<p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">
                      AI career assistant
                    </p>
<h2 className="mt-2 text-2xl font-semibold tracking-tight text-text-primary md:text-4xl">
                      Start with a task, then keep iterating.
                    </h2>
<p className="mt-3 max-w-2xl text-sm leading-6 text-text-secondary md:text-base">
                      This workspace is designed for back-and-forth coaching. Use a prompt below, ask a direct
                      question, and keep the thread open while you refine your CV, prepare answers, or plan your
                      next application move.
                    </p>

                    <div className="mt-6 grid gap-2 sm:grid-cols-2">
                      {starterPrompts.map((item) => (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => handlePromptSelect(item.prompt)}
                      className="rounded-2xl border border-border bg-surface px-3 py-3 text-left transition-colors hover:border-primary hover:bg-card-hover"
                        >
<span className="block text-sm font-semibold text-text-primary">{item.title}</span>
<span className="mt-1 block text-xs leading-5 text-text-secondary">{item.prompt}</span>
                        </button>
                      ))}
                    </div>

                    <div className="mt-6 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl bg-surface px-4 py-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-tertiary">
                          1. Choose
                        </p>
                        <p className="mt-1 text-sm text-text-secondary">Pick a task or paste a job description.</p>
                      </div>
                      <div className="rounded-2xl bg-surface px-4 py-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-tertiary">
                          2. Refine
                        </p>
                        <p className="mt-1 text-sm text-text-secondary">Ask for edits, examples, or alternatives.</p>
                      </div>
                      <div className="rounded-2xl bg-surface px-4 py-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-tertiary">
                          3. Ship
                        </p>
                        <p className="mt-1 text-sm text-text-secondary">
                          Use the result in your application workflow.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleSend} className="border-t border-border bg-surface px-4 pb-4 pt-3 md:px-6">
              {error ? <p className="mb-2 text-xs text-danger">{error}</p> : null}

              {!hasQuota ? (
                <button
                  type="button"
                  onClick={() => setShowUpgradeModal(true)}
                  className="mb-3 w-full rounded-2xl border border-warning-muted bg-warning-muted px-3 py-2 text-left text-xs text-text-secondary transition-colors hover:bg-warning-muted"
                >
                  <span className="block font-medium text-text-primary">Chat paused cycle</span>
                  <span className="mt-0.5 block">Upgrade to keep coach available.</span>
                </button>
              ) : null}

<div className="rounded-[28px] border border-border bg-surface p-3 shadow-card">
                <div className="flex items-end gap-3">
                  <textarea
                    ref={textareaRef}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Ask about your next application move..."
                    rows={1}
        className="min-h-[42px] flex-1 resize-none bg-transparent text-base leading-6 text-text-primary placeholder:text-text-tertiary focus:outline-none"
                    disabled={sending || !hasQuota}
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim() || !hasQuota}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Send"
                  >
                    <SendIcon className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {starterPrompts.slice(0, 3).map((item) => (
                    <ComposerPromptButton
                      key={item.title}
                      label={item.title}
                      onClick={() => handlePromptSelect(item.prompt)}
                    />
                  ))}
                </div>
              </div>

<p className="mt-3 text-center text-xs text-text-tertiary">
                AI can make mistakes. Double-check job details before acting.
              </p>
            </form>
          </div>
        </section>
      </div>
    </div>
  );

  if (mode === 'page') {
    return (
      <motion.div
        className="h-full px-2 py-2 md:px-0 md:py-0"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 16, scale: 0.985 }}
        animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
      >
        {pageShell}
      </motion.div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 pointer-events-none">
      {visible ? (
        <>
          <button
            type="button"
            aria-label="Close chat overlay"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/20 pointer-events-auto md:hidden"
          />
          <div className="pointer-events-auto fixed inset-0 flex items-stretch justify-end p-0 md:p-4">
            {showUpgradeModal ? (
              <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[2px]">
<div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-2xl">
<p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">
                    Chat limit reached
                  </p>
<h2 className="mt-2 text-lg font-semibold text-text-primary">Upgrade to keep coaching</h2>
<p className="mt-2 text-sm leading-6 text-text-secondary">
                    You used this month&apos;s chat allowance. Upgrade to keep asking career questions and keep
                    saved threads.
                  </p>
                  <div className="mt-4 flex items-center gap-3">
                    <Link
                      href="/settings/billing"
className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
                    >
                      View plans
                    </Link>
                    <button
                      type="button"
                      onClick={() => setShowUpgradeModal(false)}
className="inline-flex items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-card-hover"
                    >
                      Not now
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="h-full w-full md:h-full md:w-auto">{pageShell}</div>
          </div>
        </>
      ) : (
        <div className="pointer-events-auto absolute bottom-24 right-4">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="group inline-flex h-14 w-14 items-center justify-center rounded-full bg-gradient-accent text-white shadow-floating transition-transform duration-200 hover:scale-105"
            aria-label="Open career coach"
          >
            <CareerChatIcon className="h-7 w-7 transition-transform duration-200 group-hover:-rotate-3" />
          </button>
        </div>
      )}
    </div>
  );
}
