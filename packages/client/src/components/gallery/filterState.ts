export interface FilterState {
  name: string;
  subject: string;
  uploader: string;
  dateFrom: string;
  dateTo: string;
  favoriteOnly: boolean;
  missingSubjectOnly: boolean;
  uncategorizedOnly: boolean;
  noGpsOnly: boolean;
  folder: string;
}

export const emptyFilter: FilterState = {
  name: "",
  subject: "",
  uploader: "",
  dateFrom: "",
  dateTo: "",
  favoriteOnly: false,
  missingSubjectOnly: false,
  uncategorizedOnly: false,
  noGpsOnly: false,
  folder: "",
};

export type GridSize = "sm" | "md" | "lg";

export function countActiveFilters({ dateFrom, dateTo, ...filters }: FilterState) {
  return Object.values(filters).filter(Boolean).length + Number(!!(dateFrom || dateTo));
}
