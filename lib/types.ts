export type Chapter = {
  timestamp: string;
  seconds: number;
  moduleName: string;
  description: string;
};

export type AnalysisResult = {
  summary: string;
  chapters: Chapter[];
  keyTakeaways: string[];
};

export type StoredAnalysis = {
  id: string;
  createdAt: string;
  originalFileName: string;
  fileSize: number;
  model: string;
  analysis: AnalysisResult;
  captureIndices: number[];
};

export type AnalysisHistoryItem = {
  id: string;
  createdAt: string;
  originalFileName: string;
  fileSize: number;
  model: string;
  chapterCount: number;
  summary: string;
  captureCount: number;
};

export type AnalysisView = StoredAnalysis & {
  videoUrl: string;
  captureUrls: Array<string | null>;
};

export type AnalysisStage = "upload" | "processing" | "generating" | "capturing";

export type AttemptState = "start" | "retrying" | "failed" | "success";

export type ProgressEvent =
  | { type: "stage"; stage: AnalysisStage; message: string }
  | {
      type: "attempt";
      model: string;
      attempt: number;
      retries: number;
      state: AttemptState;
      message?: string;
    }
  | {
      type: "result";
      model: string;
      analysisId: string;
      createdAt: string;
      analysis: AnalysisResult;
    }
  | { type: "error"; message: string };

export type ModelOption = {
  id: string;
  label: string;
};
