import { promises as fs } from "fs";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { capturePath } from "@/lib/analysis-store";
import type { Chapter, StoredAnalysis } from "@/lib/types";

const COLOR = {
  ink: "0F172A",
  accent: "0369A1",
  accentDark: "075985",
  accentSoft: "E0F2FE",
  muted: "64748B",
  rule: "CBD5E1",
  paper: "F8FAFC",
  white: "FFFFFF",
};

const FONT = {
  body: "Calibri",
  display: "Calibri Light",
};

/** Ancho útil en píxeles a 96 DPI para A4 con márgenes de 1080 twips. */
const CONTENT_WIDTH_PX = 520;
const TAKEAWAY_NUMBERING = "takeaways";

const NO_BORDER = {
  top: { style: BorderStyle.NONE, size: 0, color: "auto" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "auto" },
  left: { style: BorderStyle.NONE, size: 0, color: "auto" },
  right: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "auto" },
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/Bogota",
  }).format(new Date(value));
}

function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Lee el tamaño real del JPEG para conservar la proporción; sin esto Word
 * deforma o recorta la captura.
 */
function jpegSize(buffer: Buffer): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isStartOfFrame) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  return null;
}

function bodyText(
  text: string,
  options: { size?: number; color?: string; italics?: boolean } = {}
): TextRun {
  return new TextRun({
    text,
    size: options.size ?? 21,
    color: options.color ?? COLOR.ink,
    italics: options.italics,
  });
}

function timestampBadge(timestamp: string): TextRun {
  return new TextRun({
    text: `\u00A0${timestamp}\u00A0`,
    bold: true,
    size: 19,
    color: COLOR.white,
    font: FONT.body,
    shading: { type: ShadingType.CLEAR, fill: COLOR.accent, color: "auto" },
  });
}

function metadataRow(label: string, value: string, shaded: boolean): TableRow {
  return new TableRow({
    children: [
      new TableCell({
        width: { size: 32, type: WidthType.PERCENTAGE },
        shading: shaded
          ? { type: ShadingType.CLEAR, fill: COLOR.paper, color: "auto" }
          : undefined,
        margins: { top: 90, bottom: 90, left: 140, right: 140 },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({
                text: label.toUpperCase(),
                bold: true,
                size: 17,
                color: COLOR.muted,
                characterSpacing: 12,
              }),
            ],
          }),
        ],
      }),
      new TableCell({
        width: { size: 68, type: WidthType.PERCENTAGE },
        shading: shaded
          ? { type: ShadingType.CLEAR, fill: COLOR.paper, color: "auto" }
          : undefined,
        margins: { top: 90, bottom: 90, left: 140, right: 140 },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({ text: value, size: 21, color: COLOR.ink }),
            ],
          }),
        ],
      }),
    ],
  });
}

