import { promises as fs } from "fs";
import { capturePath } from "@/lib/analysis-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string; index: string }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id, index: rawIndex } = await context.params;
    const index = Number.parseInt(rawIndex, 10);
    if (!Number.isInteger(index) || String(index) !== rawIndex) {
      throw new Error("Índice de captura inválido.");
    }
    const bytes = await fs.readFile(capturePath(id, index));
    return new Response(bytes, {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return Response.json(
      {
        error:
          code === "ENOENT"
            ? "La captura no existe."
            : error instanceof Error
              ? error.message
              : "No se pudo leer la captura.",
      },
      { status: code === "ENOENT" ? 404 : 400 }
    );
  }
}
