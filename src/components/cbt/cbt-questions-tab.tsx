// src/components/cbt/cbt-questions-tab.tsx
// Question Bank - CRUD for MCQ / True-False questions

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Search, FileQuestion, Loader2, Upload, FileDown, ImageIcon, X, Sparkles, BookOpen } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

export interface CbtQuestionRow {
  id: string;
  subject: string;
  class: string;
  type: "MCQ" | "TRUE_FALSE" | "THEORY";
  text: string;
  passage?: string; // A39-4 - reading passage (comprehension)
  options: string[];
  correctIndex: number;
  marks: number;
  modelAnswer?: string; // A28 - THEORY marking guide / expected answer
  explanation: string;
  image: string;
}

interface FormState {
  id?: string;
  subject: string;
  class: string;
  type: "MCQ" | "TRUE_FALSE" | "THEORY";
  text: string;
  passage: string; // A39-4 - reading passage (comprehension), empty = none
  options: string[];
  correctIndex: number;
  marks: number;
  modelAnswer: string; // A28 - THEORY marking guide / expected answer
  explanation: string;
  image: string; // /api/files/<id> URL - optional diagram (e.g. maths drawings)
}

function emptyForm(): FormState {
  return { subject: "", class: "", type: "MCQ", text: "", passage: "", options: ["", "", "", ""], correctIndex: 0, marks: 1, modelAnswer: "", explanation: "", image: "" };
}

const TRUE_FALSE_OPTIONS = ["True", "False"];

// --- Bulk import helpers ----------------------------

interface ParsedQuestion {
  text: string;
  type: "MCQ" | "TRUE_FALSE" | "THEORY";
  options: string[];
  correctIndex: number;
  marks: number;
  modelAnswer?: string; // A34 - THEORY marking guide (AI generation)
  explanation: string;
  passage?: string; // A39-4 - reading passage (comprehension)
  diagram?: string;
}
// Minimal CSV parser - supports quoted fields and escaped quotes ("")
function parseCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { cur.push(field); field = ''; }
    else if (ch === '\n') { cur.push(field); rows.push(cur); cur = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field.length > 0 || cur.length > 0) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

// Detect the real separator of pasted/uploaded text: tab, semicolon or comma.
// Excel in some locales saves CSV with ";", and copying rows out of Excel/Sheets gives tabs.
function detectDelimiter(text: string): string {
  const candidates = ["\t", ";", ","];
  const lines = text.split("\n").filter((l) => l.trim()).slice(0, 20);
  if (lines.length === 0) return ",";
  const counts = candidates.map((d) =>
    lines.reduce((acc, line) => {
      let inQ = false, n = 0;
      for (const ch of line) {
        if (ch === '"') inQ = !inQ;
        else if (ch === d && !inQ) n++;
      }
      return acc + n;
    }, 0)
  );
  const best = Math.max(...counts);
  return best === 0 ? "," : candidates[counts.indexOf(best)];
}

function parseType(raw: string): "MCQ" | "TRUE_FALSE" {
  const t = raw.trim().toUpperCase().replace(/[\s_/-]/g, "");
  return t === "TF" || t === "TRUEFALSE" || t === "BOOLEAN" ? "TRUE_FALSE" : "MCQ";
}

function parseCorrect(raw: string, type: "MCQ" | "TRUE_FALSE"): number {
  const t = raw.trim().toUpperCase();
  if (type === "TRUE_FALSE") {
    if (["TRUE", "T", "A", "1"].includes(t)) return 0;
    return 1; // anything else means False
  }
  if (/^[A-D]$/.test(t)) return t.charCodeAt(0) - 65;
  if (/^[1-4]$/.test(t)) return parseInt(t, 10) - 1;
  return -1;
}

// Does this cell look like a type token? Used to detect rows that omit the
// type column entirely: question,A,B,C,D,correct,marks
function looksLikeTypeToken(raw: string): boolean {
  const t = (raw || "").trim().toUpperCase().replace(/[\s_/-]/g, "");
  return ["MCQ", "TF", "TRUEFALSE", "BOOLEAN", "MULTIPLECHOICE", "MC", "TYPE"].includes(t);
}

const TF_ANSWERS_TRUE = ["TRUE", "T"];
const TF_ANSWERS_ANY = ["TRUE", "FALSE", "T", "F"];

