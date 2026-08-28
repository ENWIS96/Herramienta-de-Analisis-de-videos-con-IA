"use client";

import type { AnalysisHistoryItem } from "@/lib/types";
import {
  CalendarClock,
  Download,
  FileText,
  FolderOpen,
  History,
  LoaderCircle,
  Trash2,
} from "lucide-react";

type HistoryPanelProps = {
  analyses: AnalysisHistoryItem[];
  loading: boolean;
  activeId: string | null;
  openingId: string | null;
  deletingId: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function HistoryPanel({
  analyses,
  loading,
  activeId,
  openingId,
  deletingId,
  onOpen,
  onDelete,
}: HistoryPanelProps) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-slate-950/30">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-sky-300">
            <History className="h-4 w-4" />
            Análisis guardados
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Persisten en este computador aunque cierres el navegador.
          </p>
        </div>
        <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-300">
          {analyses.length}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 px-5 py-10 text-sm text-slate-400">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Cargando historial…
        </div>
      ) : analyses.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-slate-700" />
          <p className="mt-3 text-sm text-slate-400">Todavía no hay análisis guardados.</p>
          <p className="mt-1 text-xs text-slate-600">
            El próximo análisis exitoso aparecerá aquí automáticamente.
          </p>
        </div>
      ) : (
        <ul className="chapter-scroll max-h-[30rem] divide-y divide-slate-800 overflow-y-auto">
          {analyses.map((item) => {
            const active = item.id === activeId;
            return (
              <li
                key={item.id}
                className={`p-4 transition ${active ? "bg-sky-500/8" : "hover:bg-slate-950/30"}`}
              >
                <div className="flex flex-col gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-100">
                      {item.originalFileName}
                    </p>
                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                      {item.summary}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <CalendarClock className="h-3 w-3" />
                      {formatDate(item.createdAt)}
                    </span>
                    <span>{item.chapterCount} capítulos</span>
                    <span>{item.captureCount} capturas</span>
                    <span>{formatBytes(item.fileSize)}</span>
                    <span className="font-mono text-sky-400">{item.model}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onOpen(item.id)}
                      disabled={openingId === item.id}
                      className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
                    >
                      {openingId === item.id ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FolderOpen className="h-3.5 w-3.5" />
                      )}
                      Abrir
                    </button>
                    <a
                      href={`/api/analyses/${item.id}/document`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/60 hover:text-sky-300"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Word
                    </a>
                    <button
                      type="button"
                      onClick={() => onDelete(item.id)}
                      disabled={deletingId === item.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/20 px-2.5 py-1.5 text-xs text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-60"
                    >
                      {deletingId === item.id ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Eliminar
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
