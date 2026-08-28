import { saveCapture } from "@/lib/analysis-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CAPTURE_BYTES = 10 * 1024 * 1024;

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    const { id } = await context.params;
    const formData = await request.formData();
    const captures = formData.getAll("captures");

    if (captures.length === 0) {
      return Response.json(
        { error: "No se recibieron capturas." },
        { status: 400 }
      );
    }

    let saved = 0;
    for (const item of captures) {
      if (!(item instanceof File)) {
        continue;
      }
      const index = Number.parseInt(item.name.replace(/\.jpe?g$/i, ""), 10);
      if (
        !Number.isInteger(index) ||
        item.size === 0 ||
        item.size > MAX_CAPTURE_BYTES ||
        !["image/jpeg", "image/jpg"].includes(item.type)
      ) {
        throw new Error(`Captura inválida: ${item.name}`);
      }
      await saveCapture(id, index, new Uint8Array(await item.arrayBuffer()));
      saved += 1;
    }

    return Response.json({ saved });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    const message =
      code === "ENOENT"
        ? "El análisis solicitado no existe."
        : error instanceof Error
          ? error.message
          : "No se pudieron guardar las capturas.";
    return Response.json({ error: message }, { status: code === "ENOENT" ? 404 : 400 });
  }
}
