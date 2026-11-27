"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive, ArrowLeft, CornerUpLeft, CornerUpRight, Download, Inbox as InboxIcon, MailOpen,
  Paperclip, PenSquare, Search, Send as SendIcon, ShieldAlert, Star, Tag, Trash2, Users,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ComposeEditor, flushOutbox, type ComposeInit } from "./compose";

interface MailboxInfo {
  id: string; address: string; displayName: string | null; access: string; isShared: boolean;
  unread: number; counters: Record<string, number>; signatureHtml: string | null;
  members: { userId: string; name: string; access: string }[];
}
interface ThreadRow {
  threadId: string; subject: string | null; snippet: string | null; lastAt: number;
  unreadCount: number; messageCount: number; isStarred: boolean; participants: string[];
  hasAttachments: boolean; labels: { id: string; name: string; colour: string }[];
  assignedTo: string | null; deliveryStatus: string | null;
}
interface MessageRow {
  id: string; threadId: string; folder: string; direction: string; fromName: string | null;
  fromAddress: string; to: { name?: string; address: string }[]; cc: { address: string }[];
  subject: string | null; bodyText: string | null; bodyHtml: string | null; isRead: boolean;
  isStarred: boolean; receivedAt: number; deliveryStatus: string | null; sendStatus: string | null;
  sendError: string | null; attachments: { id: string; filename: string; content_type: string; size_bytes: number }[];
}

const FOLDERS = [
  { id: "inbox", label: "Inbox", icon: InboxIcon },
  { id: "starred", label: "Starred", icon: Star },
  { id: "sent", label: "Sent", icon: SendIcon },
  { id: "drafts", label: "Drafts", icon: PenSquare },
  { id: "spam", label: "Spam", icon: ShieldAlert },
  { id: "archive", label: "Archive", icon: Archive },
  { id: "trash", label: "Trash", icon: Trash2 },
];

function timeLabel(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function blockImages(html: string): string {
  return html.replace(/<img([^>]*?)src="(https?:[^"]+)"/gi, '<img$1data-blocked-src="$2" alt="[image blocked]"');
}
function unblockImages(html: string): string {
  return html.replace(/data-blocked-src=/gi, "src=");
}

function InboxInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [mailboxes, setMailboxes] = useState<MailboxInfo[]>([]);
  const [mailboxId, setMailboxId] = useState<string | null>(null);
  const [folder, setFolder] = useState("inbox");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [selectedThread, setSelectedThread] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<MessageRow[] | null>(null);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [labels, setLabels] = useState<{ id: string; name: string; colour: string; count: number }[]>([]);
  const [viewers, setViewers] = useState<{ userId: string; name: string; self: boolean }[]>([]);
  const [showImages, setShowImages] = useState(false);
  const [undoSeconds, setUndoSeconds] = useState(5);
  const listRef = useRef<HTMLDivElement>(null);

  const mailbox = useMemo(() => mailboxes.find((m) => m.id === mailboxId) ?? null, [mailboxes, mailboxId]);

  const loadMailboxes = useCallback(async () => {
    const res = await fetch("/api/mailboxes");
    if (!res.ok) return;
    const data = (await res.json()) as { mailboxes: MailboxInfo[] };
    setMailboxes(data.mailboxes);
    setMailboxId((cur) => cur ?? data.mailboxes[0]?.id ?? null);
  }, []);

  const loadThreads = useCallback(async () => {
    if (!mailboxId) return;
    setLoadingThreads(true);
    try {
      const res = await fetch(`/api/threads?mailboxId=${mailboxId}&folder=${encodeURIComponent(folder)}`);
      const data = (await res.json()) as { threads: ThreadRow[] };
      setThreads(data.threads ?? []);
    } finally {
      setLoadingThreads(false);
    }
  }, [mailboxId, folder]);

  const loadLabels = useCallback(async () => {
    if (!mailboxId) return;
    const res = await fetch(`/api/labels?mailboxId=${mailboxId}`);
    const data = (await res.json()) as { labels: typeof labels };
    setLabels(data.labels ?? []);
  }, [mailboxId]);

  useEffect(() => { void loadMailboxes(); }, [loadMailboxes]);
  useEffect(() => { void loadThreads(); void loadLabels(); }, [loadThreads, loadLabels]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then((d) => {
      const s = (d as { undoSendSeconds?: number } | null)?.undoSendSeconds;
      if (s !== undefined) setUndoSeconds(s);
    }).catch(() => undefined);
    const onOnline = async () => {
      const sent = await flushOutbox();
      if (sent > 0) toast.success(`${sent} queued email${sent > 1 ? "s" : ""} sent`);
    };
    window.addEventListener("mailsuite:online", onOnline);
    return () => window.removeEventListener("mailsuite:online", onOnline);
  }, []);

  useEffect(() => {
    if (params.get("compose") === "1") {
      setCompose({});
      setComposeOpen(true);
      router.replace("/app/inbox");
    }
    const t = params.get("thread");
    if (t) setSelectedThread(t);
  }, [params, router]);

  const openThread = useCallback(async (threadId: string) => {
    if (!mailboxId) return;
    setSelectedThread(threadId);
    setShowImages(false);
    setLoadingMessages(true);
    try {
      const res = await fetch(`/api/messages?mailboxId=${mailboxId}&threadId=${threadId}&markRead=1`);
      const data = (await res.json()) as { messages: MessageRow[] };
      setMessages(data.messages ?? []);
      setThreads((prev) => prev.map((t) => (t.threadId === threadId ? { ...t, unreadCount: 0 } : t)));
      void loadMailboxes();
    } finally {
      setLoadingMessages(false);
    }
  }, [mailboxId, loadMailboxes]);

  // Presence heartbeat for shared mailboxes.
  useEffect(() => {
    if (!selectedThread || !mailbox?.isShared) { setViewers([]); return; }
    let stop = false;
    const beat = async () => {
      const res = await fetch("/api/presence", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ threadId: selectedThread }),
      }).catch(() => null);
      if (res?.ok && !stop) {
        const data = (await res.json()) as { viewers: typeof viewers };
        setViewers(data.viewers);
      }
    };
    void beat();
    const t = setInterval(beat, 25_000);
    return () => { stop = true; clearInterval(t); };
  }, [selectedThread, mailbox?.isShared]);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!mailboxId || !query.trim()) { setSearchResults(null); return; }
    const res = await fetch(`/api/search?mailboxId=${mailboxId}&q=${encodeURIComponent(query)}`);
    const data = (await res.json()) as { results: MessageRow[] };
    setSearchResults(data.results ?? []);
  }

  async function patchMessage(id: string, patch: Record<string, unknown>, undoPatch?: Record<string, unknown>) {
    // Optimistic update.
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } as MessageRow : m)));
    const res = await fetch(`/api/messages/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error("Action failed");
      void loadThreads();
      return;
    }
    if (undoPatch) {
      toast.success("Done", {
        action: {
          label: "Undo",
          onClick: () => {
            void fetch(`/api/messages/${id}`, {
              method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(undoPatch),
            }).then(() => { void loadThreads(); if (selectedThread) void openThread(selectedThread); });
          },
        },
      });
    }
    void loadThreads();
    void loadMailboxes();
  }

  async function moveThread(folderTarget: string) {
    const first = messages[0];
    if (!first) return;
    const prevFolder = first.folder;
    setSelectedThread(null);
    setMessages([]);
    for (const m of messages) {
      await fetch(`/api/messages/${m.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder: folderTarget }),
      }).catch(() => undefined);
    }
    toast.success(folderTarget === "archive" ? "Archived" : folderTarget === "trash" ? "Moved to trash" : "Moved", {
      action: {
        label: "Undo",
        onClick: () => {
          void Promise.all(messages.map((m) => fetch(`/api/messages/${m.id}`, {
            method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder: prevFolder }),
          }))).then(() => void loadThreads());
        },
      },
    });
    void loadThreads();
    void loadMailboxes();
  }

  function startCompose(init: ComposeInit) {
    setCompose(init);
    setComposeOpen(true);
  }

  function reply(kind: "reply" | "all" | "forward", msg: MessageRow) {
    const subjectPrefix = kind === "forward" ? "Fwd: " : "Re: ";
    const subject = msg.subject?.startsWith(subjectPrefix.trim()) ? msg.subject : `${subjectPrefix}${msg.subject ?? ""}`;
    const to = kind === "reply" ? msg.fromAddress : kind === "all"
      ? [msg.fromAddress, ...msg.to.map((t) => t.address).filter((a) => a !== mailbox?.address)].join(", ")
      : "";
    const quote = msg.bodyHtml
      ? `<blockquote style="border-left:2px solid #ccc;margin:8px 0;padding-left:12px">${msg.bodyHtml}</blockquote>`
      : undefined;
    startCompose({
      to, subject, inReplyToMessageId: kind === "forward" ? undefined : msg.id,
      quoteHtml: kind === "forward" ? quote : undefined,
      html: kind === "reply" || kind === "all" ? undefined : undefined,
    });
  }

  const folderCounts = mailbox?.counters ?? {};
  const countFor = (id: string) => {
    if (id === "inbox") return folderCounts.inboxUnread ?? 0;
    if (id === "drafts") return folderCounts.draftsTotal ?? 0;
    if (id === "spam") return folderCounts.spamTotal ?? 0;
    return 0;
  };

  const threadList = (
    <div className="flex h-full flex-col">
      <div className="border-b p-2.5">
        <form onSubmit={search} className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search mail (from:, subject:, has:attachment)" className="pl-8" />
        </form>
      </div>
      <ScrollArea className="flex-1" ref={listRef as never}>
        {searchResults ? (
          <div>
            <p className="flex items-center justify-between px-3 py-2 text-xs text-muted-foreground">
              {searchResults.length} result{searchResults.length === 1 ? "" : "s"}
              <button className="underline" onClick={() => setSearchResults(null)}>Clear search</button>
            </p>
            {searchResults.map((m) => (
              <button key={m.id} onClick={() => void openThread(m.threadId)}
                className="block w-full border-b px-3 py-2.5 text-left transition-colors duration-[140ms] hover:bg-accent/60">
                <p className="truncate text-sm font-medium">{m.fromName || m.fromAddress}</p>
                <p className="truncate text-sm">{m.subject ?? "(no subject)"}</p>
                <p className="truncate text-xs text-muted-foreground">{m.bodyText?.slice(0, 90)}</p>
              </button>
            ))}
          </div>
        ) : loadingThreads ? (
          <div className="space-y-3 p-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="space-y-1.5"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-5/6" /></div>
            ))}
          </div>
        ) : threads.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
            <InboxIcon className="h-8 w-8 text-muted-foreground/50" />
            <p className="text-sm font-medium">
              {folder === "inbox" ? "Inbox zero" : folder === "spam" ? "No spam. The filters are doing their job." : `Nothing in ${folder}`}
            </p>
            <p className="text-xs text-muted-foreground">
              {folder === "inbox" ? "New mail will appear here. Booking confirmations and delivery notices land here too." : "Messages you move here will show up."}
            </p>
          </div>
        ) : (
          threads.map((t, i) => (
            <button key={t.threadId} onClick={() => void openThread(t.threadId)}
              className={cn(
                "ms-fade-in group relative block w-full border-b px-3 py-2.5 text-left transition-all duration-[140ms] hover:bg-accent/60 active:scale-[0.995]",
                selectedThread === t.threadId && "bg-accent",
              )}
              style={{ animationDelay: `${Math.min(i, 6) * 24}ms` }}>
              <span className="flex items-center gap-2">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", t.unreadCount > 0 ? "bg-primary" : "bg-transparent")} />
                <span className={cn("min-w-0 flex-1 truncate text-sm", t.unreadCount > 0 ? "font-semibold" : "font-medium")}>
                  {t.participants[0] ?? "Unknown"}
                  {t.messageCount > 1 && <span className="ml-1 text-xs font-normal text-muted-foreground">{t.messageCount}</span>}
                </span>
                {t.hasAttachments && <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                <span className="shrink-0 text-xs text-muted-foreground">{timeLabel(t.lastAt)}</span>
              </span>
              <span className={cn("mt-0.5 block truncate pl-4 text-sm", t.unreadCount > 0 ? "font-medium" : "text-foreground/90")}>
                {t.subject ?? "(no subject)"}
              </span>
              <span className="block truncate pl-4 text-xs text-muted-foreground">{t.snippet}</span>
              {(t.labels.length > 0 || t.deliveryStatus) && (
                <span className="mt-1 flex gap-1 pl-4">
                  {t.labels.map((l) => (
                    <Badge key={l.id} variant="outline" className="h-5 px-1.5 text-[10px]" style={{ borderColor: l.colour, color: l.colour }}>{l.name}</Badge>
                  ))}
                  {t.deliveryStatus && <Badge variant="secondary" className="h-5 px-1.5 text-[10px] capitalize">{t.deliveryStatus}</Badge>}
                </span>
              )}
              {t.isStarred && <Star className="absolute right-3 top-8 h-3.5 w-3.5 fill-amber-400 text-amber-400" />}
            </button>
          ))
        )}
      </ScrollArea>
    </div>
  );

  const readingPane = (
    <div className="flex h-full flex-col">
      {!selectedThread ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <MailOpen className="h-8 w-8 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">Select a conversation to read it.</p>
        </div>
      ) : loadingMessages ? (
        <div className="space-y-4 p-5">
          <Skeleton className="h-6 w-1/2" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-2/3" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
            <Button size="sm" variant="ghost" className="md:hidden" onClick={() => setSelectedThread(null)}><ArrowLeft className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" onClick={() => void moveThread("archive")}><Archive className="mr-1.5 h-4 w-4" />Archive</Button>
            <Button size="sm" variant="ghost" onClick={() => void moveThread("trash")}><Trash2 className="mr-1.5 h-4 w-4" />Trash</Button>
            <Button size="sm" variant="ghost" onClick={() => {
              const first = messages[0];
              if (first) void patchMessage(first.id, { isStarred: !first.isStarred });
            }}><Star className="mr-1.5 h-4 w-4" />Star</Button>
            {labels.length > 0 && messages[0] && (
              <Select onValueChange={(labelId) => {
                void fetch("/api/labels/apply", {
                  method: "POST", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ messageId: messages[0].id, labelId, on: true }),
                }).then(() => { toast.success("Label applied"); void loadThreads(); });
              }}>
                <SelectTrigger className="h-8 w-[130px]"><Tag className="mr-1.5 h-3.5 w-3.5" /><SelectValue placeholder="Label" /></SelectTrigger>
                <SelectContent>{labels.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</SelectContent>
              </Select>
            )}
            {mailbox?.isShared && messages[0] && (
              <Select value={messages[0] && (threads.find((t) => t.threadId === selectedThread)?.assignedTo ?? "none")} onValueChange={(v) => {
                void patchMessage(messages[0].id, { assignedTo: v === "none" ? null : v });
              }}>
                <SelectTrigger className="h-8 w-[150px]"><Users className="mr-1.5 h-3.5 w-3.5" /><SelectValue placeholder="Assign" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {mailbox.members.map((m) => <SelectItem key={m.userId} value={m.userId}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {viewers.filter((v) => !v.self).length > 0 && (
              <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground ms-fade-in">
                <span className="flex -space-x-1.5">
                  {viewers.filter((v) => !v.self).map((v) => (
                    <Avatar key={v.userId} className="h-5 w-5 border"><AvatarFallback className="text-[9px]">{v.name.slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>
                  ))}
                </span>
                viewing now
              </span>
            )}
          </div>
          <ScrollArea className="flex-1">
            <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-5">
              {messages.map((m, i) => (
                <article key={m.id} className={cn("rounded-xl border p-4 ms-fade-in", i === messages.length - 1 ? "bg-card" : "bg-card/60")}
                  style={{ animationDelay: `${Math.min(i, 6) * 24}ms` }}>
                  <header className="flex items-start gap-3">
                    <Avatar className="h-9 w-9">
                      <AvatarFallback>{(m.fromName || m.fromAddress).slice(0, 2).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{m.fromName || m.fromAddress}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {m.fromAddress} → {m.to.map((t) => t.address).join(", ")} · {new Date(m.receivedAt).toLocaleString()}
                      </p>
                    </div>
                    {m.deliveryStatus && <Badge variant="secondary" className="capitalize">{m.deliveryStatus}</Badge>}
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Download original .eml"
                      onClick={() => window.open(`/api/messages/${m.id}/raw`, "_blank")}>
                      <Download className="h-4 w-4" />
                    </Button>
                  </header>
                  {i === 0 && <h2 className="mt-3 text-lg font-semibold leading-snug">{m.subject ?? "(no subject)"}</h2>}
                  {m.sendStatus === "failed" && (
                    <p className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      Send failed: {m.sendError ?? "provider error"} — edit and resend from the Outbox.
                    </p>
                  )}
                  {m.bodyHtml ? (
                    <div className="mt-3">
                      {!showImages && m.bodyHtml.includes("http") && (
                        <button className="mb-2 text-xs text-primary underline" onClick={() => setShowImages(true)}>
                          Remote images are blocked for privacy — show images
                        </button>
                      )}
                      <iframe title={`message-${m.id}`} sandbox="" className="h-[420px] w-full rounded-md border bg-white"
                        srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;font-size:14px;line-height:1.55;color:#111;margin:12px}img{max-width:100%}a{color:#0f766e}blockquote{border-left:2px solid #ddd;margin:8px 0;padding-left:12px;color:#555}</style></head><body>${showImages ? unblockImages(m.bodyHtml) : blockImages(m.bodyHtml)}</body></html>`} />
                    </div>
                  ) : (
                    <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed">{m.bodyText}</pre>
                  )}
                  {m.attachments.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {m.attachments.map((a) => (
                        <a key={a.id} href={`/api/messages/${m.id}/attachment/${a.id}`} download
                          className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs transition-transform duration-[140ms] hover:scale-[1.03] active:scale-[0.97]">
                          <Paperclip className="h-3 w-3" /> {a.filename} ({Math.max(1, Math.round(a.size_bytes / 1024))} KB)
                        </a>
                      ))}
                    </div>
                  )}
                  {i === messages.length - 1 && m.direction === "in" && (
                    <div className="mt-4 flex flex-wrap gap-2 border-t pt-3">
                      <Button size="sm" onClick={() => reply("reply", m)}><CornerUpLeft className="mr-1.5 h-4 w-4" />Reply</Button>
                      <Button size="sm" variant="outline" onClick={() => reply("all", m)}>Reply all</Button>
                      <Button size="sm" variant="outline" onClick={() => reply("forward", m)}><CornerUpRight className="mr-1.5 h-4 w-4" />Forward</Button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  );

  return (
    <div className="flex h-[calc(100vh-57px)] md:h-screen">
      {/* Folder rail */}
      <div className="hidden w-52 shrink-0 flex-col border-r bg-sidebar/50 lg:flex">
        <div className="p-3">
          {mailboxes.length > 1 ? (
            <Select value={mailboxId ?? undefined} onValueChange={setMailboxId}>
              <SelectTrigger><SelectValue placeholder="Mailbox">{mailbox?.address ?? ""}</SelectValue></SelectTrigger>
              <SelectContent>
                {mailboxes.map((m) => <SelectItem key={m.id} value={m.id}>{m.address}{m.isShared ? " (shared)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : (
            <p className="truncate px-1 text-sm font-medium">{mailbox?.address ?? "No mailbox"}</p>
          )}
          <Button className="mt-3 w-full ms-press" onClick={() => startCompose({})}>
            <PenSquare className="mr-2 h-4 w-4" /> Compose
          </Button>
        </div>
        <nav className="space-y-0.5 px-2">
          {FOLDERS.map((f) => (
            <button key={f.id} onClick={() => { setFolder(f.id); setSearchResults(null); }}
              className={cn("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-[140ms]",
                folder === f.id ? "bg-sidebar-accent font-medium" : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground")}>
              <f.icon className="h-4 w-4" /> {f.label}
              {countFor(f.id) > 0 && <span className="ml-auto text-xs font-semibold">{countFor(f.id)}</span>}
            </button>
          ))}
        </nav>
        {labels.length > 0 && (
          <div className="mt-4 px-4">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Labels</p>
            <div className="space-y-1">
              {labels.map((l) => (
                <button key={l.id} onClick={() => { setFolder(`label:${l.id}`); }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: l.colour }} /> {l.name}
                  <span className="ml-auto text-xs">{l.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Panes */}
      <div className="min-w-0 flex-1">
        <div className={cn("h-full", selectedThread && "hidden md:block")}>
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={38} minSize={26} maxSize={55}>
              {threadList}
            </ResizablePanel>
            <ResizableHandle withHandle className="hidden md:flex" />
            <ResizablePanel defaultSize={62} minSize={40}>
              <div className="hidden h-full md:block">{readingPane}</div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
        {/* Mobile reading view */}
        {selectedThread && <div className="h-full md:hidden">{readingPane}</div>}
      </div>

      {/* Mobile compose button */}
      <Button size="icon" className="fixed bottom-20 right-4 z-40 h-12 w-12 rounded-full shadow-lg md:hidden ms-pop"
        onClick={() => startCompose({})} aria-label="Compose">
        <PenSquare className="h-5 w-5" />
      </Button>
      {/* Mobile folder switch */}
      <div className="fixed bottom-16 left-0 right-0 z-30 flex gap-1 overflow-x-auto border-t bg-background px-2 py-1.5 md:hidden">
        {FOLDERS.map((f) => (
          <Button key={f.id} size="sm" variant={folder === f.id ? "secondary" : "ghost"} onClick={() => setFolder(f.id)} className="shrink-0">
            <f.icon className="mr-1 h-3.5 w-3.5" />{f.label}
          </Button>
        ))}
      </div>

      <Sheet open={composeOpen} onOpenChange={setComposeOpen}>
        <SheetContent side="right" className="w-full p-0 sm:max-w-xl">
          {compose && mailbox && (
            <ComposeEditor
              mailboxId={mailbox.id}
              mailboxAddress={mailbox.address}
              signatureHtml={mailbox.signatureHtml}
              undoSeconds={undoSeconds}
              init={compose}
              onClose={() => setComposeOpen(false)}
              onSent={() => { void loadThreads(); void loadMailboxes(); }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default function InboxApp() {
  return (
    <Suspense>
      <InboxInner />
    </Suspense>
  );
}