function indexRow(chapter: Chapter, index: number): TableRow {
  const shaded = index % 2 === 1;
  const shading = shaded
    ? { type: ShadingType.CLEAR, fill: COLOR.paper, color: "auto" }
    : undefined;

  return new TableRow({
    children: [
      new TableCell({
        width: { size: 14, type: WidthType.PERCENTAGE },
        shading,
        margins: { top: 80, bottom: 80, left: 120, right: 80 },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({
                text: chapter.timestamp,
                bold: true,
                size: 19,
                color: COLOR.accent,
              }),
            ],
          }),
        ],
      }),
      new TableCell({
        width: { size: 86, type: WidthType.PERCENTAGE },
        shading,
        margins: { top: 80, bottom: 80, left: 80, right: 120 },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({
                text: `${index + 1}.  ${chapter.moduleName}`,
                size: 20,
                color: COLOR.ink,
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

async function chapterFigure(
  stored: StoredAnalysis,
  index: number,
  figureNumber: number
): Promise<Paragraph[]> {
  if (!stored.captureIndices.includes(index)) {
    return [];
  }

  let data: Buffer;
  try {
    data = await fs.readFile(capturePath(stored.id, index));
  } catch {
    return [];
  }

  const size = jpegSize(data) ?? { width: 1920, height: 1080 };
  const width = CONTENT_WIDTH_PX;
  const height = Math.round((width * size.height) / size.width);
  const chapter = stored.analysis.chapters[index];

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      keepLines: true,
      // El interlineado explícito evita que Word recorte la imagen a una franja.
      spacing: { before: 160, after: 80, line: 240, lineRule: LineRuleType.AUTO },
      children: [
        new ImageRun({
          type: "jpg",
          data,
          transformation: { width, height },
          altText: {
            title: `Figura ${figureNumber}`,
            description: `${chapter.moduleName} (${chapter.timestamp})`,
            name: `figura-${figureNumber}`,
          },
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { after: 200, line: 240, lineRule: LineRuleType.AUTO },
      children: [
        new TextRun({
          text: `Figura ${figureNumber}. `,
          bold: true,
          size: 17,
          color: COLOR.muted,
        }),
        new TextRun({
          text: `${chapter.moduleName} — ${chapter.timestamp}`,
          size: 17,
          italics: true,
          color: COLOR.muted,
        }),
      ],
    }),
  ];
}

async function chapterBlocks(stored: StoredAnalysis): Promise<Paragraph[]> {
  const blocks: Paragraph[] = [];
  let figureNumber = 0;

  for (const [index, chapter] of stored.analysis.chapters.entries()) {
    blocks.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        keepNext: true,
        keepLines: true,
        children: [
          new TextRun({
            text: `${index + 1}. ${chapter.moduleName}`,
          }),
        ],
      }),
      new Paragraph({
        keepNext: true,
        spacing: { after: 140, line: 240, lineRule: LineRuleType.AUTO },
        children: [
          timestampBadge(chapter.timestamp),
          new TextRun({
            text: `\u00A0\u00A0Minuto ${chapter.timestamp} del video`,
            size: 18,
            color: COLOR.muted,
          }),
        ],
      })
    );

    const figure = await chapterFigure(stored, index, figureNumber + 1);
    if (figure.length > 0) {
      figureNumber += 1;
      blocks.push(...figure);
    }

    blocks.push(
      new Paragraph({
        alignment: AlignmentType.BOTH,
        spacing: { after: 260, line: 300, lineRule: LineRuleType.AUTO },
        children: [bodyText(chapter.description)],
      })
    );

    if (index < stored.analysis.chapters.length - 1) {
      blocks.push(
        new Paragraph({
          spacing: { after: 260, line: 120, lineRule: LineRuleType.AUTO },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR.rule },
          },
          children: [new TextRun({ text: "", size: 2 })],
        })
      );
    }
  }

  return blocks;
}

