"use client";

// ============================================================
// A37-2 - PUBLIC "BECOME AN AGENT" PAGE
// ============================================================
// Navigate to:  /agent-register
// No login required. Anyone can apply to become a Chyksys
// referral agent. The application goes to POST /api/agents/register
// and lands in the dev dashboard "Agents" tab as "pending" until
// the platform admin approves or declines it.
// Optional documents upload to POST /api/agent-files.
// Self-check marker: AGENT-REG-PAGE-A37
// ============================================================

import { useState, useRef } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  Camera,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Smartphone,
  Upload,
  User,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NIGERIAN_STATES = [
  "Abia", "Abuja (FCT)", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi",
  "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo",
  "Ekiti", "Enugu", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano",
  "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger",
  "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba",
  "Yobe", "Zamfara",
];

const BENEFITS = [
  {
    icon: Wallet,
    title: "Earn per school",
    text: "A flat commission for every school that registers through you, agreed with the platform admin before you start.",
  },
  {
    icon: ShieldCheck,
    title: "Verified identity",
    text: "Approved agents appear on our public Verify-an-Agent page, so schools can always confirm you are real.",
  },
  {
    icon: Users,
    title: "Official referral code",
    text: "You get a personal code like SD-4KM7P2. When a school registers with it, you are credited automatically.",
  },
];

const emptyForm = {
  fullName: "",
  email: "",
  phone: "",
  whatsapp: "",
  gender: "",
  state: "",
  lga: "",
  address: "",
  occupation: "",
  bankName: "",
  accountNumber: "",
  accountName: "",
  photoUrl: "",
  idDocUrl: "",
};

type FormKey = keyof typeof emptyForm;

