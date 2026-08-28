import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import {
  createPartFromUri,
  createUserContent,
  FileState,
  GoogleGenAI,
  Type,
} from "@google/genai";
import { createStoredAnalysis } from "@/lib/analysis-store";
import { RETRIES_PER_MODEL, resolveModelChain } from "@/lib/models";
import type { AnalysisResult, Chapter, ProgressEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

const MAX_FILE_BYTES = 512 * 1024 * 1024;
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;
const RETRY_BASE_DELAY_MS = 8000;

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description:
        "Resumen ejecutivo en texto plano de la demostración de Creatio.",
    },
    chapters: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          timestamp: {
            type: Type.STRING,
            description: 'Marca de tiempo en texto, por ejemplo "03:45".',
          },
          seconds: {
            type: Type.INTEGER,
            description: "Marca de tiempo en segundos numéricos, por ejemplo 225.",
          },
          moduleName: {
            type: Type.STRING,
            description:
              "Nombre de la pantalla, sección o módulo de Creatio mostrado.",
          },
          description: {
            type: Type.STRING,
            description:
              "Explicación detallada de las acciones o explicaciones dadas en ese momento.",
          },
        },
        required: ["timestamp", "seconds", "moduleName", "description"],
      },
    },
    keyTakeaways: {
      type: Type.ARRAY,
      items: {
        type: Type.STRING,
        description: "Punto clave destacado de la demostración.",
      },
    },
  },
  required: ["summary", "chapters", "keyTakeaways"],
};

const ANALYSIS_PROMPT = `Eres un analista experto en demostraciones de software Creatio (CRM/BPM).
Analiza este video de una llamada grabada (Teams, formato MP4). Identifica cada momento importante: cambio de pantalla, módulo, flujo, configuración o explicación relevante.

Devuelve únicamente el JSON solicitado con:
- summary: resumen ejecutivo claro de la demo.
- chapters: capítulos ordenados cronológicamente. Cubre toda la demo. Cada capítulo debe corresponder a un momento o módulo distinto. timestamp en mm:ss o hh:mm:ss, seconds como entero exacto para seek del reproductor, moduleName con el nombre de la pantalla/módulo, description con lo que se muestra y se explica.
- keyTakeaways: puntos clave accionables (funcionalidades, decisiones, beneficios, próximos pasos).

Sé preciso con las marcas de tiempo. No inventes módulos que no aparecen. Responde en español.`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fileStateValue(state: unknown): string {
  if (typeof state === "string") {
    return state;
  }
  if (state && typeof state === "object" && "toString" in state) {
    return String(state);
  }
  return "";
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  for (const value of [candidate.status, candidate.code]) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 400) {
      return numeric;
    }
  }
  if (typeof candidate.message === "string") {
    const match = candidate.message.match(/\b(4\d\d|5\d\d)\b/);
    if (match) {
      return Number(match[1]);
    }
  }
  return undefined;
}

/** 503/429 son sobrecargas temporales del modelo; 404 significa que ese modelo no sirve para esta cuenta. */
function isOverloaded(error: unknown): boolean {
  const status = errorStatus(error);
  return status === 429 || status === 500 || status === 503;
}

function isModelUnavailable(error: unknown): boolean {
  return errorStatus(error) === 404;
}

function errorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? "desconocido");
}

async function generateAnalysis(
  ai: GoogleGenAI,
  fileUri: string,
  mimeType: string,
  models: string[],
  emit: (event: ProgressEvent) => void
): Promise<{ text: string; model: string }> {
  const contents = createUserContent([
    createPartFromUri(fileUri, mimeType),
    ANALYSIS_PROMPT,
  ]);
  let lastError: unknown;

  for (const model of models) {
    for (let attempt = 1; attempt <= RETRIES_PER_MODEL; attempt += 1) {
      emit({
        type: "attempt",
        model,
        attempt,
        retries: RETRIES_PER_MODEL,
        state: "start",
      });

      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            responseMimeType: "application/json",
            responseSchema: ANALYSIS_SCHEMA,
          },
        });
        const text = response.text;
        if (!text) {
          throw new Error(`El modelo ${model} devolvió una respuesta vacía.`);
        }
        emit({
          type: "attempt",
          model,
          attempt,
          retries: RETRIES_PER_MODEL,
          state: "success",
        });
        return { text, model };
      } catch (error) {
        lastError = error;
        const detail = errorDetail(error);
        const status = errorStatus(error);
        const canRetry =
          isOverloaded(error) &&
          !isModelUnavailable(error) &&
          attempt < RETRIES_PER_MODEL;

        emit({
          type: "attempt",
          model,
          attempt,
          retries: RETRIES_PER_MODEL,
          state: canRetry ? "retrying" : "failed",
          message: status ? `HTTP ${status}: ${detail}` : detail,
        });

        if (!canRetry) {
          break;
        }
        await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
      }
    }
  }

  throw new Error(
    `Los modelos de Gemini están saturados o no disponibles (${models.join(", ")}). Detalle: ${errorDetail(lastError)}`
  );
}

function parseJsonResponse(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  const payload = fenced ? fenced[1] : trimmed;
  return JSON.parse(payload);
}

