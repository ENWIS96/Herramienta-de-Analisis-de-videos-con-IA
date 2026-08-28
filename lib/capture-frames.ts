import type { Chapter } from "@/lib/types";

function waitForSeeked(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("No se pudo posicionar el video para la captura."));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
  });
}

async function captureFrame(
  video: HTMLVideoElement,
  seconds: number
): Promise<string> {
  const duration = Number.isFinite(video.duration) ? video.duration : seconds;
  const target = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.05));
  video.currentTime = target;
  await waitForSeeked(video);

  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("El navegador no pudo crear el contexto de captura.");
  }
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

export async function captureChapterFrames(
  objectUrl: string,
  chapters: Chapter[]
): Promise<string[]> {
  if (chapters.length === 0) {
    return [];
  }

  const video = document.createElement("video");
  video.src = objectUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("No se pudo cargar el video para extraer capturas."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("error", onError);
  });

  const frames: string[] = [];
  for (const chapter of chapters) {
    frames.push(await captureFrame(video, chapter.seconds));
  }

  video.removeAttribute("src");
  video.load();
  return frames;
}