export default function AgentRegisterPage() {
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [successCode, setSuccessCode] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [idBusy, setIdBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const photoRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);

  const set = (key: FormKey, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const copyText = async (text: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tag);
      toast.success("Copied");
      setTimeout(() => setCopied(""), 2000);
    } catch {
      toast.error("Could not copy - please copy manually");
    }
  };

  const uploadDoc = async (file: File, target: "photoUrl" | "idDocUrl") => {
    if (file.size > 5 * 1024 * 1024) {
      toast.error("File is too large", {
        description: "Keep it under 5 MB.",
      });
      return;
    }
    const setBusy = target === "photoUrl" ? setPhotoBusy : setIdBusy;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/agent-files", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.success || !json.url) {
        throw new Error(json.message || "Upload failed");
      }
      setForm((f) => ({ ...f, [target]: json.url }));
      toast.success(target === "photoUrl" ? "Passport photo attached" : "ID document attached");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload the file");
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadDoc(file, "photoUrl");
    if (photoRef.current) photoRef.current.value = "";
  };

  const handleIdFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadDoc(file, "idDocUrl");
    if (idRef.current) idRef.current.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (form.fullName.trim().length < 3) {
      toast.error("Enter your full name (first and last name)");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      toast.error("Enter a valid email address");
      return;
    }
    const digits = form.phone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      toast.error("Enter a valid phone number (7-15 digits)");
      return;
    }
    if (!form.state) {
      toast.error("Select your state");
      return;
    }
    if (!form.bankName.trim()) {
      toast.error("Enter your bank name (your commission is paid there)");
      return;
    }
    const acct = form.accountNumber.replace(/\D/g, "");
    if (acct.length < 6 || acct.length > 20) {
      toast.error("Enter a valid bank account number (6-20 digits)");
      return;
    }
    if (!form.accountName.trim()) {
      toast.error("Enter the account name exactly as your bank knows it");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/agents/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          accountNumber: acct,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Could not submit your application");
      }
      const code: string = data.data?.referralCode || "";
      setSuccessCode(code);
      toast.success("Application submitted!");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit your application");
    } finally {
      setSubmitting(false);
    }
  };

  // ==========================================================
  // SUCCESS SCREEN
  // ==========================================================
  if (successCode) {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const registerLink = `${origin}/app?ref=${successCode}`;
    const verifyLink = `${origin}/verify-agent?code=${successCode}`;
    const shareText = encodeURIComponent(
      `Good news! I am an official Chyksys agent. Chyksys helps schools manage students, results, fees, attendance and CBT exams in one place. Register your school here: ${registerLink} - and you can verify me any time here: ${verifyLink}`
    );

    return (
      <div className="min-h-screen bg-[#FDF6F0]">
        <PageHeader />
        <main className="mx-auto max-w-2xl px-4 pb-16 pt-10 sm:px-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-xl shadow-slate-200/50 sm:p-10">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="h-9 w-9 text-emerald-600" />
            </div>
            <h1 className="mt-4 font-[Georgia,serif] text-2xl font-bold text-[#1B2A4A] sm:text-3xl">
              Application received!
            </h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">
              Thank you, <span className="font-semibold">{form.fullName}</span>. Your agent
              application is now <span className="font-semibold text-amber-600">pending review</span>.
              The Chyksys team will approve it shortly. Keep your referral code safe - it is
              your official identity on the platform.
            </p>

            <div className="mt-6 rounded-2xl border-2 border-dashed border-[#C0522B]/40 bg-[#C0522B]/5 p-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Your official referral code
              </p>
              <p className="mt-2 font-mono text-3xl font-bold tracking-[0.25em] text-[#C0522B]">
                {successCode}
              </p>
              <button
                type="button"
                onClick={() => copyText(successCode, "code")}
                className="mx-auto mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
              >
                {copied === "code" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                {copied === "code" ? "Copied!" : "Copy code"}
              </button>
            </div>

            <div className="mt-6 space-y-3 text-left">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Your two official links
              </p>
              <LinkRow
                label="School registration link (credits you automatically)"
                value={registerLink}
                copied={copied === "reg"}
                onCopy={() => copyText(registerLink, "reg")}
              />
              <LinkRow
                label="Public verify-me link (proves you are real)"
                value={verifyLink}
                copied={copied === "ver"}
                onCopy={() => copyText(verifyLink, "ver")}
              />
              <a
                href={`https://wa.me/?text=${shareText}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-600"
              >
                <Smartphone className="h-4 w-4" />
                Share on WhatsApp
              </a>
            </div>

            <div className="mt-8 rounded-2xl bg-slate-50 p-5 text-left">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                What happens next
              </p>
              <ol className="mt-3 space-y-3">
                {[
                  "The Chyksys team reviews and approves your application.",
                  "Your name and referral code appear on the public Verify-an-Agent page and in the school registration dropdown.",
                  "Share your links with schools. Every school that registers through you is recorded and earns you your commission.",
                ].map((step, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1B2A4A] text-[10px] font-bold text-white">
                      {i + 1}
                    </span>
                    <span className="text-xs leading-5 text-slate-600">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <a
              href="/"
              className="mt-8 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition-colors hover:text-[#C0522B]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to home
            </a>
          </div>
        </main>
        <PageFooterStrip />
      </div>
    );
  }

  // ==========================================================
  // APPLICATION FORM
  // ==========================================================
  return (
    <div className="min-h-screen bg-[#FDF6F0]">
      <PageHeader />

      {/* Hero */}
      <section className="mx-auto max-w-5xl px-4 pb-4 pt-10 text-center sm:px-6 sm:pt-14">
        <div className="mx-auto inline-flex items-center gap-2 rounded-full bg-[#1B2A4A] px-4 py-1.5">
          <SparklesBadge />
          <span className="text-xs font-semibold uppercase tracking-wider text-white/90">
            Partnership Program
          </span>
        </div>
        <h1 className="mt-5 font-[Georgia,serif] text-3xl font-bold text-[#1B2A4A] sm:text-4xl lg:text-5xl">
          Become a Chyksys{" "}
          <span className="text-[#C0522B]">Agent</span>
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
          Help schools in your area go digital - students, results, fees, attendance and CBT
          exams all in one platform - and earn a commission for every school you bring on
          board. Fill the form below and our team will review your application.
        </p>
      </section>

      {/* Benefits */}
      <section className="mx-auto grid max-w-5xl gap-4 px-4 pb-10 sm:grid-cols-3 sm:px-6">
        {BENEFITS.map((b) => (
          <div
            key={b.title}
            className="rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C0522B]/10">
              <b.icon className="h-5 w-5 text-[#C0522B]" />
            </div>
            <h3 className="mt-3 text-sm font-bold text-[#1B2A4A]">{b.title}</h3>
            <p className="mt-1.5 text-xs leading-5 text-slate-500">{b.text}</p>
          </div>
        ))}
      </section>

      {/* Form card */}
      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <form
          onSubmit={handleSubmit}
          className="space-y-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/50 sm:p-8"
        >
          {/* Section A */}
          <div>
            <SectionTitle
              icon={<User className="h-4 w-4" />}
              title="Personal Information"
              subtitle="Tell us who you are. This appears on the public verify page once approved."
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>
                  Full Name <span className="text-red-500">*</span>
                </Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    placeholder="e.g. Chukwu Emeka"
                    value={form.fullName}
                    onChange={(e) => set("fullName", e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>
                  Email Address <span className="text-red-500">*</span>
                </Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    type="email"
                    placeholder="you@example.com"
                    value={form.email}
                    onChange={(e) => set("email", e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>
                  Phone Number <span className="text-red-500">*</span>
                </Label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    type="tel"
                    placeholder="+234 800 000 0000"
                    value={form.phone}
                    onChange={(e) => set("phone", e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>WhatsApp Number</Label>
                <div className="relative">
                  <Smartphone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    type="tel"
                    placeholder="Same as phone if empty"
                    value={form.whatsapp}
                    onChange={(e) => set("whatsapp", e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Gender</Label>
                <Select
                  value={form.gender || undefined}
                  onValueChange={(v) => set("gender", v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select gender (optional)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Male">Male</SelectItem>
                    <SelectItem value="Female">Female</SelectItem>
                    <SelectItem value="Other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Occupation</Label>
                <Input
                  placeholder="e.g. Teacher, Business owner"
                  value={form.occupation}
                  onChange={(e) => set("occupation", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>
                  State <span className="text-red-500">*</span>
                </Label>
                <Select
                  value={form.state || undefined}
                  onValueChange={(v) => set("state", v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select state" />
                  </SelectTrigger>
                  <SelectContent>
                    {NIGERIAN_STATES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>LGA</Label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    placeholder="e.g. Ikeja"
                    value={form.lga}
                    onChange={(e) => set("lga", e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Address</Label>
                <div className="relative">
                  <Building2 className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <Input
                    className="pl-10"
                    placeholder="Your contact address"
                    value={form.address}
                    onChange={(e) => set("address", e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section B */}
          <div className="border-t border-slate-100 pt-8">
            <SectionTitle
              icon={<Wallet className="h-4 w-4" />}
              title="Bank / Payout Details"
              subtitle="Your commission is paid straight into this account. Double-check every detail."
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>
                  Bank Name <span className="text-red-500">*</span>
                </Label>
                <Input
                  placeholder="e.g. GTBank, Opay, Moniepoint"
                  value={form.bankName}
                  onChange={(e) => set("bankName", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>
                  Account Number <span className="text-red-500">*</span>
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    className="pl-10"
                    inputMode="numeric"
                    placeholder="10 digits"
                    value={form.accountNumber}
                    onChange={(e) =>
                      set("accountNumber", e.target.value.replace(/\D/g, "").slice(0, 20))
                    }
                    required
                  />
                </div>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>
                  Account Name <span className="text-red-500">*</span>
                </Label>
                <Input
                  placeholder="Exactly as your bank knows it"
                  value={form.accountName}
                  onChange={(e) => set("accountName", e.target.value)}
                  required
                />
                <p className="text-xs text-slate-400">
                  Wrong account details delay your commission payments. Please confirm them
                  carefully.
                </p>
              </div>
            </div>
          </div>

          {/* Section C */}
          <div className="border-t border-slate-100 pt-8">
            <SectionTitle
              icon={<Camera className="h-4 w-4" />}
              title="Verification Documents (Optional)"
              subtitle="Adding these speeds up approval and builds trust with schools."
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <UploadTile
                title="Passport Photograph"
                hint="JPG or PNG, max 5 MB"
                busy={photoBusy}
                url={form.photoUrl}
                inputRef={photoRef}
                accept="image/*"
                onPick={() => photoRef.current?.click()}
                onFile={handlePhotoFile}
                onRemove={() => set("photoUrl", "")}
              />
              <UploadTile
                title="Valid ID Card"
                hint="NIN slip, Voter card, Driver licence or PDF"
                busy={idBusy}
                url={form.idDocUrl}
                inputRef={idRef}
                accept="image/*,application/pdf"
                onPick={() => idRef.current?.click()}
                onFile={handleIdFile}
                onRemove={() => set("idDocUrl", "")}
              />
            </div>
          </div>

          {/* Submit */}
          <div className="border-t border-slate-100 pt-8">
            <Button
              type="submit"
              disabled={submitting}
              className="w-full py-6 text-base font-semibold text-white"
              style={{ backgroundColor: "#C0522B" }}
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Submitting application...
                </>
              ) : (
                <>
                  <BadgeCheck className="mr-2 h-5 w-5" />
                  Submit Application
                </>
              )}
            </Button>
            <p className="mt-3 text-center text-xs leading-5 text-slate-400">
              By submitting, you agree to represent Chyksys honestly. Fake applications are
              declined and removed from the verify page.
            </p>
          </div>
        </form>
      </main>

      <PageFooterStrip />
    </div>
  );
}

// ============================================================
// Small shared pieces (kept in this same file on purpose)
// ============================================================

function PageHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/90 backdrop-blur-md">
      <nav className="mx-auto flex flex-wrap items-center justify-between gap-y-2 px-4 py-3 sm:px-6">
        <a href="/" className="flex shrink-0 items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#C0522B]">
            <span className="font-[Georgia,serif] text-lg font-bold text-white">C</span>
          </div>
          <span className="font-[Georgia,serif] text-xl font-bold text-[#1B2A4A]">
            Chyksys
          </span>
        </a>
        <div className="ml-auto flex items-center gap-2 sm:gap-4">
          <a
            href="/verify-agent"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:text-[#C0522B] sm:text-sm"
          >
            Verify an Agent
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
  );
}

function PageFooterStrip() {
  return (
    <footer className="border-t border-slate-200 bg-[#1B2A4A] px-4 py-6 sm:px-6">
      <p className="mx-auto max-w-3xl text-center text-xs leading-5 text-white/70">
        Is someone claiming to be our agent? Always confirm them on our public verify page
        before making any payment:{" "}
        <a href="/verify-agent" className="font-semibold text-[#F0845C] hover:underline">
          /verify-agent
        </a>
      </p>
    </footer>
  );
}

function SparklesBadge() {
  return (
    <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#E8A838]">
      <span className="h-1.5 w-1.5 rounded-full bg-white" />
    </span>
  );
}

function SectionTitle({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1B2A4A] text-white">
        {icon}
      </div>
      <div>
        <h2 className="text-base font-bold text-[#1B2A4A]">{title}</h2>
        <p className="mt-0.5 text-xs leading-5 text-slate-500">{subtitle}</p>
      </div>
    </div>
  );
}

function LinkRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-slate-500">{label}</p>
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[#C0522B] transition-colors hover:bg-[#C0522B]/10"
        >
          {copied ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <p className="mt-1 break-all font-mono text-[11px] text-slate-600">{value}</p>
    </div>
  );
}

function UploadTile({
  title,
  hint,
  busy,
  url,
  inputRef,
  accept,
  onPick,
  onFile,
  onRemove,
}: {
  title: string;
  hint: string;
  busy: boolean;
  url: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  accept: string;
  onPick: () => void;
  onFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-2">
      <Label>{title}</Label>
      {url ? (
        <div className="relative overflow-hidden rounded-xl border border-slate-200">
          {url.toLowerCase().endsWith(".pdf") ? (
            <div className="flex h-28 items-center justify-center gap-2 bg-slate-50 text-xs font-medium text-slate-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              Document attached
            </div>
          ) : (
            <img src={url} alt={title} className="h-28 w-full object-cover" />
          )}
          <button
            type="button"
            onClick={onRemove}
            className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-white shadow-md"
            aria-label="Remove file"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onPick}
          disabled={busy}
          className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/50 text-slate-400 transition-all hover:border-[#C0522B] hover:bg-[#C0522B]/5 hover:text-[#C0522B] disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <Upload className="h-5 w-5" />
          )}
          <span className="text-[10px] font-medium">
            {busy ? "Uploading..." : "Click to upload"}
          </span>
          <span className="text-[9px] text-slate-400">{hint}</span>
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={onFile}
        className="hidden"
      />
    </div>
  );
}