export async function buildWordReport(stored: StoredAnalysis): Promise<Buffer> {
  const chapters = await chapterBlocks(stored);
  const lastChapter =
    stored.analysis.chapters[stored.analysis.chapters.length - 1];

  const document = new Document({
    creator: "Analizador de demos Creatio",
    title: `Informe de análisis · ${stored.originalFileName}`,
    description:
      "Informe profesional generado a partir del análisis automático de una demostración de software.",
    numbering: {
      config: [
        {
          reference: TAKEAWAY_NUMBERING,
          levels: [
            {
              level: 0,
              format: "decimal",
              text: "%1.",
              alignment: AlignmentType.START,
              style: {
                run: { bold: true, color: COLOR.accent },
                paragraph: { indent: { left: 420, hanging: 280 } },
              },
            },
          ],
        },
      ],
    },
    styles: {
      default: {
        document: {
          run: { font: FONT.body, size: 21, color: COLOR.ink },
          paragraph: {
            spacing: { after: 140, line: 290, lineRule: LineRuleType.AUTO },
          },
        },
      },
      paragraphStyles: [
        {
          id: "Title",
          name: "Title",
          basedOn: "Normal",
          run: {
            size: 56,
            bold: true,
            color: COLOR.ink,
            font: FONT.display,
          },
          paragraph: {
            spacing: { after: 160, line: 280, lineRule: LineRuleType.AUTO },
          },
        },
        {
          id: "Heading1",
          name: "Heading 1",
          basedOn: "Normal",
          next: "Normal",
          quickFormat: true,
          run: { size: 32, bold: true, color: COLOR.accentDark, font: FONT.display },
          paragraph: {
            spacing: { before: 360, after: 200, line: 280, lineRule: LineRuleType.AUTO },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 8, color: COLOR.accentSoft },
            },
            keepNext: true,
          },
        },
        {
          id: "Heading2",
          name: "Heading 2",
          basedOn: "Normal",
          next: "Normal",
          quickFormat: true,
          run: { size: 26, bold: true, color: COLOR.ink, font: FONT.display },
          paragraph: {
            spacing: { before: 280, after: 100, line: 280, lineRule: LineRuleType.AUTO },
            keepNext: true,
          },
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        children: [
          new Paragraph({
            spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 30, color: COLOR.accent },
            },
            children: [new TextRun({ text: "", size: 2 })],
          }),
          new Paragraph({
            spacing: { before: 900, after: 200, line: 240, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({
                text: "INFORME DE ANÁLISIS DE VIDEO",
                bold: true,
                size: 20,
                color: COLOR.accent,
                characterSpacing: 100,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.TITLE,
            children: [
              new TextRun("Análisis de demostración de software"),
            ],
          }),
          new Paragraph({
            spacing: { after: 700, line: 300, lineRule: LineRuleType.AUTO },
            children: [
              new TextRun({
                text: stored.originalFileName,
                size: 26,
                color: COLOR.muted,
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: NO_BORDER,
            rows: [
              metadataRow("Fecha del análisis", formatDate(stored.createdAt), true),
              metadataRow("Modelo de IA", stored.model, false),
              metadataRow(
                "Momentos detectados",
                `${stored.analysis.chapters.length} capítulos`,
                true
              ),
              metadataRow(
                "Capturas incluidas",
                `${stored.captureIndices.length} imágenes`,
                false
              ),
              metadataRow("Archivo analizado", formatSize(stored.fileSize), true),
              metadataRow(
                "Último momento",
                lastChapter ? lastChapter.timestamp : "—",
                false
              ),
            ],
          }),
          new Paragraph({
            spacing: { before: 900, after: 0, line: 260, lineRule: LineRuleType.AUTO },
            border: {
              top: { style: BorderStyle.SINGLE, size: 6, color: COLOR.rule },
            },
            children: [
              new TextRun({
                text: "Documento generado automáticamente a partir de la transcripción visual y sonora del video. Las capturas corresponden al fotograma exacto de cada momento identificado.",
                size: 17,
                italics: true,
                color: COLOR.muted,
              }),
            ],
          }),
        ],
      },
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                spacing: { after: 200, line: 240, lineRule: LineRuleType.AUTO },
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR.rule },
                },
                tabStops: [{ type: "right", position: 9746 }],
                children: [
                  new TextRun({
                    text: "Análisis de demostración",
                    bold: true,
                    size: 17,
                    color: COLOR.accent,
                  }),
                  new TextRun({
                    text: `\t${stored.originalFileName}`,
                    size: 17,
                    color: COLOR.muted,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 120, after: 0, line: 240, lineRule: LineRuleType.AUTO },
                children: [
                  new TextRun({
                    text: "Página ",
                    size: 17,
                    color: COLOR.muted,
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 17,
                    bold: true,
                    color: COLOR.accent,
                  }),
                  new TextRun({ text: " de ", size: 17, color: COLOR.muted }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 17,
                    color: COLOR.muted,
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun("Resumen ejecutivo")],
          }),
          new Paragraph({
            alignment: AlignmentType.BOTH,
            shading: { type: ShadingType.CLEAR, fill: COLOR.paper, color: "auto" },
            border: {
              left: { style: BorderStyle.SINGLE, size: 18, color: COLOR.accent, space: 12 },
            },
            indent: { left: 220, right: 160 },
            spacing: { before: 120, after: 320, line: 320, lineRule: LineRuleType.AUTO },
            children: [bodyText(stored.analysis.summary, { size: 22 })],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun("Contenido")],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: NO_BORDER,
            rows: stored.analysis.chapters.map(indexRow),
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            pageBreakBefore: true,
            children: [new TextRun("Desarrollo del análisis")],
          }),
          ...chapters,
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            pageBreakBefore: true,
            children: [new TextRun("Puntos clave y conclusiones")],
          }),
          ...stored.analysis.keyTakeaways.map(
            (takeaway) =>
              new Paragraph({
                numbering: { reference: TAKEAWAY_NUMBERING, level: 0 },
                alignment: AlignmentType.BOTH,
                spacing: { after: 200, line: 310, lineRule: LineRuleType.AUTO },
                children: [bodyText(takeaway)],
              })
          ),
          new Paragraph({
            spacing: { before: 500, after: 0, line: 260, lineRule: LineRuleType.AUTO },
            border: {
              top: { style: BorderStyle.SINGLE, size: 6, color: COLOR.rule },
            },
            children: [
              new TextRun({
                text: `Fin del informe · ${stored.analysis.chapters.length} momentos analizados con ${stored.model}.`,
                size: 17,
                italics: true,
                color: COLOR.muted,
              }),
            ],
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(document);
}

export function wordFileName(originalName: string): string {
  const base = originalName
    .replace(/\.mp4$/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const date = new Date().toISOString().slice(0, 10);
  return `Informe-${base || "demo"}-${date}.docx`;
}
