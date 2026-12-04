export interface PanSouLink {
  url: string;
  password: string;
  note: string;
  datetime: string;
  source: string;
  images: string[];
}

export interface PanSouSearchResult {
  configured: boolean;
  total: number;
  groups: Record<string, PanSouLink[]>;
}
