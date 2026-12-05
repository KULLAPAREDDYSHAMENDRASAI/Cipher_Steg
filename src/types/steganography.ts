export type NavPage = 'home' | 'encode' | 'decode';

export interface DashboardStats {
  totalEncoded: number;
  totalDecoded: number;
  maxCapacityObservedBytes: number;
  supportedFormats: string[];
  maxUploadMb: number;
  overheadBytes: number;
}

export interface InspectImageResponse {
  width: number;
  height: number;
  format: 'PNG' | 'BMP';
  totalPixels: number;
  totalChannels: number;
  totalCapacityBytes: number;
  overheadBytes: number;
  maxMessageBytes: number;
  fileSizeBytes: number;
}

export interface EncodeMetrics {
  width: number;
  height: number;
  inputFormat: 'PNG' | 'BMP';
  totalCapacityBytes: number;
  maxMessageBytes: number;
  messageBytes: number;
  packetBytes: number;
  bitsEmbedded: number;
  bitsModified: number;
  totalChannels: number;
  modificationRatePercent: number;
  mse: number;
  psnrDb: number;
  encodedPngBytes: number;
}

export interface EncodeApiResponse {
  encodedImageDataUrl: string;
  originalImageDataUrl: string;
  metrics: EncodeMetrics;
  dashboardStats: DashboardStats;
}

export interface DecodeMetrics {
  width: number;
  height: number;
  inputFormat: string;
  payloadBytes: number;
  messageBytes: number;
  detectedFormat?: string;
}

export interface DecodeApiResponse {
  message: string;
  metrics: DecodeMetrics;
  dashboardStats: DashboardStats;
}

export interface ToastNotice {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}
