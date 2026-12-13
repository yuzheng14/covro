export const previewModes = ['standard', 'custom', 'full'] as const;
export type PreviewMode = (typeof previewModes)[number];

export interface PreviewAccessSettings {
  revision: string;
  mode: PreviewMode;
  directories: string[];
}

export type SavePreviewAccess = PreviewAccessSettings & { confirmFullAccess?: boolean };
