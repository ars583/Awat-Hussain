export type BrandId =
  | 'kia_hyundai'
  | 'vag'
  | 'mercedes'
  | 'toyota'
  | 'bmw'
  | 'nissan'
  | 'renault'
  | 'peugeot'
  | 'fiat'
  | 'ford'
  | 'volvo'
  | 'porsche'
  | 'jlr'
  | 'honda'
  | 'chevrolet'
  | 'opel'
  | 'isuzu'
  | 'mazda'
  | 'mitsubishi'
  | 'subaru'
  | 'suzuki'
  | 'china'
  | 'jeep'
  | 'dodge'
  | 'chrysler'
  | 'commercial';
export type FuelType = 'PETROL' | 'DIESEL';
export type PlanTier = 'standard' | 'pro';
export type ChecksumStatus = 'correct' | 'incorrect';
export type ChecksumBlockStatus = 'ok' | 'bad' | 'fixed' | 'unchanged';
export type ProjectStatus = 'draft' | 'saved' | 'archived';
export type LogCategory = 'file' | 'tune' | 'solution' | 'dtc' | 'checksum' | 'checkout';
export type OrderType = 'export' | 'pro_upgrade' | 'token_pack';
export type RegistrationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type AccessState =
  | 'loading'
  | 'signed_out'
  | 'unverified'
  | 'gmail_only'
  | 'unregistered'
  | 'pending'
  | 'rejected'
  | 'suspended'
  | 'approved';

