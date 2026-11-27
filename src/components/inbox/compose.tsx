"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import LinkExtension from "@tiptap/extension-link";
import { Bold, Italic, Link2, List, ListOrdered, Loader2, Paperclip, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ComposeInit {
  draftId?: string;
  to?: string;
  cc?: string;
  subject?: string;
  html?: string;
  inReplyToMessageId?: string;
  quoteHtml?: string;
}

interface AttachmentDraft { filename: string; contentType: string; contentBase64: string; size: number }

const OUTBOX_KEY = "mailsuite.outbox";

export function queueOffline(payload: unknown) {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    list.push(payload);
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
  } catch { /* storage full/blocked */ }
}

export async function flushOutbox(): Promise<number> {
  let sent = 0;
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (!raw) return 0;
    const list = JSON.parse(raw) as unknown[];
    const remaining: unknown[] = [];
    for (const item of list) {
      try {
        const res = await fetch("/api/send", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item),
        });
        if (res.ok) sent++;
        else remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(remaining));
    return sent;
  } catch {
    return 0;
  }
}

export function ComposeEditor({
  mailboxId, mailboxAddress, signatureHtml, undoSeconds, init, onClose, onSent,
}: {
  mailboxId: string;
  mailboxAddress: string;
  signatureHtml?: string | null;
  undoSeconds: number;
  init: ComposeInit;
  onClose: () => void;
  onSent: () => void;
}) {
  const [to, setTo] = useState(init.to ?? "");
  const [cc, setCc] = useState(init.cc ?? "");
  const [showCc, setShowCc] = useState(Boolean(init.cc));
  const [subject, setSubject] = useState(init.subject ?? "");
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [sending, setSending] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(init.draftId ?? null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: [StarterKit, LinkExtension.configure({ openOnClick: false })],
    content: init.html ?? (init.quoteHtml ? `<p></p>${init.quoteHtml}` : ""),
    editorProps: { attributes: { class: "prose prose-sm dark:prose-invert max-w-none min-h-[180px] px-3 py-2 focus:outline-none" } },
  });

  const ensureDraft = useCallback(async (): Promise<string | null> => {
    if (draftId) return draftId;
    try {
      const res = await fetch("/api/drafts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mailboxId, subject, inReplyToMessageId: init.inReplyToMessageId }),
      });
      const data = (await res.json()) as { draft?: { id: string } };
      if (data.draft) { setDraftId(data.draft.id); return data.draft.id; }
    } catch { /* offline: draft stays local */ }
    return null;
  }, [draftId, mailboxId, subject, init.inReplyToMessageId]);

  const autosave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const id = await ensureDraft();
      if (!id || !editor) return;
      await fetch(`/api/messages/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to, cc, subject, bodyHtml: editor.getHTML(), bodyText: editor.getText(),
        }),
      }).catch(() => undefined);
      setSavedAt(Date.now());
    }, 900);
  }, [ensureDraft, editor, to, cc, subject]);

  useEffect(() => {
    if (!editor) return;
    const handler = () => autosave();
    editor.on("update", handler);
    return () => { editor.off("update", handler); };
  }, [editor, autosave]);

  useEffect(() => { autosave(); }, [to, cc, subject, autosave]);

  async function pickFiles(files: FileList | null) {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} is over 10 MB`); continue; }
      const buf = await file.arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      setAttachments((a) => [...a, { filename: file.name, contentType: file.type || "application/octet-stream", contentBase64: btoa(bin), size: file.size }]);
    }
  }

  function buildPayload() {
    const split = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
    return {
      mailboxId,
      draftId: draftId ?? undefined,
      to: split(to), cc: split(cc), subject,
      html: editor?.getHTML() ?? "",
      text: editor?.getText() ?? "",
      inReplyToMessageId: init.inReplyToMessageId,
      attachments,
    };
  }

  function send() {
    if (!to.trim()) { toast.error("Add at least one recipient"); return; }
    const payload = buildPayload();
    if (!navigator.onLine) {
      queueOffline(payload);
      toast.success("You are offline — email queued", { description: "It will send automatically when you reconnect." });
      onClose();
      return;
    }
    setSending(true);
    let undone = false;
    const timer = setTimeout(async () => {
      if (undone) return;
      try {
        const res = await fetch("/api/send", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { message?: { sendStatus?: string; sendError?: string }; error?: string };
        if (!res.ok) throw new Error(data.error ?? "Send failed");
        if (data.message?.sendStatus === "failed") {
          toast.error("Delivery failed", { description: data.message.sendError ?? "The provider rejected the email. It is saved in your outbox." });
        } else {
          toast.success("Email sent");
        }
        onSent();
        onClose();
      } catch (e) {
        queueOffline(payload);
        toast.error("Send failed — queued to retry", { description: e instanceof Error ? e.message : undefined });
        onClose();
      } finally {
        setSending(false);
      }
    }, Math.max(0, undoSeconds) * 1000);
    toast.success(undoSeconds > 0 ? `Sending… undo within ${undoSeconds}s` : "Sending…", {
      duration: Math.max(1200, undoSeconds * 1000),
      action: undoSeconds > 0 ? {
        label: "Undo",
        onClick: () => { undone = true; clearTimeout(timer); setSending(false); toast.info("Send cancelled — draft kept"); },
      } : undefined,
    });
    if (undoSeconds === 0) return;
    // Keep the compose open during the undo window so Undo feels instant.
    setTimeout(() => { if (!undone) onClose(); }, Math.min(400, undoSeconds * 1000));
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <p className="text-sm font-medium">New message <span className="font-normal text-muted-foreground">from {mailboxAddress}</span></p>
        <div className="flex items-center gap-2">
          {savedAt && <span className="text-xs text-muted-foreground ms-fade-in">Draft saved</span>}
          <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close compose"><X className="h-4 w-4" /></Button>
        </div>
      </div>
      <div className="space-y-0 overflow-y-auto">
        <div className="flex items-center gap-2 border-b px-3">
          <span className="w-10 text-xs text-muted-foreground">To</span>
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com, …" className="border-0 shadow-none focus-visible:ring-0" />
          {!showCc && <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowCc(true)}>Cc</button>}
        </div>
        {showCc && (
          <div className="flex items-center gap-2 border-b px-3 ms-fade-in">
            <span className="w-10 text-xs text-muted-foreground">Cc</span>
            <Input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="cc@example.com" className="border-0 shadow-none focus-visible:ring-0" />
          </div>
        )}
        <div className="flex items-center gap-2 border-b px-3">
          <span className="w-10 text-xs text-muted-foreground">Subject</span>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="border-0 font-medium shadow-none focus-visible:ring-0" />
        </div>
        <div className="flex items-center gap-1 border-b px-2 py-1">
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => editor?.chain().focus().toggleBold().run()} aria-label="Bold"><Bold className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => editor?.chain().focus().toggleItalic().run()} aria-label="Italic"><Italic className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => editor?.chain().focus().toggleBulletList().run()} aria-label="Bullet list"><List className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => editor?.chain().focus().toggleOrderedList().run()} aria-label="Numbered list"><ListOrdered className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Insert link" onClick={() => {
            const url = window.prompt("Link URL");
            if (url) editor?.chain().focus().setLink({ href: url }).run();
          }}><Link2 className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => fileRef.current?.click()} aria-label="Attach file"><Paperclip className="h-3.5 w-3.5" /></Button>
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => pickFiles(e.target.files)} />
          {signatureHtml && (
            <button type="button" className="ml-auto text-xs text-muted-foreground hover:text-foreground" onClick={() => editor?.chain().focus().insertContent(`<div>${signatureHtml}</div>`).run()}>
              Insert signature
            </button>
          )}
        </div>
        <EditorContent editor={editor} className={cn("min-h-[180px]")} />
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 py-2">
            {attachments.map((a, i) => (
              <span key={i} className="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs ms-pop">
                <Paperclip className="h-3 w-3" /> {a.filename} ({Math.max(1, Math.round(a.size / 1024))} KB)
                <button type="button" aria-label={`Remove ${a.filename}`} onClick={() => setAttachments((x) => x.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="mt-auto flex items-center gap-2 border-t px-3 py-2.5">
        <Button onClick={send} disabled={sending} className="ms-press">
          {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          Send
        </Button>
        <span className="text-xs text-muted-foreground">Drafts save automatically.</span>
      </div>
    </div>
  );
}
