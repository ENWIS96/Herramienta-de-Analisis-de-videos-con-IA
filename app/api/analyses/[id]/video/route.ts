import { createReadStream, promises as fs } from "fs";
import { Readable } from "stream";
import { videoPath } from "@/lib/analysis-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parseRange(
  header: string,
  size: number
): { start: number; end: number } | null {
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) {
    return null;
  }

  let start = match[1] ? Number(match[1]) : Number.NaN;
  let end = match[2] ? Number(match[2]) : Number.NaN;

  if (Number.isNaN(start) && Number.isFinite(end)) {
    start = Math.max(0, size - end);
    end = size - 1;
  } else {
    end = Number.isFinite(end) ? Math.min(end, size - 1) : size - 1;
  }

  if (!Number.isFinite(start) || start < 0 || start > end || start >= size) {
    return null;
  }
  return { start, end };
}

export async function GET(
  request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id } = await context.params;
    const filePath = videoPath(id);
    const stat = await fs.stat(filePath);
    const rangeHeader = request.headers.get("range");
    const range = rangeHeader ? parseRange(rangeHeader, stat.size) : null;

    if (rangeHeader && !range) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${stat.size}` },
      });
    }

    const start = range?.start ?? 0;
    const end = range?.end ?? stat.size - 1;
    const stream = createReadStream(filePath, { start, end });
    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Content-Type": "video/mp4",
      "Content-Length": String(end - start + 1),
      "Cache-Control": "private, max-age=3600",
    });
    if (range) {
      headers.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    }

    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: range ? 206 : 200,
      headers,
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return Response.json(
      {
        error:
          code === "ENOENT"
            ? "El video no existe."
            : error instanceof Error
              ? error.message
              : "No se pudo leer el video.",
      },
      { status: code === "ENOENT" ? 404 : 400 }
    );
  }
}
