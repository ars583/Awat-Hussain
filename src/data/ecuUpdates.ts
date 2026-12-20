import releaseMeta from './ecuReleaseMeta.json';
import { ALL_ECUS, ORIGINAL_FILES_LIBRARY } from './ecuCatalog';

export interface EcuUpdateHighlight {
  id: string;
  brand: string;
  ecu: string;
  partNumbers: string;
  fileSize: string;
  fileName: string;
  ecuId: string;
  presetId: string;
  description: string;
}

export interface ReleaseHistoryEntry {
  version: string;
  releasedAt: string;
  title: string;
  summary: string;
  items: EcuUpdateHighlight[];
}

export interface PublishedVersionManifest {
  version: string;
  buildId: string;
  builtAt: string;
  releasedAt: string;
  title: string;
  summary: string;
  ecuCount: number;
  originalFileCount: number;
  highlights: EcuUpdateHighlight[];
}

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : releaseMeta.version;

export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : releaseMeta.version;

export const CURRENT_RELEASE_META: PublishedVersionManifest = {
  version: APP_VERSION,
  buildId: APP_BUILD_ID,
  builtAt: releaseMeta.releasedAt,
  releasedAt: releaseMeta.releasedAt,
  title: releaseMeta.title,
  summary: releaseMeta.summary,
  ecuCount: ALL_ECUS.length,
  originalFileCount: ORIGINAL_FILES_LIBRARY.length,
  highlights: releaseMeta.highlights as EcuUpdateHighlight[],
};

export const RELEASE_HISTORY: ReleaseHistoryEntry[] =
  (releaseMeta.releaseHistory as ReleaseHistoryEntry[] | undefined) ?? [
    {
      version: CURRENT_RELEASE_META.version,
      releasedAt: CURRENT_RELEASE_META.releasedAt,
      title: CURRENT_RELEASE_META.title,
      summary: CURRENT_RELEASE_META.summary,
      items: CURRENT_RELEASE_META.highlights,
    },
  ];

export const CURRENT_RELEASE_STORAGE_KEY = `${CURRENT_RELEASE_META.version}:${CURRENT_RELEASE_META.releasedAt}:${ORIGINAL_FILES_LIBRARY.length}:${ALL_ECUS.length}`;
