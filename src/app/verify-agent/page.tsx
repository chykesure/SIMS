"use client";

// ============================================================
// A37-2 - PUBLIC "VERIFY AN AGENT" PAGE
// ============================================================
// Navigate to:  /verify-agent  (also /verify-agent?code=SD-XXXXXX)
// No login required. Schools type the agent's name, phone number
// or referral code and instantly see whether that person is a
// real, approved Chyksys agent. Backed by
// GET /api/agents/directory?q=...
// Self-check marker: AGENT-VERIFY-PAGE-A37
// ============================================================

import { useState, useEffect } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Loader2,
  Phone,
  Search,
  ShieldCheck,
  ShieldX,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface VerifyResult {
  fullName: string;
  referralCode: string;
  state: string;
  status: string;
  verified: boolean;
  photoUrl: string;
  phone: string;
}

const STATUS_LABELS: Record<string, string> = {
  pending: "Application under review",
  suspended: "Agent status revoked",
  declined: "Not an agent",
};

export default function VerifyAgentPage() {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<VerifyResult[] | null>(null);
  const [searchedFor, setSearchedFor] = useState("");

  const runSearch = async (raw: string) => {
    const q = raw.trim();
    if (!q) {
      toast.error("Enter a name, phone number or referral code first");
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/agents/directory?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Verification lookup failed");
      }
      setResults(data.data?.results || []);
      setSearchedFor(q);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Verification lookup failed");
    } finally {
      setSearching(false);
    }
  };

  // Support /verify-agent?code=SD-XXXXXX - agents share this exact link,
  // so the verification runs immediately without the school typing anything.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = (params.get("code") || "").trim();
    if (code) {
      setQuery(code);
      runSearch(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-[#FDF6F0]">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <a href="/" className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#C0522B]">
              <span className="font-[Georgia,serif] text-lg font-bold text-white">C</span>
            </div>
            <span className="font-[Georgia,serif] text-xl font-bold text-[#1B2A4A]">
              Chyksys
            </span>
          </a>
          <div className="flex items-center gap-2 sm:gap-4">
            <a
              href="/agent-register"
              className="rounded-full px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:text-[#C0522B] sm:text-sm"
            >
              Become an Agent
            </a>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 sm:px-4 sm:text-sm"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Home
            </a>
          </div>
        </nav>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-3xl px-4 pb-2 pt-10 text-center sm:px-6 sm:pt-14">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1B2A4A] shadow-lg">
          <ShieldCheck className="h-7 w-7 text-[#E8A838]" />
        </div>
        <h1 className="mt-5 font-[Georgia,serif] text-3xl font-bold text-[#1B2A4A] sm:text-4xl">
          Verify an Agent
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-7 text-slate-600 sm:text-base">
          Every approved Chyksys agent appears here with their official referral code.
          Enter the name, phone number or code of anybody claiming to represent us - if they
          do not show up as <span className="font-semibold text-emerald-600">VERIFIED</span>,
          do not pay them anything.
        </p>
      </section>

      {/* Search box */}
      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(query);
          }}
          className="mt-8 rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/50 sm:p-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                className="h-12 pl-10 text-sm"
                placeholder="e.g. SD-4KM7P2, 08031234567 or agent name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              disabled={searching}
              className="h-12 px-8 text-sm font-semibold text-white"
              style={{ backgroundColor: "#C0522B" }}
            >
              {searching ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Checking...
                </>
              ) : (
                <>
                  <UserCheck className="mr-2 h-4 w-4" />
                  Verify Now
                </>
              )}
            </Button>
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Tip: the referral code on the agent&apos;s ID or message is the fastest way to
            verify - codes look like <span className="font-mono font-semibold">SD-4KM7P2</span>.
          </p>
        </form>

        {/* Results */}
        {results !== null && (
          <div className="mt-6 space-y-4">
            {results.length === 0 ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-5">
                <div className="flex items-start gap-3">
                  <ShieldX className="mt-0.5 h-6 w-6 shrink-0 text-red-500" />
                  <div>
                    <p className="text-sm font-bold text-red-700">
                      No agent found for &quot;{searchedFor}&quot;
                    </p>
                    <p className="mt-1.5 text-xs leading-5 text-red-600">
                      This person is NOT a registered Chyksys agent. Do not pay them any
                      money on our behalf. If someone gave you this name, ask them for their
                      official referral code and search again.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              results.map((r, i) => (
                <div
                  key={`${r.referralCode}-${i}`}
                  className={`rounded-2xl border p-5 ${
                    r.verified
                      ? "border-emerald-200 bg-emerald-50/60"
                      : "border-amber-200 bg-amber-50/60"
                  }`}
                >
                  <div className="flex items-start gap-4">
                    {r.photoUrl ? (
                      <img
                        src={r.photoUrl}
                        alt={r.fullName}
                        className="h-14 w-14 shrink-0 rounded-xl object-cover ring-2 ring-white"
                      />
                    ) : (
                      <div
                        className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-white ${
                          r.verified ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                      >
                        {r.verified ? (
                          <BadgeCheck className="h-7 w-7" />
                        ) : (
                          <AlertTriangle className="h-7 w-7" />
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-bold text-[#1B2A4A]">{r.fullName}</p>
                        {r.verified ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                            <CheckCircle2 className="h-3 w-3" />
                            Verified Agent
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                            <AlertTriangle className="h-3 w-3" />
                            Not Verified
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-sm font-semibold text-[#C0522B]">
                        {r.referralCode}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        {r.state && <span>State: {r.state}</span>}
                        {r.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3" />
                            {r.phone}
                          </span>
                        )}
                      </div>
                      <p
                        className={`mt-2.5 text-xs leading-5 ${
                          r.verified ? "text-emerald-700" : "text-amber-700"
                        }`}
                      >
                        {r.verified
                          ? "This is a real, approved Chyksys agent. Safe to work with them - every school they register is recorded automatically."
                          : `${STATUS_LABELS[r.status] || "This person is not an active agent"}. They CANNOT register schools or earn commission right now. Do not pay them.`}
                      </p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Trust tips */}
        <div className="mt-10 rounded-3xl bg-[#1B2A4A] p-6 sm:p-8">
          <h2 className="font-[Georgia,serif] text-lg font-bold text-white">
            How to stay safe
          </h2>
          <ul className="mt-4 space-y-3">
            {[
              "A real Chyksys agent always shows up on this page with a VERIFIED badge.",
              "School registration is free to start - you only pay the platform subscription fee inside the software, never to an agent in cash.",
              "Ask for the referral code (it starts with SD-). If the person refuses to share it, walk away.",
              "Report suspicious persons to the Chyksys team so we can act on them immediately.",
            ].map((tip, i) => (
              <li key={i} className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#E8A838]" />
                <span className="text-xs leading-5 text-white/80 sm:text-sm">{tip}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* CTA */}
        <div className="mt-8 text-center">
          <p className="text-sm text-slate-600">Want to become an agent yourself?</p>
          <a
            href="/agent-register"
            className="mt-3 inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white shadow-lg transition-colors hover:opacity-90"
            style={{ backgroundColor: "#C0522B" }}
          >
            <BadgeCheck className="h-4 w-4" />
            Apply to Become an Agent
          </a>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-[#1B2A4A] px-4 py-6 sm:px-6">
        <p className="text-center text-xs text-white/50">
          (c) {new Date().getFullYear()} Chyksys - ChykeTech. All rights reserved.
        </p>
      </footer>
    </div>
  );
}