"use client";

import { captureChapterFrames } from "@/lib/capture-frames";
import { HistoryPanel } from "@/components/history-panel";
import { AUTO_MODEL, DEFAULT_MODEL_CHAIN, modelLabel } from "@/lib/models";
import type {
  AnalysisHistoryItem,
  AnalysisResult,
  AnalysisView,
  ModelOption,
  ProgressEvent,
} from "@/lib/types";
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Cpu,
  Download,
  FileVideo,
  LoaderCircle,
  Sparkles,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const MAX_CLIENT_BYTES = 512 * 1024 * 1024;
const MAX_DURATION_SECONDS = 20 * 60;

type Status =
  | { kind: "idle" }
  | { kind: "analyzing" }
  | { kind: "capturing" }
  | { kind: "error"; message: string };

type LogTone = "info" | "warn" | "error" | "success";

type LogEntry = {
  id: string;
  text: string;
  tone: LogTone;
};

const TONE_STYLES: Record<LogTone, string> = {
  info: "text-slate-300",
  warn: "text-amber-300",
  error: "text-rose-300",
  success: "text-emerald-300",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer la duración del video."));
    };
    video.src = url;
  });
}

async function persistCaptures(
  id: string,
  frames: string[]
): Promise<number> {
  const formData = new FormData();
  for (const [index, frame] of frames.entries()) {
    const blob = await fetch(frame).then((response) => response.blob());
    formData.append(
      "captures",
      new File([blob], `${index}.jpg`, { type: "image/jpeg" })
    );
  }
  const response = await fetch(`/api/analyses/${id}/captures`, {
    method: "POST",
    body: formData,
  });
  const payload = (await response.json()) as { saved?: number; error?: string };
  if (!response.ok) {
    throw new Error(payload.error || "No se pudieron guardar las capturas.");
  }
  return payload.saved ?? 0;
}