export interface CustomerRegistration {
  uid: string;
  email: string;
  fullName: string;
  workshopName: string;
  phone: string;
  country: string;
  note: string;
  status: RegistrationStatus;
  adminNote: string;
  startingTokens: number;
  reviewedBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface RegistrationFormInput {
  fullName: string;
  workshopName: string;
  phone: string;
  country: string;
  note: string;
}

export interface CustomerWalletSummary {
  uid: string;
  displayName: string;
  tokens: number;
  plan: PlanTier;
}

export type SolutionId =
  | 'immo'
  | 'dpf'
  | 'egr'
  | 'adblue'
  | 'nox'
  | 'lambda'
  | 'cat'
  | 'evap'
  | 'flaps'
  | 'tva'
  | 'maf'
  | 'torque'
  | 'start_stop'
  | 'readiness'
  | 'cold_start'
  | 'hot_start'
  | 'launch'
  | 'unlock';

export type CustomTuneKey = 'stage' | 'pops' | 'hardcut' | 'rpm' | 'speed' | 'idle' | 'fan';

export type StageLevel = 'off' | 'stage1' | 'stage1_plus' | 'stage2' | 'stage3';
export type PopsIntensity = 'mild' | 'sport' | 'aggressive';
export type HardcutMode = 'fuel' | 'ignition' | 'popcorn';

export interface CustomTunesConfig {
  stage: {
    enabled: boolean;
    level: StageLevel;
  };
  pops: {
    enabled: boolean;
    startRpm: number;
    intensity: PopsIntensity;
  };
  hardcut: {
    enabled: boolean;
    rpm: number;
    mode: HardcutMode;
  };
  rpm: {
    enabled: boolean;
    limit: number;
  };
  speed: {
    enabled: boolean;
    limitKmh: number;
    unlimited: boolean;
  };
  idle: {
    enabled: boolean;
    warmRpm: number;
    coldRpm: number;
  };
  fan: {
    enabled: boolean;
    onTempC: number;
    highTempC: number;
  };
}

export interface ChecksumBlock {
  id: string;
  label: string;
  originalHex: string;
  currentHex: string;
  expectedHex: string;
  status: ChecksumBlockStatus;
}

export interface EcuDefinition {
  id: string;
  displayName: string;
  headerTitle: string;
  brandId: BrandId;
  fuelType: FuelType;
  softwareVersion: string;
  defaultFileName: string;
  fileSizeBytes: number;
  baseSeedHex: string;
  vehicleLabel: string;
  engineLabel: string;
  totalDtcCount: number;
  baseDisabledDtcCount: number;
  blockCount: number;
  initialBlockHexes: string[];
  supportsLaunch?: boolean;
  stockHp: number;
  stockNm: number;
  /** Exact source module code stem (e.g. MED17525, IAW5SF8HW413, SIMOS1841C8) */
  moduleCode?: string;
  /** OEM hardware / Bosch / manufacturer part number reference */
  partNumber?: string;
  /** Microcontroller / processor family (e.g. TriCore TC1797, AURIX TC298) */
  mcu?: string;
  /** ECU/TCU tier-1 manufacturer (Bosch, Continental/Siemens, Delphi, Magneti Marelli, ZF, etc.) */
  manufacturer?: string;
  /** Distinguish Transmission Control Units (TCU) visually while retaining Firestore fuelType compatibility */
  moduleCategory?: 'ECU' | 'TCU';
  /** Precise architectural/generation category label (e.g. Denso Gen1 — Petrol) */
  categoryLabel?: string;
  /** Valid flash dump sizes (in bytes) for hardware compatibility verification */
  supportedFlashSizes?: number[];
  /** Verified bootloader / OBD programming protocol */
  programmingProtocol?: string;
  /** Verified checksum algorithm identifier */
  checksumAlgorithm?: string;
}

export interface BrandDefinition {
  id: BrandId;
  name: string;
  ecus: EcuDefinition[];
}

export interface SolutionDefinition {
  id: SolutionId;
  label: string;
  dtcCount: number;
  tokenCost: number;
  fuelRestriction?: FuelType;
  requiresPro?: boolean;
  requiresLaunchSupport?: boolean;
  blockIndex: number; // Which flash block (0-based) this modification touches
  patchOffsetHex: string;
  description: string;
  linkedDtcs: string[];
}

export interface CustomTuneMeta {
  key: CustomTuneKey;
  title: string;
  subtitle: string;
  imageUrl: string;
  tokenCost: number;
  blockIndex: number;
  patchOffsetHex: string;
  description: string;
}

export interface DtcRecord {
  code: string;
  manufacturerHex: string;
  description: string;
  system: string;
  addressHex: string;
  linkedSolution?: SolutionId;
  stockDisabled?: boolean;
}

export interface ActionLogItem {
  id: string;
  ownerId: string;
  projectId: string;
  timeLabel: string;
  message: string;
  category: LogCategory;
  createdAtMs: number;
}

export interface TuningProject {
  id: string;
  ownerId: string;
  brandId: BrandId;
  ecuId: string;
  fuelType: FuelType;
  softwareVersion: string;
  fileName: string;
  fileSizeBytes: number;
  baseSeedHex: string;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  disabledDtcs: string[];
  totalDtcCount: number;
  baseDisabledDtcCount: number;
  checksumStatus: ChecksumStatus;
  checksumBlocks: ChecksumBlock[];
  revisionCount: number;
  status: ProjectStatus;
  updatedAtMs: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  initials: string;
  tokens: number;
  plan: PlanTier;
  soundEnabled: boolean;
  activeProjectId: string;
}

export interface CheckoutOrder {
  id: string;
  ownerId: string;
  projectId: string;
  summary: string;
  ecuId: string;
  fileName: string;
  tokenCost: number;
  orderType: OrderType;
  status: 'completed';
  createdAtMs: number;
}

export interface OriginalFilePreset {
  id: string;
  brandId: BrandId;
  ecuId: string;
  fuelType: FuelType;
  vehicle: string;
  engine: string;
  softwareVersion: string;
  hardwareNumber: string;
  fileName: string;
  fileSizeBytes: number;
  baseSeedHex: string;
  readTool: string;
  liveDocId?: string;
  hasBinaryPayload?: boolean;
  sha256Hex?: string;
  compression?: 'gzip' | 'raw' | 'none';
  assignmentMode?: 'official' | 'variant';
  bundledAsset?: boolean;
  categoryLabel?: string;
}
