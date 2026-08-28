import { readStoredAnalysis } from "@/lib/analysis-store";
import { buildWordReport, wordFileName } from "@/lib/word-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id } = await context.params;
    const analysis = await readStoredAnalysis(id);
    const document = await buildWordReport(analysis);
    const fileName = wordFileName(analysis.originalFileName);

    return new Response(new Uint8Array(document), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename=\"${fileName}\"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Content-Length": String(document.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return Response.json(
      {
        error:
          code === "ENOENT"
            ? "El análisis solicitado no existe."
            : error instanceof Error
              ? error.message
              : "No se pudo generar el documento Word.",
      },
      { status: code === "ENOENT" ? 404 : 500 }
    );
  }
}
