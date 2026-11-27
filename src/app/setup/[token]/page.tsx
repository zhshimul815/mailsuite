"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Check, ChevronRight, CircleAlert, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const STEPS = [
  { id: "owner", label: "Owner account" },
  { id: "cloudflare", label: "Connect Cloudflare" },
  { id: "domain", label: "Add domain" },
  { id: "routing", label: "Email Routing + DNS" },
  { id: "provider", label: "Sending provider" },
  { id: "mailbox", label: "First mailbox" },
  { id: "branding", label: "Branding" },
  { id: "done", label: "Done" },
] as const;

type StepId = (typeof STEPS)[number]["id"];

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export default function SetupWizardPage() {
  const params = useParams<{ token: string }>();
  const token = decodeURIComponent(params.token);
  const router = useRouter();
  const [step, setStep] = useState<StepId>("owner");
  const [state, setState] = useState<"loading" | "invalid" | "complete" | "ready">("loading");
  const [busy, setBusy] = useState(false);

  // Owner
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // Cloudflare
  const [cfToken, setCfToken] = useState("");
  const [capabilities, setCapabilities] = useState<Record<string, boolean> | null>(null);
  const [zones, setZones] = useState<{ id: string; name: string }[]>([]);
  // Domain
  const [domainName, setDomainName] = useState("");
  const [domainId, setDomainId] = useState<string | null>(null);
  // Routing
  const [catchAll, setCatchAll] = useState(false);
  const [routingResults, setRoutingResults] = useState<{ step: string; ok: boolean; detail: string }[] | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  // Provider
  const [provider, setProvider] = useState("resend");
  const [providerConfig, setProviderConfig] = useState<Record<string, string>>({ region: "us-east-1" });
  const [testRecipient, setTestRecipient] = useState("");
  const [testResult, setTestResult] = useState<{ sent: boolean; error?: string } | null>(null);
  // Mailbox
  const [localPart, setLocalPart] = useState("hello");
  const [mailboxDone, setMailboxDone] = useState<string | null>(null);
  // Branding
  const [appName, setAppName] = useState("MailSuite");
  const [colour, setColour] = useState("#0f766e");
  const [tagline, setTagline] = useState("");

  useEffect(() => {
    api<{ setupComplete: boolean; tokenValid: boolean }>(`/api/setup/status?token=${encodeURIComponent(token)}`)
      .then((s) => {
        if (s.setupComplete) setState("complete");
        else if (!s.tokenValid) setState("invalid");
        else setState("ready");
      })
      .catch(() => setState("invalid"));
  }, [token]);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }, []);

  const stepIndex = STEPS.findIndex((s) => s.id === step);

  if (state === "loading") {
    return <main className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></main>;
  }
  if (state === "invalid") {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <Card className="w-full max-w-sm">
          <CardHeader className="text-center">
            <Lock className="mx-auto h-8 w-8 text-muted-foreground" />
            <CardTitle>Setup locked</CardTitle>
            <CardDescription>This setup link is invalid, or setup already finished. The token path stops working once setup completes.</CardDescription>
          </CardHeader>
          <CardContent><Button className="w-full" onClick={() => router.push("/login")}>Go to sign in</Button></CardContent>
        </Card>
      </main>
    );
  }
  if (state === "complete") {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <Card className="w-full max-w-sm">
          <CardHeader className="text-center">
            <Check className="mx-auto h-8 w-8 text-emerald-600" />
            <CardTitle>Setup already complete</CardTitle>
            <CardDescription>Sign in with the owner account to manage this instance.</CardDescription>
          </CardHeader>
          <CardContent><Button className="w-full" onClick={() => router.push("/login")}>Go to sign in</Button></CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-4 py-8 sm:px-6">
      <div className="mb-8 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="" className="h-10 w-10" />
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Set up {appName}</h1>
          <p className="text-sm text-muted-foreground">State is saved at every step. Leave and come back any time.</p>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[220px_1fr]">
        <ol className="space-y-1">
          {STEPS.map((s, i) => (
            <li key={s.id} className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-[140ms]",
              i === stepIndex && "bg-accent font-medium",
              i < stepIndex && "text-muted-foreground",
            )}>
              <span className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs",
                i < stepIndex && "border-emerald-600 bg-emerald-600 text-white",
                i === stepIndex && "border-primary",
              )}>
                {i < stepIndex ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              {s.label}
            </li>
          ))}
        </ol>

        <Card key={step} className="ms-fade-in">
          {step === "owner" && (
            <>
              <CardHeader><CardTitle>Owner account</CardTitle><CardDescription>The first account. Role: owner. Sign-in is passwordless (email code).</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2"><Label>Your name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" /></div>
                <div className="space-y-2"><Label>Email</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></div>
                <Button disabled={busy || !name || !email} onClick={() => run(async () => {
                  await api("/api/setup/owner", { token, name, email });
                  toast.success("Owner account created");
                  setStep("cloudflare");
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create owner account <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "cloudflare" && (
            <>
              <CardHeader><CardTitle>Connect Cloudflare</CardTitle><CardDescription>
                Create an API token at dash.cloudflare.com → My Profile → API Tokens with these scopes: Account · Email Routing Addresses (Edit), Account · Workers Scripts (Read), Zone · Zone (Read), Zone · DNS (Edit), Zone · Email Routing Rules (Edit). Account tokens do not work — the token must be able to read the account&apos;s zones.
              </CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2"><Label>Cloudflare API token</Label><Input type="password" value={cfToken} onChange={(e) => setCfToken(e.target.value)} placeholder="Paste token" autoComplete="off" /></div>
                {capabilities && (
                  <ul className="space-y-1.5 text-sm">
                    {Object.entries(capabilities).map(([k, v]) => (
                      <li key={k} className="flex items-center gap-2">
                        {v ? <Check className="h-4 w-4 text-emerald-600" /> : <CircleAlert className="h-4 w-4 text-amber-600" />}
                        <span className="capitalize">{k.replace(/([A-Z])/g, " $1")}</span>
                        <span className="text-muted-foreground">{v ? "OK" : "Missing — check token scopes"}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <Button disabled={busy || !cfToken} onClick={() => run(async () => {
                  const res = await api<{ capabilities: Record<string, boolean> }>("/api/setup/cf", { token, apiToken: cfToken });
                  setCapabilities(res.capabilities);
                  const z = await api<{ zones: { id: string; name: string }[] }>(`/api/setup/cf?token=${encodeURIComponent(token)}`);
                  setZones(z.zones);
                  toast.success("Cloudflare connected");
                  setStep("domain");
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Verify and connect <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "domain" && (
            <>
              <CardHeader><CardTitle>Add domain</CardTitle><CardDescription>The domain must already be a zone in the connected Cloudflare account.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                {zones.length > 0 && (
                  <div className="space-y-2">
                    <Label>Zones in this account</Label>
                    <div className="flex flex-wrap gap-2">
                      {zones.map((z) => (
                        <Button key={z.id} type="button" size="sm" variant={domainName === z.name ? "default" : "outline"} onClick={() => setDomainName(z.name)}>{z.name}</Button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-2"><Label>Domain</Label><Input value={domainName} onChange={(e) => setDomainName(e.target.value)} placeholder="example.com" /></div>
                <Button disabled={busy || !domainName} onClick={() => run(async () => {
                  const res = await api<{ domain: { id: string } }>("/api/setup/domain", { token, domain: domainName });
                  setDomainId(res.domain.id);
                  toast.success("Domain added");
                  setStep("routing");
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Add domain <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "routing" && (
            <>
              <CardHeader><CardTitle>Email Routing + DNS</CardTitle><CardDescription>
                One click: enables Email Routing, writes MX (route1/2/3.mx.cloudflare.net), SPF (include:_spf.mx.cloudflare.net) and a starter DMARC record, and routes addresses to the <code>mailsuite-email</code> Worker.
              </CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <label className="flex items-center justify-between gap-4 rounded-lg border p-3">
                  <span className="text-sm"><strong>Catch-all</strong><br /><span className="text-muted-foreground">Unknown addresses go to the first mailbox instead of being rejected.</span></span>
                  <Switch checked={catchAll} onCheckedChange={setCatchAll} />
                </label>
                {needsConfirm && (
                  <p className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                    <CircleAlert className="h-4 w-4 shrink-0" /> This domain already receives mail elsewhere. Applying replaces its MX records.
                  </p>
                )}
                {routingResults && (
                  <ul className="space-y-1.5 text-sm">
                    {routingResults.map((r, i) => (
                      <li key={i} className="ms-fade-in flex items-start gap-2" style={{ animationDelay: `${i * 40}ms` }}>
                        {r.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                        <span><strong>{r.step}:</strong> <span className="text-muted-foreground">{r.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-2">
                  <Button disabled={busy || !domainId} onClick={() => run(async () => {
                    const res = await api<{ ok: boolean; needsConfirm?: boolean; results: typeof routingResults }>("/api/setup/routing", {
                      token, domainId, catchAll: catchAll ? "owner" : "off", confirmReplaceMx: needsConfirm,
                    });
                    setRoutingResults(res.results);
                    if (res.needsConfirm) { setNeedsConfirm(true); return; }
                    if (res.ok) { toast.success("Routing and DNS applied"); setStep("provider"); }
                  })}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {needsConfirm ? "Replace MX and apply" : routingResults ? "Continue" : "Apply routing + DNS"}
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                  {routingResults && !needsConfirm && (
                    <Button variant="ghost" onClick={() => setStep("provider")}>Skip to provider</Button>
                  )}
                </div>
              </CardContent>
            </>
          )}

          {step === "provider" && (
            <>
              <CardHeader><CardTitle>Sending provider</CardTitle><CardDescription>Keys are stored AES-GCM encrypted. Sending is per domain; you can add more providers later in Admin.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Provider</Label>
                  <Select value={provider} onValueChange={(v) => { setProvider(v ?? "resend"); setTestResult(null); }}>
                    <SelectTrigger><SelectValue>{{ resend: "Resend", ses: "Amazon SES", cloudflare: "Cloudflare Email Sending (Workers Paid, beta)" }[provider] ?? provider}</SelectValue></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="resend">Resend</SelectItem>
                      <SelectItem value="ses">Amazon SES</SelectItem>
                      <SelectItem value="cloudflare">Cloudflare Email Sending (Workers Paid, beta)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {provider === "resend" && (
                  <div className="space-y-2"><Label>Resend API key</Label><Input type="password" value={providerConfig.apiKey ?? ""} onChange={(e) => setProviderConfig({ apiKey: e.target.value })} placeholder="re_…" autoComplete="off" /></div>
                )}
                {provider === "ses" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2"><Label>Access key ID</Label><Input value={providerConfig.accessKeyId ?? ""} onChange={(e) => setProviderConfig({ ...providerConfig, accessKeyId: e.target.value })} autoComplete="off" /></div>
                    <div className="space-y-2"><Label>Secret access key</Label><Input type="password" value={providerConfig.secretAccessKey ?? ""} onChange={(e) => setProviderConfig({ ...providerConfig, secretAccessKey: e.target.value })} autoComplete="off" /></div>
                    <div className="space-y-2"><Label>Region</Label><Input value={providerConfig.region ?? "us-east-1"} onChange={(e) => setProviderConfig({ ...providerConfig, region: e.target.value })} /></div>
                    <div className="space-y-2"><Label>MAIL FROM subdomain (optional)</Label><Input value={providerConfig.mailFromDomain ?? ""} onChange={(e) => setProviderConfig({ ...providerConfig, mailFromDomain: e.target.value })} placeholder="mail.example.com" /></div>
                  </div>
                )}
                {provider === "cloudflare" && (
                  <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
                    Uses the <code>send_email</code> binding of this Worker. No API key. Requires Workers Paid and the binding enabled in wrangler.toml. Destination addresses may need verification (beta).
                  </p>
                )}
                <div className="space-y-2"><Label>Send a test email to</Label><Input type="email" value={testRecipient} onChange={(e) => setTestRecipient(e.target.value)} placeholder="you@example.com" /></div>
                {testResult && (
                  <p className={cn("flex gap-2 rounded-lg p-3 text-sm", testResult.sent ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-destructive/10 text-destructive")}>
                    {testResult.sent ? <Check className="h-4 w-4 shrink-0" /> : <CircleAlert className="h-4 w-4 shrink-0" />}
                    {testResult.sent ? "Test email sent. Check the inbox (and spam folder)." : `Test send failed: ${testResult.error}`}
                  </p>
                )}
                <Button disabled={busy || !domainId} onClick={() => run(async () => {
                  const res = await api<{ test: typeof testResult }>("/api/setup/provider", {
                    token, domainId, provider, config: providerConfig, testRecipient: testRecipient || undefined,
                  });
                  setTestResult(res.test);
                  if (!testRecipient || res.test?.sent) { toast.success("Provider saved"); setStep("mailbox"); }
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save provider{testRecipient ? " + send test" : ""} <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "mailbox" && (
            <>
              <CardHeader><CardTitle>First mailbox</CardTitle><CardDescription>Creates the mailbox, assigns it to you, and adds its Email Routing address rule.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Mailbox name</Label>
                  <div className="flex items-center gap-2">
                    <Input value={localPart} onChange={(e) => setLocalPart(e.target.value)} placeholder="hello" />
                    <span className="text-sm text-muted-foreground">@{domainName}</span>
                  </div>
                </div>
                {mailboxDone && <p className="flex gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" /> {mailboxDone} is live.</p>}
                <Button disabled={busy || !domainId || !localPart} onClick={() => run(async () => {
                  const res = await api<{ mailbox: { address: string } }>("/api/setup/mailbox", { token, domainId, localPart });
                  setMailboxDone(res.mailbox.address);
                  toast.success("Mailbox created");
                  setStep("branding");
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create mailbox <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "branding" && (
            <>
              <CardHeader><CardTitle>Branding</CardTitle><CardDescription>Shown on the landing page, booking pages, emails and the PWA. Everything stays editable in Admin → Settings.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2"><Label>App name</Label><Input value={appName} onChange={(e) => setAppName(e.target.value)} /></div>
                <div className="space-y-2"><Label>Tagline</Label><Input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="Business email and booking on your domain." /></div>
                <div className="space-y-2">
                  <Label>Primary colour</Label>
                  <div className="flex items-center gap-2">
                    <input type="color" value={colour} onChange={(e) => setColour(e.target.value)} className="h-9 w-12 cursor-pointer rounded-md border bg-transparent" />
                    <Input value={colour} onChange={(e) => setColour(e.target.value)} className="w-28" />
                  </div>
                </div>
                <Button disabled={busy} onClick={() => run(async () => {
                  await api("/api/setup/complete", { token, appName, primaryColour: colour, tagline });
                  setStep("done");
                })}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Finish setup <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </>
          )}

          {step === "done" && (
            <>
              <CardHeader><CardTitle>Setup complete</CardTitle><CardDescription>This setup link is now locked. Sign in with the owner email — a code will be sent to your new mailbox provider address, or use Admin → Team to invite yourself at another address.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-600" /> Send a test email to {mailboxDone ?? "your mailbox"} from another account and watch it arrive.</li>
                  <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-600" /> Create your booking page in Bookings → Event types, then share /book/your-username.</li>
                  <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-600" /> Invite your team in Admin → Team.</li>
                </ul>
                <Button onClick={() => router.push("/app/inbox")}>Open inbox <ChevronRight className="ml-1 h-4 w-4" /></Button>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </main>
  );
}
