"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function SetupEntryPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-sm ms-pop">
        <CardHeader className="text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="mx-auto h-11 w-11" />
          <CardTitle className="mt-2">Instance setup</CardTitle>
          <CardDescription>
            Setup is protected by the SETUP_TOKEN secret from your deployment. Paste it to open the wizard.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (token.trim()) router.push(`/setup/${encodeURIComponent(token.trim())}`);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="token">Setup token</Label>
              <Input id="token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="SETUP_TOKEN value" autoComplete="off" />
            </div>
            <Button type="submit" className="w-full" disabled={!token.trim()}>
              <KeyRound className="mr-2 h-4 w-4" /> Open setup wizard
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
