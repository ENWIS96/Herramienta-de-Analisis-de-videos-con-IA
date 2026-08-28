export const AUTO_MODEL = "auto";

export const DEFAULT_MODEL_CHAIN = [
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
];

export const RETRIES_PER_MODEL = 3;

/** Modelos que no sirven para analizar video con salida JSON (imagen, audio, embeddings, etc.). */
const EXCLUDED_NAME_PARTS = [
  "image",
  "tts",
  "audio",
  "embedding",
  "aqa",
  "veo",
  "lyria",
  "robotics",
  "live",
  "transcribe",
  "computer-use",
  "deep-research",
  "gemma",
  "nano-banana",
  "antigravity",
  "customtools",
  "omni",
];

export function isSelectableModel(
  id: string,
  supportedMethods: string[] | undefined
): boolean {
  if (!id.startsWith("gemini-")) {
    return false;
  }
  if (supportedMethods && !supportedMethods.includes("generateContent")) {
    return false;
  }
  return !EXCLUDED_NAME_PARTS.some((part) => id.includes(part));
}

export function modelLabel(id: string): string {
  const words = id
    .replace(/^gemini-/, "")
    .split("-")
    .map((part) => {
      if (/^\d/.test(part)) {
        return part;
      }
      if (part === "latest") {
        return "(último)";
      }
      if (part === "preview") {
        return "(preview)";
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    });
  return `Gemini ${words.join(" ")}`.trim();
}

/**
 * El modelo elegido va primero y la cadena por defecto queda como respaldo,
 * de modo que una sobrecarga puntual (503) no tire el análisis completo.
 */
export function resolveModelChain(
  requested: string | null | undefined,
  envModel?: string | null
): string[] {
  const head =
    requested && requested !== AUTO_MODEL ? [requested] : [envModel ?? null];
  const chain = [...head, ...DEFAULT_MODEL_CHAIN].filter(
    (model): model is string => Boolean(model)
  );
  return Array.from(new Set(chain));
}
