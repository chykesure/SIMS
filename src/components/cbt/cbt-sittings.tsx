// src/components/cbt/cbt-sittings.tsx
// A39-1 - Individual Release dialog: per-student exam sittings.
//
// One exam can be released to the whole class (CLASS mode, the original
// behavior) or to individual students (INDIVIDUAL mode): every listed student
// gets their own date/time window, students without a sitting never see the
// exam. Sittings can be added by hand, released on the spot ("release now for
// N minutes" - also the re-open tool for a student who missed their slot), or
// bulk-imported from the school's Individual CBT Timetable CSV (the importer
// picks only the rows for this exam's subject, so the same full sheet can be
// uploaded into every exam).

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Loader2, Plus, Timer, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

export interface SittingsExamInfo {
  id: string;
  title: string;
  subject: string;
  class: string;
}

interface SittingRow {
  id: string;
  studentId: string;
  studentName: string;
  regNo: string;
  studentClass: string;
  startsAt: string;
  endsAt: string;
  window: "upcoming" | "open" | "closed";
}

interface StudentOption {
  id: string;
  fullname: string;
  regNo: string;
  class: string;
  status?: string;
}

interface ImportReport {
  imported: number;
  updatedExisting: number;
  skippedOtherSubject: number;
  removedMissing: number;
  errors: { row: number; student: string; message: string }[];
  warnings: string[];
}