function normalizeChapter(raw: unknown): Chapter | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const item = raw as Record<string, unknown>;
  const moduleName =
    typeof item.moduleName === "string" ? item.moduleName.trim() : "";
  const description =
    typeof item.description === "string" ? item.description.trim() : "";
  if (!moduleName || !description) {
    return null;
  }

  let seconds = Number(item.seconds);
  let timestamp =
    typeof item.timestamp === "string" ? item.timestamp.trim() : "";

  if (!Number.isFinite(seconds) || seconds < 0) {
    seconds = parseTimestampToSeconds(timestamp);
  }
  seconds = Math.max(0, Math.round(seconds));

  if (!timestamp) {
    timestamp = formatTimestamp(seconds);
  }

  return { timestamp, seconds, moduleName, description };
}

function parseTimestampToSeconds(value: string): number {
  const parts = value.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part))) {
    return 0;
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

function formatTimestamp(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function normalizeAnalysis(raw: unknown): AnalysisResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Gemini no devolvió un JSON de análisis válido.");
  }
  const data = raw as Record<string, unknown>;
  const summary = typeof data.summary === "string" ? data.summary.trim() : "";
  const chapters = Array.isArray(data.chapters)
    ? data.chapters
        .map(normalizeChapter)
        .filter((chapter): chapter is Chapter => chapter !== null)
    : [];
  const keyTakeaways = Array.isArray(data.keyTakeaways)
    ? data.keyTakeaways.filter(
        (item): item is string => typeof item === "string" && item.trim().length > 0
      )
    : [];

  if (!summary || chapters.length === 0) {
    throw new Error("El análisis no incluye resumen o capítulos suficientes.");
  }

  return { summary, chapters, keyTakeaways };
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Falta GEMINI_API_KEY en el entorno del servidor." },
      { status: 500 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json(
      { error: "No se pudo leer el formulario. El archivo puede ser demasiado grande." },
      { status: 400 }
    );
  }

  const uploaded = formData.get("video") ?? formData.get("file");
  if (!(uploaded instanceof File)) {
    return Response.json(
      { error: "Adjunta un archivo .mp4 en el campo video." },
      { status: 400 }
    );
  }

  const isMp4 =
    uploaded.type === "video/mp4" ||
    uploaded.name.toLowerCase().endsWith(".mp4");
  if (!isMp4) {
    return Response.json(
      { error: "Solo se aceptan videos en formato .mp4." },
      { status: 400 }
    );
  }

  if (uploaded.size > MAX_FILE_BYTES) {
    return Response.json(
      { error: "El video supera el límite de 512 MB." },
      { status: 413 }
    );
  }

  const requestedModel = formData.get("model");
  const models = resolveModelChain(
    typeof requestedModel === "string" ? requestedModel : null,
    process.env.GEMINI_MODEL
  );

  const tempPath = path.join(os.tmpdir(), `${randomUUID()}.mp4`);
  const ai = new GoogleGenAI({ apiKey });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let remoteFileName: string | undefined;
      const emit = (event: ProgressEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        emit({ type: "stage", stage: "upload", message: "Subiendo el video a Gemini…" });

        const buffer = Buffer.from(await uploaded.arrayBuffer());
        await fs.writeFile(tempPath, buffer);

        const uploadedFile = await ai.files.upload({
          file: tempPath,
          config: {
            mimeType: "video/mp4",
            displayName: uploaded.name || "creatio-demo.mp4",
          },
        });

        if (!uploadedFile.name) {
          throw new Error("Gemini no devolvió el identificador del archivo subido.");
        }
        remoteFileName = uploadedFile.name;

        emit({
          type: "stage",
          stage: "processing",
          message: "Gemini está procesando el video (PROCESSING → ACTIVE)…",
        });

        const startedAt = Date.now();
        let file = uploadedFile;
        while (fileStateValue(file.state) === FileState.PROCESSING) {
          if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
            throw new Error(
              "El procesamiento del video en Gemini superó el tiempo de espera."
            );
          }
          await sleep(POLL_INTERVAL_MS);
          file = await ai.files.get({ name: remoteFileName });
        }

        if (fileStateValue(file.state) === FileState.FAILED) {
          throw new Error(
            "Gemini no pudo procesar el video. Verifica que el MP4 no esté dañado."
          );
        }

        if (fileStateValue(file.state) !== FileState.ACTIVE) {
          throw new Error(`El archivo quedó en estado ${fileStateValue(file.state)}.`);
        }

        if (!file.uri || !file.mimeType) {
          throw new Error("El archivo procesado no incluye URI o tipo MIME.");
        }

        emit({
          type: "stage",
          stage: "generating",
          message: `Generando el análisis con: ${models.join(" → ")}`,
        });

        const { text, model } = await generateAnalysis(
          ai,
          file.uri,
          file.mimeType,
          models,
          emit
        );
        const analysis = normalizeAnalysis(parseJsonResponse(text));
        const stored = await createStoredAnalysis({
          tempVideoPath: tempPath,
          originalFileName: uploaded.name,
          fileSize: uploaded.size,
          model,
          analysis,
        });
        emit({
          type: "result",
          model,
          analysisId: stored.id,
          createdAt: stored.createdAt,
          analysis,
        });
      } catch (error) {
        emit({
          type: "error",
          message:
            error instanceof Error
              ? error.message
              : "Error inesperado al analizar el video.",
        });
      } finally {
        await fs.unlink(tempPath).catch(() => undefined);
        if (remoteFileName) {
          await ai.files.delete({ name: remoteFileName }).catch(() => undefined);
        }
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