function parseQuestions(raw: string): { questions: ParsedQuestion[]; errors: string[] } {
  const questions: ParsedQuestion[] = [];
  const errors: string[] = [];
  if (!raw.trim()) return { questions, errors };

  const cleaned = raw.replace(/^\uFEFF/, ""); // strip Excel BOM
  const delim = detectDelimiter(cleaned);
  const delimName = delim === "\t" ? "Tab" : delim === ";" ? ";" : ",";
  const rows = parseCsv(cleaned, delim);

  rows.forEach((cols, i) => {
    const row = i + 1;
    // Skip a header row (only when the first cell is a header word - a real
    // data row may legitimately have MCQ/TF in column 2)
    const first = (cols[0] || "").trim().toLowerCase();
    if (i === 0 && (first === "question" || first === "question text" || first === "text")) return;

    const text = (cols[0] || "").trim();
    if (!text) { errors.push(`Row ${row}: empty question`); return; }

    // Type column is optional. With it: question,type,A,B,C,D,correct,marks.
    // Without it: question,A,B,C,D,correct,marks (type defaults to MCQ).
    const hasType = looksLikeTypeToken(cols[1] || "");
    const type = hasType ? parseType(cols[1]) : "MCQ";
    const off = hasType ? 0 : -1;
    const marks = Math.max(1, Math.min(100, parseInt((cols[7 + off] || "1").trim(), 10) || 1));
    // A39-4 - optional last column: the reading passage this question belongs to
    // (quoted text may contain line breaks). Leave empty for standalone questions.
    const passage = (cols[8 + off] || "").trim();

    if (type === "TRUE_FALSE") {
      const options = [...TRUE_FALSE_OPTIONS];
      // correct cell first; fall back to scanning the row (handles short rows like: text,TF,False)
      const tfCell = [cols[6 + off], ...cols.slice(1)]
        .map((c) => (c || "").trim().toUpperCase())
        .find((c) => [...TF_ANSWERS_ANY, "A", "B"].includes(c));
      const correctIndex = tfCell === "FALSE" || tfCell === "F" || tfCell === "B" ? 1 : 0;
      questions.push({ text, type, options, correctIndex, marks, explanation: "", passage });
      return;
    }

    const options = [cols[2 + off], cols[3 + off], cols[4 + off], cols[5 + off]].map((c) => (c || "").trim()).filter(Boolean);
    const correctIndex = parseCorrect(cols[6 + off] || "", type);

    // No type column and every extra cell is True/False -> TRUE_FALSE row
    // (e.g. "The sun is a star.,True,False,False")
    if (!hasType) {
      const rest = cols.slice(1).map((c) => (c || "").trim().toUpperCase()).filter(Boolean);
      if (rest.length > 0 && rest.every((c) => TF_ANSWERS_ANY.includes(c))) {
        const ans = rest[rest.length - 1];
        questions.push({ text, type: "TRUE_FALSE", options: [...TRUE_FALSE_OPTIONS], correctIndex: TF_ANSWERS_TRUE.includes(ans) ? 0 : 1, marks, explanation: "", passage });
        return;
      }
    }

    if (options.length < 2) {
      errors.push(`Row ${row}: needs at least 2 options (found ${cols.length} column(s) with "${delimName}" separator - expected: question,type,A,B,C,D,correct,marks,passage)`);
      return;
    }
    if (correctIndex < 0 || correctIndex >= options.length) { errors.push(`Row ${row}: correct option must be A-${String.fromCharCode(64 + options.length)}`); return; }

    questions.push({ text, type, options, correctIndex, marks, explanation: "", passage });
  });

  return { questions, errors };
}

const TEMPLATE_CSV = `question,type,A,B,C,D,correct,marks,passage
"What is 2 + 2?",MCQ,3,4,5,6,B,1,
"The sun is a star.",TF,,,,,True,1,
"Why did the tortoise cross the road?",MCQ,Food,Water,Shelter,Fun,C,2,"Read the passage, then choose the best option."
`;