function fmtWindow(s: string, e: string): string {
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  const sd = new Date(s);
  const ed = new Date(e);
  const sameDay = sd.toDateString() === ed.toDateString();
  return sameDay
    ? `${sd.toLocaleString(undefined, opts)} -> ${ed.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
    : `${sd.toLocaleString(undefined, opts)} -> ${ed.toLocaleString(undefined, opts)}`;
}

const windowMeta: Record<SittingRow["window"], { label: string; className: string }> = {
  upcoming: { label: "scheduled", className: "border-sky-200 bg-sky-50 text-sky-700" },
  open: { label: "open now", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  closed: { label: "closed", className: "border-muted bg-muted text-muted-foreground" },
};

export function CbtSittingsDialog({
  exam,
  open,
  onClose,
  onChanged,
}: {
  exam: SittingsExamInfo | null;
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [releaseMode, setReleaseMode] = useState<"CLASS" | "INDIVIDUAL">("CLASS");
  const [sittings, setSittings] = useState<SittingRow[]>([]);

  const [students, setStudents] = useState<StudentOption[]>([]);
  const [onlyExamClass, setOnlyExamClass] = useState(true);
  const [studentId, setStudentId] = useState("");
  const [slotDate, setSlotDate] = useState("");
  const [slotStart, setSlotStart] = useState("");
  const [slotFinish, setSlotFinish] = useState("");
  const [releaseMinutes, setReleaseMinutes] = useState("90");
  const [busy, setBusy] = useState(false);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [removeMissing, setRemoveMissing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (examId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/cbt/exams/${examId}/sittings`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load sittings");
      setSittings(json.data.sittings || []);
      setReleaseMode(json.data.exam?.releaseMode === "INDIVIDUAL" ? "INDIVIDUAL" : "CLASS");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load sittings");
    } finally {
      setLoading(false);
    }
  }, []);

  // Students come as a bare array from /api/students (no { success } wrapper)
  useEffect(() => {
    if (!open) return;
    if (exam) load(exam.id);
    (async () => {
      try {
        const res = await fetch("/api/students");
        const json = await res.json();
        if (Array.isArray(json)) setStudents(json);
      } catch {
        /* the picker just stays empty */
      }
    })();
  }, [open, exam, load]);

  const pickerStudents = useMemo(() => {
    const active = students.filter((s) => (s.status || "active") === "active");
    const scoped = onlyExamClass && exam?.class ? active.filter((s) => s.class === exam.class) : active;
    return scoped;
  }, [students, onlyExamClass, exam]);

  const sittingStudentIds = useMemo(() => new Set(sittings.map((s) => s.studentId)), [sittings]);

  if (!exam) return null;

  const toggleReleaseMode = async (next: "CLASS" | "INDIVIDUAL") => {
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ releaseMode: next }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to update release mode");
      setReleaseMode(next);
      toast.success(next === "INDIVIDUAL"
        ? "Individual release ON - only students with a sitting will see this exam"
        : "Class-wide release - the shared exam window applies to everyone");
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update release mode");
    } finally {
      setBusy(false);
    }
  };

  const addSitting = async () => {
    if (!studentId) return toast.error("Pick a student");
    if (!slotDate || !slotStart || !slotFinish) return toast.error("Fill the date, start and finish times");
    const startsAt = new Date(`${slotDate}T${slotStart}`);
    const endsAt = new Date(`${slotDate}T${slotFinish}`);
    if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) return toast.error("Invalid date/time");
    if (endsAt <= startsAt) return toast.error("Finish must be after Start");
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}/sittings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save sitting");
      toast.success(json.message || "Sitting saved");
      setStudentId("");
      setSlotDate("");
      setSlotStart("");
      setSlotFinish("");
      await load(exam.id);
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save sitting");
    } finally {
      setBusy(false);
    }
  };

  const releaseNow = async () => {
    if (!studentId) return toast.error("Pick the student to release");
    const minutes = Number(releaseMinutes);
    if (!Number.isFinite(minutes) || minutes < 5) return toast.error("Release minutes must be 5 or more");
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}/sittings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, releaseMinutes: minutes }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to release");
      toast.success(`Released for ${minutes} minutes starting now`);
      await load(exam.id);
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to release");
    } finally {
      setBusy(false);
    }
  };

  const removeSitting = async (sittingId: string, name: string) => {
    if (!window.confirm(`Remove the sitting for ${name}? The student will no longer see this exam.`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/exams/${exam.id}/sittings?sittingId=${sittingId}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to remove sitting");
      toast.success("Sitting removed");
      await load(exam.id);
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to remove sitting");
    } finally {
      setBusy(false);
    }
  };

  const importCsv = async () => {
    if (!importFile) return toast.error("Choose the timetable CSV file first");
    setImporting(true);
    setReport(null);
    try {
      const form = new FormData();
      form.append("file", importFile);
      form.append("removeMissing", removeMissing ? "true" : "false");
      const res = await fetch(`/api/cbt/exams/${exam.id}/sittings/import`, { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Import failed");
      setReport(json.data as ImportReport);
      toast.success(json.message || "Import finished");
      setImportFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await load(exam.id);
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-10">
            <CalendarClock className="size-5" /> Individual Release - {exam.title}
          </DialogTitle>
          <DialogDescription>
            {exam.subject} | {exam.class} - give each student their own exam window.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Release mode */}
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label className="text-sm font-medium">Individual sittings only</Label>
              <p className="text-xs text-muted-foreground">
                {releaseMode === "INDIVIDUAL"
                  ? "ON - only students listed below see this exam, each inside their own window. Students without a sitting never see it."
                  : "OFF - every student in the class sees the exam inside the shared window set on the exam."}
              </p>
            </div>
            <Switch
              checked={releaseMode === "INDIVIDUAL"}
              disabled={busy}
              onCheckedChange={(v) => toggleReleaseMode(v ? "INDIVIDUAL" : "CLASS")}
            />
          </div>

          {/* Add / release row */}
          <div className="grid gap-3 rounded-lg border p-3 lg:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-xs font-medium">Add / update a sitting</Label>
              <Select value={studentId} onValueChange={setStudentId}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Pick a student" /></SelectTrigger>
                <SelectContent className="max-h-60">
                  {pickerStudents.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.fullname} ({s.regNo}){sittingStudentIds.has(s.id) ? " - has sitting" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox id="sittings-only-class" checked={onlyExamClass} onCheckedChange={(v) => setOnlyExamClass(v === true)} />
                <Label htmlFor="sittings-only-class" className="font-normal">show only {exam.class} students</Label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input type="date" value={slotDate} onChange={(e) => setSlotDate(e.target.value)} className="col-span-2" />
                <Input type="time" value={slotStart} onChange={(e) => setSlotStart(e.target.value)} title="Start time" />
                <Input type="time" value={slotFinish} onChange={(e) => setSlotFinish(e.target.value)} title="Finish time" />
              </div>
              <Button size="sm" className="w-full" onClick={addSitting} disabled={busy}>
                {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Plus className="mr-2 size-4" />} Save sitting
              </Button>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-medium">Quick release (e.g. student missed their slot)</Label>
              <p className="text-xs text-muted-foreground">
                Pick the same student above, then release the exam starting right now for a set number of minutes. This
                overwrites that student&apos;s window.
              </p>
              <div className="flex items-center gap-2">
                <Timer className="size-4 text-muted-foreground" />
                <Input
                  type="number"
                  min={5}
                  max={600}
                  value={releaseMinutes}
                  onChange={(e) => setReleaseMinutes(e.target.value)}
                  className="w-24"
                />
                <span className="text-xs text-muted-foreground">minutes</span>
              </div>
              <Button size="sm" variant="outline" className="w-full" onClick={releaseNow} disabled={busy || !studentId}>
                <Timer className="mr-2 size-4" /> Release now
              </Button>

              {/* Import */}
              <div className="mt-3 space-y-2 border-t pt-3">
                <Label className="text-xs font-medium">Import from timetable CSV</Label>
                <p className="text-xs text-muted-foreground">
                  Upload the Individual CBT Timetable saved as CSV - only rows for <b>{exam.subject}</b> are imported, so
                  the same full sheet works for every exam. Times are read as Lagos time. Add a <b>RegNo</b> column to
                  the sheet for exact student matching.
                </p>
                <Input
                  ref={fileRef}
                  type="file"
                  accept=".csv"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="text-xs"
                />
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox id="sittings-remove-missing" checked={removeMissing} onCheckedChange={(v) => setRemoveMissing(v === true)} />
                  <Label htmlFor="sittings-remove-missing" className="font-normal">
                    remove sittings for students no longer in the file
                  </Label>
                </div>
                <Button size="sm" variant="outline" className="w-full" onClick={importCsv} disabled={importing || !importFile}>
                  {importing ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />} Import CSV
                </Button>
              </div>
            </div>
          </div>

          {/* Import report */}
          {report && (
            <div className="rounded-lg border bg-muted/40 p-3 text-xs">
              <p className="font-medium">
                {report.imported} new | {report.updatedExisting} updated | {report.skippedOtherSubject} other-subject rows
                skipped{report.removedMissing ? ` | ${report.removedMissing} removed` : ""}
                {report.errors.length ? ` | ${report.errors.length} row(s) need attention` : ""}
              </p>
              {report.errors.length > 0 && (
                <ScrollArea className="mt-2 max-h-28">
                  <ul className="space-y-1 text-red-600">
                    {report.errors.map((e, i) => (
                      <li key={i}>Row {e.row} ({e.student}): {e.message}</li>
                    ))}
                  </ul>
                </ScrollArea>
              )}
              {report.warnings.length > 0 && (
                <ScrollArea className="mt-2 max-h-24">
                  <ul className="space-y-1 text-amber-600">
                    {report.warnings.slice(0, 20).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </ScrollArea>
              )}
            </div>
          )}

          {/* Sittings table */}
          <div className="rounded-lg border">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <p className="text-sm font-medium">Sittings ({sittings.length})</p>
              {loading && <Loader2 className="size-4 animate-spin" />}
            </div>
            <ScrollArea className="max-h-64">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Window (their local time)</TableHead>
                    <TableHead className="w-24 text-center">Status</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sittings.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">
                        No sittings yet. In INDIVIDUAL mode this exam stays invisible to every student until you add
                        sittings here or import the timetable.
                      </TableCell>
                    </TableRow>
                  )}
                  {sittings.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <p className="text-sm font-medium">{s.studentName}</p>
                        <p className="text-xs text-muted-foreground">{s.regNo}{s.studentClass ? ` | ${s.studentClass}` : ""}</p>
                      </TableCell>
                      <TableCell className="text-sm">{fmtWindow(s.startsAt, s.endsAt)}</TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className={`px-1.5 text-[10px] ${windowMeta[s.window].className}`}>
                          {windowMeta[s.window].label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-red-600 hover:text-red-700"
                          title="Remove sitting"
                          onClick={() => removeSitting(s.id, s.studentName)}
                          disabled={busy}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}