export default function Home() {
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [activeChapter, setActiveChapter] = useState<number | null>(null);

  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(AUTO_MODEL);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [usedModel, setUsedModel] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const [history, setHistory] = useState<AnalysisHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const appendLog = useCallback((text: string, tone: LogTone = "info") => {
    setLog((entries) => [
      ...entries,
      { id: crypto.randomUUID(), text, tone },
    ]);
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const response = await fetch("/api/analyses", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("No se pudo cargar el historial.");
      }
      const payload = (await response.json()) as {
        analyses?: AnalysisHistoryItem[];
      };
      setHistory(payload.analyses ?? []);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadHistory().catch(() => undefined);
    void (async () => {
      try {
        const response = await fetch("/api/models");
        if (!response.ok) {
          return;
        }
        const payload = (await response.json()) as { models?: ModelOption[] };
        if (!cancelled && payload.models?.length) {
          setModels(
            Array.from(
              new Map(payload.models.map((model) => [model.id, model])).values()
            )
          );
        }
      } catch {
        // El selector cae al modo automático si no se puede listar.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadHistory]);

  const replaceVideoUrl = useCallback((nextFile: File | null) => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (!nextFile) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(nextFile);
    objectUrlRef.current = url;
    setVideoUrl(url);
  }, []);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  const resetResults = useCallback(() => {
    setAnalysis(null);
    setFrames([]);
    setActiveChapter(null);
    setCurrentModel(null);
    setUsedModel(null);
    setAnalysisId(null);
    setLog([]);
  }, []);

  const assignFile = useCallback(
    async (nextFile: File | null) => {
      resetResults();
      setStatus({ kind: "idle" });

      if (!nextFile) {
        setFile(null);
        replaceVideoUrl(null);
        return;
      }

      const isMp4 =
        nextFile.type === "video/mp4" || nextFile.name.toLowerCase().endsWith(".mp4");
      if (!isMp4) {
        setFile(null);
        replaceVideoUrl(null);
        setStatus({ kind: "error", message: "Solo se aceptan archivos .mp4." });
        return;
      }

      if (nextFile.size > MAX_CLIENT_BYTES) {
        setFile(null);
        replaceVideoUrl(null);
        setStatus({
          kind: "error",
          message: "El archivo supera 512 MB. Comprime el video e inténtalo de nuevo.",
        });
        return;
      }

      try {
        const duration = await readVideoDuration(nextFile);
        if (Number.isFinite(duration) && duration > MAX_DURATION_SECONDS + 1) {
          setFile(null);
          replaceVideoUrl(null);
          setStatus({
            kind: "error",
            message: "El video supera los 20 minutos permitidos.",
          });
          return;
        }
      } catch {
        setStatus({
          kind: "error",
          message: "No se pudo validar la duración. Se intentará analizar de todos modos.",
        });
      }

      setFile(nextFile);
      replaceVideoUrl(nextFile);
    },
    [replaceVideoUrl, resetResults]
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLLabelElement>) => {
      event.preventDefault();
      setIsDragging(false);
      const dropped = event.dataTransfer.files[0];
      void assignFile(dropped ?? null);
    },
    [assignFile]
  );

  const seekToChapter = useCallback((index: number, seconds: number) => {
    const player = videoRef.current;
    if (!player) {
      return;
    }
    setActiveChapter(index);
    player.currentTime = seconds;
    void player.play();
  }, []);

  const openStoredAnalysis = useCallback(
    async (id: string) => {
      setOpeningId(id);
      try {
        const response = await fetch(`/api/analyses/${id}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as AnalysisView & {
          error?: string;
        };
        if (!response.ok) {
          throw new Error(payload.error || "No se pudo abrir el análisis.");
        }

        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
          objectUrlRef.current = null;
        }
        setFile(null);
        if (inputRef.current) {
          inputRef.current.value = "";
        }
        setVideoUrl(payload.videoUrl);
        setAnalysis(payload.analysis);
        setFrames(payload.captureUrls.map((url) => url ?? ""));
        setAnalysisId(payload.id);
        setUsedModel(payload.model);
        setCurrentModel(null);
        setActiveChapter(null);
        setStatus({ kind: "idle" });
        setLog([
          {
            id: crypto.randomUUID(),
            text: `Análisis restaurado desde el historial (${modelLabel(payload.model)}).`,
            tone: "success",
          },
        ]);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "No se pudo abrir el análisis.";
        setStatus({ kind: "error", message });
      } finally {
        setOpeningId(null);
      }
    },
    []
  );

  const deleteAnalysis = useCallback(
    async (id: string) => {
      const item = history.find((entry) => entry.id === id);
      if (
        !window.confirm(
          `¿Eliminar definitivamente el análisis de “${item?.originalFileName ?? "este video"}”? También se borrarán el video y las capturas.`
        )
      ) {
        return;
      }

      setDeletingId(id);
      try {
        const response = await fetch(`/api/analyses/${id}`, {
          method: "DELETE",
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(payload.error || "No se pudo eliminar el análisis.");
        }
        if (analysisId === id) {
          resetResults();
          setVideoUrl(null);
          setFile(null);
        }
        await loadHistory();
      } catch (error) {
        setStatus({
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "No se pudo eliminar el análisis.",
        });
      } finally {
        setDeletingId(null);
      }
    },
    [analysisId, history, loadHistory, resetResults]
  );

  const handleEvent = useCallback(
    async (event: ProgressEvent) => {
      if (event.type === "stage") {
        appendLog(event.message);
        return;
      }

      if (event.type === "attempt") {
        setCurrentModel(event.model);
        const label = modelLabel(event.model);
        if (event.state === "start") {
          appendLog(`${label} · intento ${event.attempt} de ${event.retries}`);
        } else if (event.state === "success") {
          appendLog(`${label} respondió correctamente.`, "success");
        } else if (event.state === "retrying") {
          appendLog(
            `${label} falló en el intento ${event.attempt} (${event.message ?? "sin detalle"}). Reintentando…`,
            "warn"
          );
        } else {
          appendLog(
            `${label} descartado: ${event.message ?? "sin detalle"}`,
            "error"
          );
        }
        return;
      }

      if (event.type === "error") {
        appendLog(event.message, "error");
        setStatus({ kind: "error", message: event.message });
        setCurrentModel(null);
        return;
      }

      setUsedModel(event.model);
      setAnalysisId(event.analysisId);
      setCurrentModel(null);
      setAnalysis(event.analysis);
      setStatus({ kind: "capturing" });
      appendLog("Extrayendo capturas de cada capítulo en el navegador…");

      if (objectUrlRef.current) {
        try {
          const captured = await captureChapterFrames(
            objectUrlRef.current,
            event.analysis.chapters
          );
          setFrames(captured);
          const saved = await persistCaptures(event.analysisId, captured);
          appendLog(
            `${saved} capturas extraídas y guardadas en el historial.`,
            "success"
          );
        } catch (error) {
          appendLog(
            error instanceof Error
              ? `El análisis quedó guardado, pero las capturas no: ${error.message}`
              : "El análisis quedó guardado, pero no se pudieron guardar las capturas.",
            "warn"
          );
        }
      }
      await loadHistory().catch(() => undefined);
      setStatus({ kind: "idle" });
    },
    [appendLog, loadHistory]
  );

  const startAnalysis = useCallback(async () => {
    if (!file || !objectUrlRef.current) {
      setStatus({ kind: "error", message: "Selecciona un video .mp4 antes de analizar." });
      return;
    }

    resetResults();
    setStatus({ kind: "analyzing" });
    appendLog(
      selectedModel === AUTO_MODEL
        ? `Modo automático: ${DEFAULT_MODEL_CHAIN.map(modelLabel).join(" → ")}`
        : `Modelo elegido: ${modelLabel(selectedModel)} (con respaldo automático)`
    );

    const formData = new FormData();
    formData.append("video", file);
    formData.append("model", selectedModel);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "El servidor no pudo completar el análisis.");
      }

      if (!response.body) {
        throw new Error("El servidor no devolvió un flujo de progreso.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) {
            continue;
          }
          await handleEvent(JSON.parse(line) as ProgressEvent);
        }
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Error inesperado durante el análisis.";
      setCurrentModel(null);
      setStatus({ kind: "error", message });
      appendLog(message, "error");
    }
  }, [appendLog, file, handleEvent, resetResults, selectedModel]);

  const busy = status.kind === "analyzing" || status.kind === "capturing";
  const headerModel = usedModel
    ? modelLabel(usedModel)
    : selectedModel === AUTO_MODEL
      ? "Selección automática de modelo"
      : modelLabel(selectedModel);

  return (
    <div className="min-h-full bg-slate-950">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(14,165,233,0.12),_transparent_55%)]" />
      <main className="relative mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-3">
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
            <Sparkles className="h-3.5 w-3.5" />
            {headerModel} · costo $0 con API key gratuita
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-50 sm:text-4xl">
            Analizador de demos Creatio
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-slate-400 sm:text-base">
            Carga una grabación de Teams en .mp4 (hasta 20 minutos). Gemini desglosa
            módulos, timestamps y puntos clave. El video se reproduce en local y cada
            capítulo salta al segundo exacto, con captura de ese momento.
          </p>
        </header>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl shadow-slate-950/40">
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDrop}
            className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
              isDragging
                ? "border-sky-400 bg-sky-500/10"
                : "border-slate-700 bg-slate-950/50 hover:border-sky-500/60"
            }`}
          >
            <div className="rounded-full bg-slate-800 p-3 text-sky-300">
              <Upload className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-100">
                Arrastra un .mp4 o haz clic para seleccionarlo
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Grabaciones de Teams · máximo 20 minutos · 512 MB
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="video/mp4,.mp4"
              className="hidden"
              onChange={(event) => {
                void assignFile(event.target.files?.[0] ?? null);
              }}
            />
          </label>

          <div className="mt-4 flex flex-col gap-2">
            <label
              htmlFor="model"
              className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-400"
            >
              <Cpu className="h-3.5 w-3.5 text-sky-400" />
              Modelo de Gemini
            </label>
            <select
              id="model"
              value={selectedModel}
              disabled={busy}
              onChange={(event) => setSelectedModel(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-md"
            >
              <option value={AUTO_MODEL}>
                Automático ({DEFAULT_MODEL_CHAIN.map(modelLabel).join(" → ")})
              </option>
              {models.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} · {option.id}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              Si el modelo elegido se satura (503) o no está disponible (404), se reintenta
              y luego se pasa a la cadena de respaldo sin volver a subir el video.
            </p>
          </div>

          {file ? (
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3 text-sm text-slate-300">
                <FileVideo className="h-5 w-5 text-sky-400" />
                <div>
                  <p className="font-medium">{file.name}</p>
                  <p className="text-xs text-slate-500">{formatBytes(file.size)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void startAnalysis()}
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
              >
                {busy ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <Clapperboard className="h-4 w-4" />
                )}
                {status.kind === "analyzing"
                  ? currentModel
                    ? `Analizando con ${modelLabel(currentModel)}…`
                    : "Subiendo y procesando…"
                  : status.kind === "capturing"
                    ? "Extrayendo capturas…"
                    : "Iniciar Análisis"}
              </button>
            </div>
          ) : null}

          {log.length > 0 ? (
            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Progreso e intentos por modelo
                </p>
                {usedModel ? (
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-xs text-emerald-300">
                    {usedModel}
                  </span>
                ) : currentModel ? (
                  <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-xs text-sky-300">
                    {currentModel}
                  </span>
                ) : null}
              </div>
              <ol className="chapter-scroll mt-3 max-h-56 space-y-1.5 overflow-y-auto text-xs">
                {log.map((entry) => (
                  <li key={entry.id} className={`flex gap-2 ${TONE_STYLES[entry.tone]}`}>
                    <span className="text-slate-600">·</span>
                    <span className="leading-5">{entry.text}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {status.kind === "error" ? (
            <p className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{status.message}</span>
            </p>
          ) : null}
        </section>

        <HistoryPanel
          analyses={history}
          loading={historyLoading}
          activeId={analysisId}
          openingId={openingId}
          deletingId={deletingId}
          onOpen={(id) => void openStoredAnalysis(id)}
          onDelete={(id) => void deleteAnalysis(id)}
        />

        {videoUrl ? (
          <section className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
            <div className="lg:sticky lg:top-6 lg:self-start">
              <div className="overflow-hidden rounded-2xl border border-slate-800 bg-black shadow-2xl shadow-black/40">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls
                  className="aspect-video w-full bg-black"
                />
              </div>
              {analysis ? (
                <p className="mt-3 text-xs text-slate-500">
                  El video se reproduce desde una URL local del navegador. Haz clic en un
                  capítulo para saltar a ese momento.
                </p>
              ) : null}
            </div>

            <div className="flex min-h-0 flex-col gap-4">
              {!analysis ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
                  {busy
                    ? "Gemini está procesando el video. Sigue el detalle de intentos en el panel de progreso."
                    : "Cuando termine el análisis, aquí verás el resumen, los capítulos con capturas y los puntos clave."}
                </div>
              ) : (
                <>
                  <article className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="text-sm font-semibold uppercase tracking-wide text-sky-300">
                        Resumen ejecutivo
                      </h2>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {usedModel ? (
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-300">
                            {usedModel}
                          </span>
                        ) : null}
                        {analysisId && status.kind !== "capturing" ? (
                          <a
                            href={`/api/analyses/${analysisId}/document`}
                            className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Descargar Word
                          </a>
                        ) : null}
                      </div>
                    </div>
                    <p className="mt-3 text-sm leading-6 text-slate-200">{analysis.summary}</p>
                  </article>

                  <article className="flex min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-900/70">
                    <div className="border-b border-slate-800 px-5 py-4">
                      <h2 className="text-sm font-semibold uppercase tracking-wide text-sky-300">
                        Capítulos y módulos
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        {analysis.chapters.length} momentos importantes · clic para reproducir
                      </p>
                    </div>
                    <ul className="chapter-scroll max-h-[38rem] space-y-3 overflow-y-auto p-4">
                      {analysis.chapters.map((chapter, index) => {
                        const selected = activeChapter === index;
                        return (
                          <li key={`${chapter.seconds}-${chapter.moduleName}-${index}`}>
                            <button
                              type="button"
                              onClick={() => seekToChapter(index, chapter.seconds)}
                              className={`w-full overflow-hidden rounded-xl border text-left transition ${
                                selected
                                  ? "border-sky-400 bg-sky-500/10"
                                  : "border-slate-800 bg-slate-950/70 hover:border-sky-500/40"
                              }`}
                            >
                              {frames[index] ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={frames[index]}
                                  alt={`Captura de ${chapter.moduleName}`}
                                  className="h-36 w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-24 items-center justify-center bg-slate-900 text-xs text-slate-500">
                                  Captura no disponible
                                </div>
                              )}
                              <div className="space-y-2 p-3">
                                <div className="flex items-center gap-2">
                                  <span className="rounded-md bg-sky-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
                                    {chapter.timestamp}
                                  </span>
                                  <span className="text-sm font-semibold text-slate-100">
                                    {chapter.moduleName}
                                  </span>
                                </div>
                                <p className="text-xs leading-5 text-slate-400">
                                  {chapter.description}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </article>

                  <article className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-sky-300">
                      Puntos clave
                    </h2>
                    <ul className="mt-3 space-y-2">
                      {analysis.keyTakeaways.map((item, index) => (
                        <li
                          key={`${index}-${item.slice(0, 24)}`}
                          className="flex items-start gap-2 text-sm leading-6 text-slate-200"
                        >
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                </>
              )}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