export function QuestionsTab({ subjects, classes }: { subjects: string[]; classes: string[] }) {
  const [questions, setQuestions] = useState<CbtQuestionRow[]>([]);
  const [stats, setStats] = useState({ total: 0, mcqCount: 0, tfCount: 0, theoryCount: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // filters
  const [fSubject, setFSubject] = useState("all");
  const [fClass, setFClass] = useState("all");
  const [fType, setFType] = useState("all");
  const [search, setSearch] = useState("");
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchInput, setSearchInput] = useState("");

  // form dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [imageUploading, setImageUploading] = useState(false);
  const imageFileRef = useRef<HTMLInputElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<CbtQuestionRow | null>(null);

  // bulk delete (tick rows -> delete selected in one go)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // bulk import dialog
  const [importOpen, setImportOpen] = useState(false);
  const [importSubject, setImportSubject] = useState("");
  const [importClass, setImportClass] = useState("all");
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);

  // AI generate dialog
  const [genOpen, setGenOpen] = useState(false);
  const [genQType, setGenQType] = useState("both"); // A35 - both | objective | theory
  const [genEditIdx, setGenEditIdx] = useState<number | null>(null); // A34 - inline edit row
  const [genSubject, setGenSubject] = useState("");
  const [genClass, setGenClass] = useState("all");
  const [genTopic, setGenTopic] = useState("");
  const [genDifficulty, setGenDifficulty] = useState("Medium");
  const [genCount, setGenCount] = useState("10");
  const [genObjCount, setGenObjCount] = useState("10"); // A36 - custom Section A count ("both" mode)
  const [genTheoryCount, setGenTheoryCount] = useState("5"); // A36 - custom Section B count ("both" mode)
  const [genDiagrams, setGenDiagrams] = useState("none"); // A36 - none | objective | theory | both
  const [generating, setGenerating] = useState(false);
  const [genStatus, setGenStatus] = useState("");
  const [genResults, setGenResults] = useState<(ParsedQuestion & { selected: boolean })[]>([]);
  const [genRemaining, setGenRemaining] = useState<number | null>(null);
  // A30-B2 - pull topics from the school's Scheme of Work (AI Assistant -> Scheme of Work)
  const [schemeLoading, setSchemeLoading] = useState(false);
  const [savingGen, setSavingGen] = useState(false);

  const loadQuestions = useCallback(async (opts?: { subject?: string; class?: string; type?: string; search?: string }) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (opts?.subject && opts.subject !== "all") params.set("subject", opts.subject);
      if (opts?.class && opts.class !== "all") params.set("class", opts.class);
      if (opts?.type && opts.type !== "all") params.set("type", opts.type);
      if (opts?.search) params.set("search", opts.search);
      const res = await fetch(`/api/cbt/questions?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load questions");
      setQuestions(json.data.questions);
      setStats(json.data.stats);
      // Drop ticked ids that no longer exist in the freshly loaded list
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const present = new Set((json.data.questions as CbtQuestionRow[]).map((q) => q.id));
        return new Set(Array.from(prev).filter((id) => present.has(id)));
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load questions");
    } finally {
      setLoading(false);
    }
  }, []);

  // debounced search + filter effect
  useEffect(() => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setSearch(searchInput);
    }, 350);
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current); };
  }, [searchInput]);

  useEffect(() => {
    setSelectedIds(new Set()); // changing filters invalidates the selection
    loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
  }, [fSubject, fClass, fType, search, loadQuestions]);

  const openCreate = () => { setForm(emptyForm()); setDialogOpen(true); };

  const openEdit = (q: CbtQuestionRow) => {
    setForm({
      id: q.id,
      subject: q.subject,
      class: q.class || "all",
      type: q.type,
      text: q.text,
      options: q.type === "TRUE_FALSE" ? [...TRUE_FALSE_OPTIONS] : [...q.options, "", "", "", ""].slice(0, Math.max(4, q.options.length)),
      correctIndex: q.correctIndex,
      marks: q.marks,
      modelAnswer: q.modelAnswer || "",
      explanation: q.explanation || "",
      image: q.image || "",
      passage: q.passage || "", // A39-4
    });
    setDialogOpen(true);
  };

  // -- Question image (diagram / maths drawing) --
  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file (JPG, PNG, GIF, WebP)");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image is too large - keep it under 5 MB");
      return;
    }
    setImageUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.success || !json.url) throw new Error(json.message || "Upload failed");
      setForm((f) => ({ ...f, image: json.url }));
      toast.success("Diagram attached");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload the image");
    } finally {
      setImageUploading(false);
      if (imageFileRef.current) imageFileRef.current.value = "";
    }
  };

  const handleSubmit = async (stay = false) => {
    if (!form.subject) { toast.error("Select a subject"); return; }
    if (!form.text.trim()) { toast.error("Enter the question text"); return; }

    // A28 - THEORY: no options; the marking guide travels in modelAnswer
    if (form.type === "THEORY") {
      setSaving(true);
      try {
        const payload = {
          subject: form.subject,
          class: form.class === "all" ? "" : form.class,
          type: "THEORY",
          text: form.text,
          options: [],
          correctIndex: 0,
          marks: form.marks,
          modelAnswer: form.modelAnswer,
          explanation: form.explanation,
          image: form.image,
          passage: form.passage, // A39-4
        };
        const res = form.id
          ? await fetch(`/api/cbt/questions/${form.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
          : await fetch("/api/cbt/questions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || "Failed to save question");
        toast.success(json.message || "Saved");
        if (!form.id && stay) {
          // A39-4: passage is deliberately KEPT on "Save & add next" - a teacher
          // creating a comprehension set pastes the passage once and types all
          // the questions that belong to it.
          setForm((f) => ({ ...f, id: undefined, text: "", modelAnswer: "", explanation: "", image: "" }));
        } else {
          setDialogOpen(false);
        }
        loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to save question");
      } finally {
        setSaving(false);
      }
      return;
    }

    const options = form.type === "TRUE_FALSE"
      ? TRUE_FALSE_OPTIONS
      : form.options.map((o) => o.trim()).filter(Boolean);

    if (options.length < 2) { toast.error("Provide at least 2 options"); return; }
    if (form.correctIndex >= options.length) { toast.error("Select a correct option"); return; }

    setSaving(true);
    try {
      const payload = {
        subject: form.subject,
        class: form.class === "all" ? "" : form.class,
        type: form.type,
        text: form.text,
        options,
        correctIndex: form.correctIndex,
        marks: form.marks,
        modelAnswer: "",
        explanation: form.explanation,
        image: form.image,
        passage: form.passage, // A39-4
      };
      const res = form.id
        ? await fetch(`/api/cbt/questions/${form.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        : await fetch("/api/cbt/questions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to save question");
      toast.success(json.message || "Saved");

      if (!form.id && stay) {
        // Fast entry: keep subject / class / type / marks, clear the rest
        setForm((f) => ({
          ...f,
          id: undefined,
          text: "",
          options: f.type === "TRUE_FALSE" ? [...TRUE_FALSE_OPTIONS] : ["", "", "", ""],
          correctIndex: 0,
          explanation: "",
          image: "",
        }));
        loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
      } else {
        setDialogOpen(false);
        loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save question");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/cbt/questions/${deleteTarget.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to delete");
      toast.success("Question deleted");
      setDeleteTarget(null);
      loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete");
    }
  };

  // -- Bulk delete --
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = questions.length > 0 && questions.every((q) => selectedIds.has(q.id));
  const someSelected = selectedIds.size > 0 && !allSelected;

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(questions.map((q) => q.id)));
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      const res = await fetch("/api/cbt/questions/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Bulk delete failed");
      const deleted = json.data?.deleted ?? 0;
      const skipped = json.data?.skipped ?? 0;
      toast.success(
        skipped > 0
          ? `Deleted ${deleted} question(s) - ${skipped} skipped (linked to exams)`
          : `Deleted ${deleted} question(s)`
      );
      setBulkConfirmOpen(false);
      setSelectedIds(new Set());
      loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Bulk delete failed");
    } finally {
      setBulkDeleting(false);
    }
  };

  // -- Bulk import --
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      toast.success(`Loaded ${file.name} - check the preview below`);
    } catch {
      toast.error("Could not read that file");
    }
    if (importFileRef.current) importFileRef.current.value = "";
  };

  const downloadTemplate = () => {
    const blob = new Blob([TEMPLATE_CSV], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cbt-questions-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const parsedImport = parseQuestions(importText);

  const handleImport = async () => {
    if (!importSubject) { toast.error("Select a subject for the imported questions"); return; }
    if (parsedImport.questions.length === 0) {
      toast.error(parsedImport.errors[0] || "No valid questions found - paste rows or upload a CSV");
      return;
    }
    setImporting(true);
    try {
      const res = await fetch("/api/cbt/questions/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: importSubject,
          class: importClass === "all" ? "" : importClass,
          questions: parsedImport.questions,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Import failed");
      toast.success(json.message || "Import complete");
      setImportOpen(false);
      setImportText("");
      loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  // -- AI generate --
  // A30-B2 - load the school's Scheme of Work topics for this subject + class
  const loadTopicsFromScheme = async () => {
    if (!genSubject) { toast.error("Select a subject first"); return; }
    if (genClass === "all") { toast.error("Select a class first - the scheme of work is per subject & class"); return; }
    setSchemeLoading(true);
    try {
      const params = new URLSearchParams({ subject: genSubject, class: genClass });
      const res = await fetch(`/api/scheme-of-work?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Failed to load scheme of work");
      const rows = (json.data || []) as { week: string; topic: string }[];
      const topics = Array.from(new Set(rows.map((r) => (r.topic || "").trim()).filter(Boolean)));
      if (topics.length === 0) {
        toast.info("No Scheme of Work found for this subject & class - add one in AI Assistant -> Scheme of Work, or type topics manually");
        return;
      }
      setGenTopic(topics.join("\n"));
      toast.success(`Loaded ${topics.length} topic(s) from your Scheme of Work - the AI will also see the week-by-week content`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load scheme of work");
    } finally {
      setSchemeLoading(false);
    }
  };

  const handleGenerate = async () => {
    if (!genSubject) { toast.error("Select a subject"); return; }
    if (!genTopic.trim() && genClass === "all") { toast.error("Enter a topic (or select a class with a Scheme of Work)"); return; }
    if (!genTopic.trim() && genClass !== "all") {
      // A30-B2 - no topics typed: the server fills them from the Scheme of Work
      toast.info("Topics left empty - the AI will generate from your Scheme of Work for this subject & class");
    }
    // A36 - "both" mode: the teacher picks the EXACT objective + theory counts
    const objN = parseInt(genObjCount, 10) || 0;
    const thN = parseInt(genTheoryCount, 10) || 0;
    const n = genQType === "both" ? objN + thN : parseInt(genCount, 10) || 10;
    if (n < 1) {
      toast.error(genQType === "both" ? "Enter how many objective and/or theory questions you want" : "Pick how many questions to generate");
      return;
    }
    setGenerating(true);
    const batches = Math.max(1, Math.ceil(n / 10));
    setGenStatus(
      n > 10
        ? `Contacting AI - ${n} questions in ${batches} batch(es), this can take up to a minute...`
        : "Contacting AI..."
    );
    setGenResults([]);
    try {
      const res = await fetch("/api/cbt/questions/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: genSubject,
          class: genClass === "all" ? "" : genClass,
          topic: genTopic,
          difficulty: genDifficulty,
          count: n,
          qType: genQType, // A35 - "both" | "objective" | "theory"
          ...(genQType === "both" ? { objCount: objN, theoryCount: thN } : {}), // A36 - custom split
          diagrams: genDiagrams, // A36 - diagram-based questions
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Generation failed");
      const questions = (json.data?.questions || []) as {
        text: string;
        type?: string;
        options?: string[];
        correctIndex?: number;
        marks?: number;
        modelAnswer?: string;
        explanation?: string;
        diagram?: string; // A36 - description of the diagram to draw
      }[];
      // A34 - map both shapes: MCQ (options + correctIndex) and THEORY (modelAnswer + marks)
      setGenResults(questions.map((q) => (
        q.type === "THEORY"
          ? {
            text: q.text,
            type: "THEORY" as const,
            options: [],
            correctIndex: -1,
            marks: Math.max(1, Math.min(100, Number(q.marks) || 5)),
            modelAnswer: q.modelAnswer || "",
            explanation: "",
            diagram: q.diagram || "", // A36
            selected: true,
          }
          : {
            text: q.text,
            type: "MCQ" as const,
            options: q.options || [],
            correctIndex: Number.isInteger(q.correctIndex) ? Number(q.correctIndex) : 0,
            marks: 1,
            modelAnswer: "",
            explanation: q.explanation || "",
            diagram: q.diagram || "", // A36
            selected: true,
          }
      )));
      setGenEditIdx(null);
      setGenRemaining(typeof json.data?.remaining === "number" ? json.data.remaining : null);
      toast.success(json.message || `Generated ${questions.length} question(s) - review below`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Generation failed");
    } finally {
      setGenerating(false);
      setGenStatus("");
    }
  };

  const toggleGenQuestion = (i: number) => {
    setGenResults((rs) => rs.map((q, qi) => (qi === i ? { ...q, selected: !q.selected } : q)));
  };

  // A34 - inline editing of generated questions before they are saved
  const updateGenQuestion = (i: number, patchQ: Partial<ParsedQuestion>) => {
    setGenResults((rs) => rs.map((q, qi) => (qi === i ? { ...q, ...patchQ } : q)));
  };

  const updateGenOption = (i: number, oi: number, value: string) => {
    setGenResults((rs) =>
      rs.map((q, qi) => {
        if (qi !== i) return q;
        const options = [...q.options];
        options[oi] = value;
        return { ...q, options };
      })
    );
  };

  const handleSaveGenerated = async () => {
    const selected = genResults.filter((q) => q.selected);
    if (selected.length === 0) { toast.error("Tick at least one question"); return; }
    setSavingGen(true);
    try {
      const res = await fetch("/api/cbt/questions/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: genSubject,
          class: genClass === "all" ? "" : genClass,
          questions: selected.map((q) => ({
            text: q.text,
            type: q.type,
            options: q.options,
            correctIndex: q.correctIndex,
            marks: q.marks,
            modelAnswer: q.modelAnswer || "",
            explanation: q.explanation,
            passage: q.passage || "", // A39-4
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "Import failed");
      toast.success(json.message || "Questions added to the bank");
      setGenOpen(false);
      setGenResults([]);
      // Topic list is kept on purpose - teachers generate batch after batch
      // from the same syllabus topic list (the AI avoids existing questions).
      loadQuestions({ subject: fSubject, class: fClass, type: fType, search });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setSavingGen(false);
    }
  };

  const setOption = (i: number, value: string) => {
    setForm((f) => {
      const options = [...f.options];
      options[i] = value;
      return { ...f, options };
    });
  };

  const activeFilterCount = [fSubject, fClass, fType].filter((v) => v !== "all").length;

  return (
    <div className="space-y-4">
      {/* Stats + filters row */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1 px-2.5 py-1">          <FileQuestion className="size-3.5" /> {stats.total} total
        </Badge>
        <Badge variant="outline" className="px-2.5 py-1">{stats.mcqCount} MCQ</Badge>
        <Badge variant="outline" className="px-2.5 py-1">{stats.tfCount} True/False</Badge>
        <Badge variant="outline" className="px-2.5 py-1">{stats.theoryCount ?? 0} Theory</Badge>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search questions..."
              className="w-52 pl-8"
            />
          </div>
          <Select value={fSubject} onValueChange={setFSubject}>
            <SelectTrigger className="w-40"><SelectValue placeholder="Subject" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All subjects</SelectItem>
              {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={fClass} onValueChange={setFClass}>
            <SelectTrigger className="w-36"><SelectValue placeholder="Class" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All classes</SelectItem>
              {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={fType} onValueChange={setFType}>
            <SelectTrigger className="w-32"><SelectValue placeholder="Type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="MCQ">MCQ</SelectItem>
              <SelectItem value="TRUE_FALSE">True/False</SelectItem>
              <SelectItem value="THEORY">Theory</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => { setGenSubject(fSubject !== "all" ? fSubject : ""); setGenClass(fClass); setGenResults([]); setGenOpen(true); }}>
            <Sparkles className="size-4 text-violet-600" /> Generate with AI
          </Button>
          {selectedIds.size > 0 && (
            <Button variant="destructive" onClick={() => setBulkConfirmOpen(true)} disabled={bulkDeleting}>
              <Trash2 className="size-4" /> Delete selected ({selectedIds.size})
            </Button>
          )}
          <Button variant="outline" onClick={() => { setImportSubject(fSubject !== "all" ? fSubject : ""); setImportClass(fClass); setImportOpen(true); }}>
            <Upload className="size-4" /> Bulk Import
          </Button>
          <Button onClick={openCreate}>
            <Plus className="size-4" /> Add Question
          </Button>
        </div>
      </div>

      {/* Table */}
      <Card className="border shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading questions...
            </div>
          ) : questions.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <FileQuestion className="size-10 text-muted-foreground/40" />
              <p className="text-sm font-medium">
                {activeFilterCount > 0 || search ? "No questions match your filters" : "The question bank is empty"}
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                {activeFilterCount > 0 || search
                  ? "Try clearing the filters or adjusting your search."
                  : "Add your first question - it becomes a reusable asset for every future exam."}
              </p>
              <Button size="sm" className="mt-2" onClick={openCreate}><Plus className="size-4" /> Add Question</Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allSelected ? true : someSelected ? "indeterminate" : false}
                        onCheckedChange={toggleSelectAll}
                        aria-label="Select all questions"
                      />
                    </TableHead>
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>Question</TableHead>
                    <TableHead className="hidden md:table-cell">Subject</TableHead>
                    <TableHead className="hidden md:table-cell">Class</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-center">Marks</TableHead>
                    <TableHead className="w-20 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {questions.map((q, i) => (
                    <TableRow key={q.id} className={selectedIds.has(q.id) ? "bg-muted/50" : undefined}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(q.id)}
                          onCheckedChange={() => toggleSelect(q.id)}
                          aria-label={`Select question ${i + 1}`}
                        />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                      <TableCell className="max-w-sm">
                        <p className="truncate text-sm font-medium">
                          {q.text}
                          {q.passage && (
                            <Badge variant="outline" className="ml-1.5 px-1.5 text-[10px] text-sky-600" title="Has a reading passage">
                              <BookOpen className="size-3" />
                            </Badge>
                          )}
                          {q.image && (
                            <Badge variant="outline" className="ml-1.5 px-1.5 text-[10px] text-muted-foreground" title="Has a diagram/image">
                              <ImageIcon className="size-3" />
                            </Badge>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {q.type === "THEORY"
                            ? <span className="italic">{q.modelAnswer ? `Marking guide: ${q.modelAnswer}` : "Theory - no marking guide set"}</span>
                            : q.options.map((o, oi) => (
                              <span key={oi} className={oi === q.correctIndex ? "font-semibold text-emerald-600" : ""}>
                                {String.fromCharCode(65 + oi)}. {o}{oi < q.options.length - 1 ? "  |  " : ""}
                              </span>
                            ))}
                        </p>
                      </TableCell>
                      <TableCell className="hidden text-sm md:table-cell">{q.subject}</TableCell>
                      <TableCell className="hidden text-sm md:table-cell">{q.class || "Any"}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={q.type === "MCQ" ? "bg-sky-50 text-sky-700" : q.type === "THEORY" ? "bg-amber-50 text-amber-700" : "bg-violet-50 text-violet-700"}>
                          {q.type === "MCQ" ? "MCQ" : q.type === "THEORY" ? "Theory" : "True/False"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center text-sm">{q.marks}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" className="size-8" onClick={() => openEdit(q)} title="Edit">
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="size-8 text-red-600 hover:text-red-700" onClick={() => setDeleteTarget(q)} title="Delete">
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit Question" : "Add Question"}</DialogTitle>
            <DialogDescription>
              Questions live in a reusable bank - tag them by subject &amp; class, then pick them in any exam.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Subject *</Label>
                <Select value={form.subject || undefined} onValueChange={(v) => setForm((f) => ({ ...f, subject: v }))}>
                  <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                  <SelectContent>
                    {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Class</Label>
                <Select value={form.class || "all"} onValueChange={(v) => setForm((f) => ({ ...f, class: v }))}>
                  <SelectTrigger><SelectValue placeholder="Any class" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any class</SelectItem>
                    {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Question type</Label>
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm((f) => ({ ...f, type: v as FormState["type"], options: v === "TRUE_FALSE" ? [...TRUE_FALSE_OPTIONS] : ["", "", "", ""], correctIndex: 0 }))}
                  disabled={!!form.id}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MCQ">Multiple Choice</SelectItem>
                    <SelectItem value="TRUE_FALSE">True / False</SelectItem>
                    <SelectItem value="THEORY">Theory (typed answer)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Marks</Label>
                <Input
                  type="number" min={1} max={100} value={form.marks}
                  onChange={(e) => setForm((f) => ({ ...f, marks: Math.max(1, Number(e.target.value) || 1) }))}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Question text *</Label>
              <Textarea
                rows={3}
                value={form.text}
                onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))}
                placeholder="What is the value of x if 2x + 6 = 14?"
              />
            </div>

            {/* A39-4 - reading passage (comprehension) */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <BookOpen className="size-3.5 text-sky-600" />
                <Label>Passage (optional - comprehension)</Label>
              </div>
              <Textarea
                rows={6}
                value={form.passage}
                onChange={(e) => setForm((f) => ({ ...f, passage: e.target.value }))}
                placeholder={"Paste the reading passage here ONLY for questions that belong to it.\n\nEvery question with the same passage shows the passage above it during the exam. Leave empty for normal questions."}
              />
              <p className="text-xs text-muted-foreground">
                Comprehension exams: paste the passage once, then use "Save &amp; add next" for every question on that passage - the passage stays in the box while the question text clears.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Diagram / image (optional)</Label>
              {form.image ? (
                <div className="relative inline-block rounded-lg border bg-muted/30 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={form.image} alt="Question diagram" className="max-h-40 rounded" />
                  <button
                    type="button"
                    className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-red-600 text-white shadow hover:bg-red-700"
                    onClick={() => setForm((f) => ({ ...f, image: "" }))}
                    title="Remove image"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : (
                <div>
                  <Button type="button" variant="outline" size="sm" onClick={() => imageFileRef.current?.click()} disabled={imageUploading}>
                    {imageUploading ? <Loader2 className="size-4 animate-spin" /> : <ImageIcon className="size-4" />}
                    Attach image
                  </Button>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Perfect for maths drawings, geometry diagrams, graphs or tables - students see it with the question (JPG/PNG, max 5 MB).
                  </p>
                </div>
              )}
              <input ref={imageFileRef} type="file" accept="image/*" className="hidden" onChange={handleImageFile} />
            </div>

            {form.type === "THEORY" ? (
              <div className="space-y-1.5">
                <Label>Marking guide / expected answer (for the teacher)</Label>
                <Textarea
                  rows={4}
                  value={form.modelAnswer}
                  onChange={(e) => setForm((f) => ({ ...f, modelAnswer: e.target.value }))}
                  placeholder="Key points the answer must contain - shown to the teacher when grading the student's typed answer."
                />
                <p className="text-xs text-muted-foreground">
                  Theory questions are answered by typing. They are NOT auto-graded - the subject teacher marks them
                  in the Submissions tab before scores can be pushed to results.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Label>{form.type === "TRUE_FALSE" ? "Options (fixed)" : "Options *"}</Label>
                {form.type === "TRUE_FALSE" ? (
                  <div className="grid grid-cols-2 gap-2">
                    {TRUE_FALSE_OPTIONS.map((opt, i) => (
                      <div key={opt} className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                        <Checkbox checked={form.correctIndex === i} onCheckedChange={() => setForm((f) => ({ ...f, correctIndex: i }))} />
                        {opt}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {form.options.map((opt, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Checkbox
                          checked={form.correctIndex === i}
                          onCheckedChange={() => setForm((f) => ({ ...f, correctIndex: i }))}
                          title="Mark as correct"
                        />
                        <Input
                          value={opt}
                          onChange={(e) => setOption(i, e.target.value)}
                          placeholder={`Option ${String.fromCharCode(65 + i)}`}
                        />
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">Tick the checkbox of the correct option.</p>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Explanation (optional)</Label>
              <Textarea
                rows={2}
                value={form.explanation}
                onChange={(e) => setForm((f) => ({ ...f, explanation: e.target.value }))}
                placeholder="Shown to students after submission"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            {!form.id && (
              <Button variant="secondary" onClick={() => handleSubmit(true)} disabled={saving} title="Save and keep this subject & class for the next question">
                Save &amp; add next
              </Button>
            )}
            <Button onClick={() => handleSubmit(false)} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {form.id ? "Save changes" : "Add question"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AI generate dialog */}
      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Generate Practice Questions (AI)</DialogTitle>
            <DialogDescription>
              AI writes original JAMB/WAEC-style questions - Objective (auto-graded MCQs), Theory (Paper 2 style with marking guides) or both together in one batch. Nothing is copied from real past papers, and it skips what is already in your bank. Review before saving: edit any wording, answer or marks, then tick exactly what gets imported.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Question type to generate</Label>
              <Select
                value={genQType}
                onValueChange={(v) => { setGenQType(v); setGenResults([]); setGenEditIdx(null); }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="both">Objective + Theory together (one complete paper)</SelectItem>
                  <SelectItem value="objective">Objective only (MCQ) - answered by picking options</SelectItem>
                  <SelectItem value="theory">Theory only - WAEC Paper 2 style with marking guides</SelectItem>
                </SelectContent>
              </Select>
              {genQType === "both" && (
                <p className="text-xs text-muted-foreground">
                  One click builds a full paper: type the EXACT number of objective (Section A) and theory (Section B) questions you want below. Edit any question before saving.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Subject *</Label>
                <Select value={genSubject || undefined} onValueChange={setGenSubject}>
                  <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                  <SelectContent>
                    {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Class</Label>
                <Select value={genClass} onValueChange={setGenClass}>
                  <SelectTrigger><SelectValue placeholder="Any class" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any class</SelectItem>
                    {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>Topic(s) *</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  onClick={loadTopicsFromScheme}
                  disabled={schemeLoading || generating}
                  title="Pull topics from the school's Scheme of Work for this subject & class"
                >
                  {schemeLoading ? <Loader2 className="size-3 animate-spin" /> : <BookOpen className="size-3" />}
                  Load from Scheme of Work
                </Button>
              </div>
              <Textarea
                value={genTopic}
                onChange={(e) => setGenTopic(e.target.value)}
                rows={3}
                placeholder={"One topic per line, or comma-separated. e.g.\nQuadratic equations\nWord problems\nFactorisation"}
              />
              <p className="text-xs text-muted-foreground">
                Multiple topics are spread across the batch automatically. Reusing the same topic list for the next batch is fine - the AI is shown your existing bank questions and writes NEW ones (duplicates are dropped automatically).{genClass !== "all" ? " Leave this empty to generate straight from your Scheme of Work for this subject & class." : ""}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Difficulty</Label>
                <Select value={genDifficulty} onValueChange={setGenDifficulty}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Easy">Easy - recall</SelectItem>
                    <SelectItem value="Medium">Medium - JAMB/WAEC standard</SelectItem>
                    <SelectItem value="Hard">Hard - analysis</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {genQType === "both" ? (
                <>
                  {/* A36 - teacher-defined split: exact objective + theory counts */}
                  <div className="space-y-1.5">
                    <Label>Objective count (Section A)</Label>
                    <Input
                      type="number" min={0} max={70} value={genObjCount}
                      onChange={(e) => setGenObjCount(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Theory count (Section B)</Label>
                    <Input
                      type="number" min={0} max={70} value={genTheoryCount}
                      onChange={(e) => setGenTheoryCount(e.target.value)}
                    />
                    <p className="text-[11px] text-muted-foreground">Total (objective + theory) is capped at 70 per batch.</p>
                  </div>
                </>
              ) : (
                <div className="space-y-1.5">
                  <Label>How many</Label>
                  <Select value={genCount} onValueChange={setGenCount}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {["5", "10", "15", "20", "30", "40", "50", "60", "70"].map((n) => <SelectItem key={n} value={n}>{n} questions</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* A36 - diagram-based questions (AI describes the diagram, teacher attaches the image) */}
            <div className="space-y-1.5">
              <Label>Diagram questions</Label>
              <Select value={genDiagrams} onValueChange={setGenDiagrams}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No diagrams - plain questions only</SelectItem>
                  <SelectItem value="objective">Some diagrams in OBJECTIVE questions</SelectItem>
                  <SelectItem value="theory">Some diagrams in THEORY questions</SelectItem>
                  <SelectItem value="both">Some diagrams in BOTH objective &amp; theory</SelectItem>
                </SelectContent>
              </Select>
              {genDiagrams !== "none" && (
                <p className="text-xs text-muted-foreground">
                  The AI writes some questions that depend on a diagram ("The diagram below shows ...") and describes exactly what to draw. Each one gets a "Diagram needed" note - review it, save, then attach the real image on the question (Edit -&gt; image) and it prints on the paper automatically.
                </p>
              )}
            </div>

            {generating && (
              <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> {genStatus || "Generating..."}
              </div>
            )}

            {genResults.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Review {genResults.length} generated question(s)</p>
                  <p className="text-xs text-muted-foreground">Untick any you don&apos;t want - Edit fixes wording, answers or marks</p>
                </div>
                <div className="max-h-80 space-y-2 overflow-y-auto rounded-lg border p-2">
                  {genResults.map((q, i) => (
                    <div key={i} className={`rounded-md border p-2.5 text-sm ${q.selected ? "" : "opacity-50"}`}>
                      {genEditIdx === i ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <Badge variant="outline" className={q.type === "THEORY" ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700"}>
                              {q.type === "THEORY" ? "Theory" : "MCQ"} - editing
                            </Badge>
                            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setGenEditIdx(null)}>Done</Button>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Question text</Label>
                            <Textarea rows={3} value={q.text} onChange={(e) => updateGenQuestion(i, { text: e.target.value })} />
                          </div>
                          {q.diagram ? (
                            <div className="space-y-1">
                              <Label className="text-xs">Diagram to draw (attach the image after saving)</Label>
                              <Textarea rows={2} value={q.diagram} onChange={(e) => updateGenQuestion(i, { diagram: e.target.value })} />
                            </div>
                          ) : null}
                          {q.type === "THEORY" ? (
                            <>
                              <div className="space-y-1">
                                <Label className="text-xs">Marking guide / expected answer</Label>
                                <Textarea rows={3} value={q.modelAnswer || ""} onChange={(e) => updateGenQuestion(i, { modelAnswer: e.target.value })} />
                              </div>
                              <div className="flex items-center gap-2">
                                <Label className="text-xs">Marks</Label>
                                <Input type="number" min={1} max={100} className="h-8 w-24" value={q.marks} onChange={(e) => updateGenQuestion(i, { marks: Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)) })} />
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="space-y-1.5">
                                <Label className="text-xs">Options - tick the correct one</Label>
                                {q.options.map((o, oi) => (
                                  <div key={oi} className="flex items-center gap-2">
                                    <Checkbox checked={q.correctIndex === oi} onCheckedChange={() => updateGenQuestion(i, { correctIndex: oi })} />
                                    <Input className="h-8" value={o} onChange={(e) => updateGenOption(i, oi, e.target.value)} placeholder={`Option ${String.fromCharCode(65 + oi)}`} />
                                  </div>
                                ))}
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Explanation (optional)</Label>
                                <Input value={q.explanation} onChange={(e) => updateGenQuestion(i, { explanation: e.target.value })} />
                              </div>
                            </>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start gap-2">
                            <Checkbox checked={q.selected} onCheckedChange={() => toggleGenQuestion(i)} className="mt-0.5" />
                            <p className="font-medium leading-snug">{i + 1}. {q.text}</p>
                          </div>
                          {q.type === "THEORY" ? (
                            <div className="mt-1.5 space-y-1 pl-6">
                              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                                <Badge variant="outline" className="bg-amber-50 text-amber-700">Theory</Badge>
                                {q.marks} mark(s)
                              </span>
                              {q.modelAnswer ? <p className="text-xs text-muted-foreground"><span className="font-semibold">Marking guide:</span> {q.modelAnswer}</p> : null}
                            </div>
                          ) : (
                            <>
                              <div className="mt-1.5 grid gap-0.5 pl-6 text-xs text-muted-foreground">
                                {q.options.map((o, oi) => (
                                  <span key={oi} className={oi === q.correctIndex ? "font-semibold text-emerald-600" : ""}>
                                    {String.fromCharCode(65 + oi)}. {o}{oi === q.correctIndex ? "  [ok]" : ""}
                                  </span>
                                ))}
                              </div>
                              {q.explanation ? <p className="mt-1 pl-6 text-xs italic text-muted-foreground">{q.explanation}</p> : null}
                            </>
                          )}
                          {q.diagram ? (
                            <p className="mt-1 pl-6 text-xs text-amber-700">
                              <span className="font-semibold">Diagram needed:</span> {q.diagram} - attach the image on the question after saving
                            </p>
                          ) : null}
                          <div className="mt-1 pl-6">
                            <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={() => setGenEditIdx(genEditIdx === i ? null : i)}>
                              <Pencil className="size-3" /> Edit
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="sm:justify-between">
            <span className="text-xs text-muted-foreground">
              {genRemaining !== null ? `${genRemaining} AI batch(es) left today` : ""}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setGenOpen(false)} disabled={generating}>Close</Button>
              <Button variant="secondary" onClick={handleGenerate} disabled={generating || savingGen || !genSubject || !genTopic.trim()}>
                {generating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                Generate
              </Button>
              <Button onClick={handleSaveGenerated} disabled={generating || savingGen || genResults.filter((q) => q.selected).length === 0}>
                {savingGen ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                Add {genResults.filter((q) => q.selected).length || ""} to bank
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Bulk Import Questions</DialogTitle>
            <DialogDescription>
              Upload a CSV file (in Excel use File, Save As, CSV) or paste rows. Every imported question gets the subject &amp; class chosen below.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Subject *</Label>
                <Select value={importSubject || undefined} onValueChange={setImportSubject}>
                  <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                  <SelectContent>
                    {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Class</Label>
                <Select value={importClass} onValueChange={setImportClass}>
                  <SelectTrigger><SelectValue placeholder="Any class" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any class</SelectItem>
                    {classes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => importFileRef.current?.click()}>
                <Upload className="size-3.5" /> Upload CSV file
              </Button>
              <input
                ref={importFileRef}
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={handleImportFile}
              />
              <Button variant="ghost" size="sm" onClick={downloadTemplate}>
                <FileDown className="size-3.5" /> Download template
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label>Or paste rows (question, type, A, B, C, D, correct, marks, passage)</Label>
              <Textarea
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                className="font-mono text-xs"
                placeholder={'What is 2 + 2?,MCQ,3,4,5,6,B,1\nThe sun is a star.,TF,,,,,True,1'}
              />
              <p className="text-xs text-muted-foreground">
                  Columns: question, type (MCQ/TF), options A-D, correct (A/B/C/D or True/False), marks (default 1), passage (optional last column - the reading passage, quote it if it contains commas; line breaks are kept). The type column is optional - question,A,B,C,D,correct also works, and True/False-only rows import as TF. Separators comma, semicolon and Tab are auto-detected.
              </p>
            </div>

            {importText.trim() && (
              <div className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <span className="font-semibold text-emerald-600">{parsedImport.questions.length} ready</span>
                {parsedImport.errors.length > 0 && (
                  <span className="text-red-600"> | {parsedImport.errors.length} problem row(s): {parsedImport.errors.slice(0, 3).join(", ")}{parsedImport.errors.length > 3 ? "..." : ""}</span>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)} disabled={importing}>Cancel</Button>
            <Button onClick={handleImport} disabled={importing || parsedImport.questions.length === 0}>
              {importing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              Import {parsedImport.questions.length > 0 ? parsedImport.questions.length : ""} question{parsedImport.questions.length === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this question?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.text.slice(0, 120)}...
              <br /><br />
              Questions linked to an exam cannot be deleted - remove them from the exam first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={handleDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk delete confirm */}
      <AlertDialog open={bulkConfirmOpen} onOpenChange={setBulkConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedIds.size} selected question{selectedIds.size === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes every ticked question from the bank.
              <br /><br />
              Questions linked to an exam cannot be deleted - they will be skipped automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={handleBulkDelete}
              disabled={bulkDeleting}
            >
              {bulkDeleting ? "Deleting..." : `Delete ${selectedIds.size}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}