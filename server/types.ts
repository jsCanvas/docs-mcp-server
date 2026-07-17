export type CaptureMode = 'html-snapshot';

export interface CapturedDocument {
  id: string;
  title: string;
  sourceUrl: string;
  sourceTitle: string;
  selectedText: string;
  captureMode: CaptureMode;
  snapshotPath?: string;
  snapshotSize?: number;
  html?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateDocumentInput {
  title?: string;
  sourceUrl: string;
  sourceTitle: string;
  selectedText: string;
  captureMode?: CaptureMode;
  snapshotHtml?: string;
  html?: string;
  tags?: string[];
}
