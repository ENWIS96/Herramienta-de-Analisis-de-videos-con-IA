import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import type {
  AnalysisHistoryItem,
  AnalysisResult,
  AnalysisView,
  StoredAnalysis,
} from "@/lib/types";

const DATA_ROOT =
  process.env.ANALYSIS_DATA_DIR ??
  path.join(process.cwd(), "data", "analyses");
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new Error("Identificador de análisis inválido.");
  }
}

function analysisDirectory(id: string): string {
  assertId(id);
  return path.join(/* turbopackIgnore: true */ DATA_ROOT, id);
}

function metadataPath(id: string): string {
  return path.join(analysisDirectory(id), "analysis.json");
}

export function videoPath(id: string): string {
  return path.join(analysisDirectory(id), "video.mp4");
}

export function capturePath(id: string, index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error("Índice de captura inválido.");
  }
  return path.join(analysisDirectory(id), "captures", `${index}.jpg`);
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), "utf8");
  await fs.rename(temporary, filePath);
}

export async function readStoredAnalysis(id: string): Promise<StoredAnalysis> {
  const raw = await fs.readFile(metadataPath(id), "utf8");
  return JSON.parse(raw) as StoredAnalysis;
}

export async function createStoredAnalysis(input: {
  tempVideoPath: string;
  originalFileName: string;
  fileSize: number;
  model: string;
  analysis: AnalysisResult;
}): Promise<StoredAnalysis> {
  const id = randomUUID();
  const directory = analysisDirectory(id);
  const stored: StoredAnalysis = {
    id,
    createdAt: new Date().toISOString(),
    originalFileName: path.basename(input.originalFileName || "demo.mp4"),
    fileSize: input.fileSize,
    model: input.model,
    analysis: input.analysis,
    captureIndices: [],
  };

  await fs.mkdir(path.join(directory, "captures"), { recursive: true });
  try {
    await fs.copyFile(input.tempVideoPath, videoPath(id));
    await writeJsonAtomic(metadataPath(id), stored);
    return stored;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

export async function saveCapture(
  id: string,
  index: number,
  bytes: Uint8Array
): Promise<void> {
  const stored = await readStoredAnalysis(id);
  if (index >= stored.analysis.chapters.length) {
    throw new Error("La captura no corresponde a un capítulo existente.");
  }

  const target = capturePath(id, index);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);

  if (!stored.captureIndices.includes(index)) {
    stored.captureIndices.push(index);
    stored.captureIndices.sort((a, b) => a - b);
    await writeJsonAtomic(metadataPath(id), stored);
  }
}

export async function listStoredAnalyses(): Promise<AnalysisHistoryItem[]> {
  await fs.mkdir(DATA_ROOT, { recursive: true });
  const entries = await fs.readdir(
    /* turbopackIgnore: true */ DATA_ROOT,
    { withFileTypes: true }
  );
  const records = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && ID_PATTERN.test(entry.name))
      .map(async (entry) => {
        try {
          const stored = await readStoredAnalysis(entry.name);
          return {
            id: stored.id,
            createdAt: stored.createdAt,
            originalFileName: stored.originalFileName,
            fileSize: stored.fileSize,
            model: stored.model,
            chapterCount: stored.analysis.chapters.length,
            summary: stored.analysis.summary,
            captureCount: stored.captureIndices.length,
          } satisfies AnalysisHistoryItem;
        } catch {
          return null;
        }
      })
  );

  return records
    .filter((record): record is AnalysisHistoryItem => record !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getAnalysisView(id: string): Promise<AnalysisView> {
  const stored = await readStoredAnalysis(id);
  const captures = new Set(stored.captureIndices);
  return {
    ...stored,
    videoUrl: `/api/analyses/${id}/video`,
    captureUrls: stored.analysis.chapters.map((_, index) =>
      captures.has(index) ? `/api/analyses/${id}/captures/${index}` : null
    ),
  };
}

export async function deleteStoredAnalysis(id: string): Promise<void> {
  await fs.rm(analysisDirectory(id), { recursive: true, force: true });
}
