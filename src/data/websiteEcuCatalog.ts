import { ECU_MODULE_SPECS } from './ecuPartCatalog';

export type WebsiteFuelType = 'PETROL' | 'DIESEL' | 'TCU';

export type WebsiteBrandId =
  | 'kia_hyundai'
  | 'vag'
  | 'bmw'
  | 'renault'
  | 'nissan'
  | 'mercedes'
  | 'fiat'
  | 'ford'
  | 'volvo'
  | 'porsche'
  | 'jlr'
  | 'honda'
  | 'chevrolet'
  | 'opel'
  | 'toyota'
  | 'peugeot'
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

export type CustomOptionKey =
  | 'stage1'
  | 'pops'
  | 'hardcut'
  | 'rpm'
  | 'speed'
  | 'idle'
  | 'fan';

export type AutoOptionKey =
  | 'immo'
  | 'dpf'
  | 'egr'
  | 'lambda'
  | 'adblue'
  | 'dtc';

export interface WebsiteBrandMeta {
  id: WebsiteBrandId;
  name: string;
  selectedYearlyUsd: number;
  selectedMonthlyUsd: number;
}

export interface WebsiteEcuEntry {
  id: string;
  code: string;
  brandId: WebsiteBrandId;
  brandName: string;
  fuel: WebsiteFuelType;
  isNew?: boolean;
  workspaceEcuId?: string;
  moduleCode?: string;
  partNumber?: string;
  calibrationNumber?: string;
  vehicleLabel?: string;
  mcu?: string;
  manufacturer?: string;
  customPrices: Partial<Record<CustomOptionKey, number>>;
  autoPrices: Partial<Record<AutoOptionKey, number>>;
}

export const CUSTOM_OPTION_META: {
  key: CustomOptionKey;
  label: string;
  shortLabel: string;
  imageUrl: string;
  description: string;
}[] = [
  {
    key: 'stage1',
    label: 'Stage 1',
    shortLabel: 'Stage 1',
    imageUrl: '/assets/ztune/tune-stage.png',
    description: 'More power and torque with a ready Stage 1 map.',
  },
  {
    key: 'pops',
    label: 'Pops & Crackle',
    shortLabel: 'Pops & Crackle',
    imageUrl: '/assets/ztune/tune-pops.png',
    description: 'Exhaust pops on overrun, with adjustable RPM window.',
  },
  {
    key: 'hardcut',
    label: 'Hard Cut',
    shortLabel: 'Hard Cut',
    imageUrl: '/assets/ztune/tune-hardcut.png',
    description: 'Aggressive rev-limiter cut for a sharp, sporty sound.',
  },
  {
    key: 'rpm',
    label: 'RPM Limiter',
    shortLabel: 'RPM Limiter',
    imageUrl: '/assets/ztune/tune-rpm.png',
    description: 'Set a new maximum engine RPM.',
  },
  {
    key: 'speed',
    label: 'Speed Limiter',
    shortLabel: 'Speed Limiter',
    imageUrl: '/assets/ztune/tune-speed.png',
    description: 'Change or raise the top speed limit.',
  },
  {
    key: 'idle',
    label: 'Idle',
    shortLabel: 'Idle',
    imageUrl: '/assets/ztune/tune-idle.png',
    description: 'Adjust the engine idle speed.',
  },
  {
    key: 'fan',
    label: 'Fan Temp',
    shortLabel: 'Fan Temp',
    imageUrl: '/assets/ztune/tune-fan.png',
    description: 'Set the temperature the cooling fan turns on.',
  },
];

export const AUTO_OPTION_META: {
  key: AutoOptionKey;
  label: string;
  description: string;
}[] = [
  {
    key: 'immo',
    label: 'IMMO OFF',
    description: 'Disable the immobilizer.',
  },
  {
    key: 'dpf',
    label: 'DPF OFF',
    description: 'Remove the diesel particulate filter.',
  },
  {
    key: 'egr',
    label: 'EGR OFF',
    description: 'Disable exhaust gas recirculation.',
  },
  {
    key: 'lambda',
    label: 'Lambda OFF',
    description: 'Turn off the rear O2 sensor.',
  },
  {
    key: 'adblue',
    label: 'AdBlue OFF',
    description: 'Disable the AdBlue / SCR system.',
  },
  {
    key: 'dtc',
    label: 'DTC OFF',
    description: 'Turn off selected fault codes.',
  },
];

export const WEBSITE_BRANDS: WebsiteBrandMeta[] = [
  { id: 'kia_hyundai', name: 'Kia / Hyundai', selectedYearlyUsd: 330, selectedMonthlyUsd: 55 },
  { id: 'vag', name: 'VAG', selectedYearlyUsd: 260, selectedMonthlyUsd: 44 },
  { id: 'bmw', name: 'BMW', selectedYearlyUsd: 290, selectedMonthlyUsd: 49 },
  { id: 'renault', name: 'Renault', selectedYearlyUsd: 220, selectedMonthlyUsd: 38 },
  { id: 'nissan', name: 'Nissan', selectedYearlyUsd: 220, selectedMonthlyUsd: 38 },
  { id: 'mercedes', name: 'Mercedes', selectedYearlyUsd: 210, selectedMonthlyUsd: 36 },
  { id: 'fiat', name: 'Fiat / Alfa / Iveco', selectedYearlyUsd: 220, selectedMonthlyUsd: 38 },
  { id: 'ford', name: 'Ford', selectedYearlyUsd: 210, selectedMonthlyUsd: 36 },
  { id: 'volvo', name: 'Volvo', selectedYearlyUsd: 165, selectedMonthlyUsd: 28 },
  { id: 'porsche', name: 'Porsche', selectedYearlyUsd: 240, selectedMonthlyUsd: 40 },
  { id: 'jlr', name: 'Jaguar / Land Rover', selectedYearlyUsd: 230, selectedMonthlyUsd: 39 },
  { id: 'honda', name: 'Honda / Acura', selectedYearlyUsd: 165, selectedMonthlyUsd: 28 },
  { id: 'mazda', name: 'Mazda', selectedYearlyUsd: 180, selectedMonthlyUsd: 30 },
  { id: 'mitsubishi', name: 'Mitsubishi', selectedYearlyUsd: 180, selectedMonthlyUsd: 30 },
  { id: 'subaru', name: 'Subaru', selectedYearlyUsd: 180, selectedMonthlyUsd: 30 },
  { id: 'suzuki', name: 'Suzuki', selectedYearlyUsd: 165, selectedMonthlyUsd: 28 },
  { id: 'chevrolet', name: 'Chevrolet', selectedYearlyUsd: 195, selectedMonthlyUsd: 33 },
  { id: 'opel', name: 'Opel', selectedYearlyUsd: 195, selectedMonthlyUsd: 33 },
  { id: 'toyota', name: 'Toyota', selectedYearlyUsd: 195, selectedMonthlyUsd: 33 },
  { id: 'peugeot', name: 'Peugeot', selectedYearlyUsd: 180, selectedMonthlyUsd: 30 },
  { id: 'isuzu', name: 'Isuzu', selectedYearlyUsd: 120, selectedMonthlyUsd: 20 },
  { id: 'china', name: 'China', selectedYearlyUsd: 120, selectedMonthlyUsd: 20 },
  { id: 'jeep', name: 'Jeep', selectedYearlyUsd: 95, selectedMonthlyUsd: 16 },
  { id: 'dodge', name: 'Dodge', selectedYearlyUsd: 95, selectedMonthlyUsd: 16 },
  { id: 'chrysler', name: 'Chrysler', selectedYearlyUsd: 95, selectedMonthlyUsd: 16 },
  { id: 'commercial', name: 'Heavy Duty / Multi', selectedYearlyUsd: 290, selectedMonthlyUsd: 49 },
];

type PricePreset =
  | 'petrol_modern'
  | 'petrol_mid'
  | 'petrol_econ'
  | 'petrol_euro_hi'
  | 'petrol_bmw'
  | 'petrol_bmw_no_immo'
  | 'petrol_hitachi'
  | 'petrol_hitachi_no_immo'
  | 'petrol_gm'
  | 'petrol_gpec'
  | 'petrol_no_immo'
  | 'diesel_full'
  | 'diesel_no_immo'
  | 'diesel_md1'
  | 'diesel_md1_no_immo'
  | 'diesel_legacy'
  | 'diesel_legacy_no_immo'
  | 'diesel_mid'
  | 'diesel_pcr'
  | 'toyota_petrol'
  | 'toyota_diesel_gen12'
  | 'toyota_diesel_gen3'
  | 'tcu_dq';

const CUSTOM_PRESETS: Record<PricePreset, Partial<Record<CustomOptionKey, number>>> = {
  petrol_modern: { stage1: 22, pops: 15, rpm: 7, speed: 7, idle: 6, fan: 7 },
  petrol_mid: { stage1: 16, pops: 12, rpm: 5, speed: 5, idle: 4, fan: 5 },
  petrol_econ: { stage1: 12, pops: 9, rpm: 4, speed: 4, idle: 3, fan: 4 },
  petrol_euro_hi: { stage1: 24, pops: 18, hardcut: 12, rpm: 7, speed: 7, idle: 6, fan: 7 },
  petrol_bmw: { stage1: 24, pops: 18, rpm: 7, speed: 7, idle: 6, fan: 7 },
  petrol_bmw_no_immo: { stage1: 20, pops: 15, rpm: 6, speed: 6, idle: 5, fan: 6 },
  petrol_hitachi: { stage1: 15, pops: 10 },
  petrol_hitachi_no_immo: { stage1: 15, pops: 10 },
  petrol_gm: { stage1: 18, pops: 12, rpm: 6, speed: 6, idle: 5, fan: 6 },
  petrol_gpec: { stage1: 20, pops: 14, rpm: 6, speed: 6, idle: 5 },
  petrol_no_immo: { stage1: 18, pops: 12, rpm: 5, speed: 5, idle: 4, fan: 5 },
  diesel_full: { stage1: 20, hardcut: 12, rpm: 6, speed: 6, idle: 5, fan: 6 },
  diesel_no_immo: { stage1: 20, hardcut: 12, rpm: 6, speed: 6, idle: 5, fan: 6 },
  diesel_md1: { stage1: 30, hardcut: 15, rpm: 9, speed: 9, idle: 7, fan: 8 },
  diesel_md1_no_immo: { stage1: 30, hardcut: 15, rpm: 9, speed: 9, idle: 7, fan: 8 },
  diesel_legacy: { stage1: 10, hardcut: 7, rpm: 3, speed: 3, idle: 3, fan: 3 },
  diesel_legacy_no_immo: { stage1: 10, hardcut: 7, rpm: 3, speed: 3, idle: 3, fan: 3 },
  diesel_mid: { stage1: 16, hardcut: 10, rpm: 5, speed: 5, idle: 4, fan: 5 },
  diesel_pcr: { stage1: 18, hardcut: 10, rpm: 5, speed: 5, idle: 4, fan: 5 },
  toyota_petrol: { stage1: 18, pops: 12, hardcut: 10, rpm: 5, speed: 5, idle: 4, fan: 5 },
  toyota_diesel_gen12: { stage1: 18, hardcut: 10, rpm: 5, speed: 5, idle: 4, fan: 5 },
  toyota_diesel_gen3: { stage1: 24, hardcut: 12, rpm: 7, idle: 5, fan: 6 },
  tcu_dq: { stage1: 22 },
};

const AUTO_PRESETS: Record<PricePreset, Partial<Record<AutoOptionKey, number>>> = {
  petrol_modern: { immo: 14, lambda: 7, dtc: 7 },
  petrol_mid: { immo: 10, lambda: 5, dtc: 5 },
  petrol_econ: { immo: 8, lambda: 4, dtc: 3 },
  petrol_euro_hi: { immo: 15, lambda: 7, dtc: 7 },
  petrol_bmw: { immo: 14, lambda: 7, dtc: 7 },
  petrol_bmw_no_immo: { lambda: 5, dtc: 4 },
  petrol_hitachi: { immo: 10, dtc: 4 },
  petrol_hitachi_no_immo: { dtc: 4 },
  petrol_gm: { immo: 12, lambda: 6, dtc: 5 },
  petrol_gpec: { lambda: 5, dtc: 4 },
  petrol_no_immo: { lambda: 5, dtc: 4 },
  diesel_full: { immo: 14, dpf: 10, egr: 8, lambda: 7, adblue: 10, dtc: 7 },
  diesel_no_immo: { dpf: 10, egr: 8, lambda: 7, adblue: 10, dtc: 7 },
  diesel_md1: { immo: 20, dpf: 15, egr: 12, lambda: 10, adblue: 15, dtc: 10 },
  diesel_md1_no_immo: { dpf: 15, egr: 12, lambda: 10, adblue: 15, dtc: 10 },
  diesel_legacy: { immo: 7, egr: 5, lambda: 4, dtc: 3 },
  diesel_legacy_no_immo: { egr: 5, lambda: 4, dtc: 3 },
  diesel_mid: { immo: 10, dpf: 8, egr: 6, lambda: 5, adblue: 8, dtc: 5 },
  diesel_pcr: { immo: 10, dpf: 8, egr: 6, lambda: 5, dtc: 4 },
  toyota_petrol: { immo: 10, lambda: 5, dtc: 5 },
  toyota_diesel_gen12: { immo: 12, dpf: 9, egr: 7, lambda: 6, adblue: 8, dtc: 6 },
  toyota_diesel_gen3: { immo: 14, dpf: 12, egr: 10, lambda: 8, adblue: 12, dtc: 8 },
  tcu_dq: { dtc: 7 },
};

interface CompactRow {
  code: string;
  brand: WebsiteBrandId;
  fuel: WebsiteFuelType;
  preset: PricePreset;
  isNew?: boolean;
  workspaceEcuId?: string;
  partNumber?: string;
  calibrationNumber?: string;
  vehicleLabel?: string;
  mcu?: string;
  manufacturer?: string;
}

const BRAND_NAME_MAP = Object.fromEntries(
  WEBSITE_BRANDS.map((b) => [b.id, b.name])
) as Record<WebsiteBrandId, string>;

// Exact 130 ECUs across 15 brands (25 marked isNew: true)
const RAW_ECUS: CompactRow[] = [
  // 1. Kia / Hyundai — 29 ECUs (5 NEW)
  { code: 'CPEGD0.3', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_modern', workspaceEcuId: 'CPEDG.3' },
  { code: 'CPEGD2.20.1', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'CPEGD2.20.2', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'CPEGD2.20.3', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'CPEGD2.20.4', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'DCM3.7', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'EDC15C2', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_legacy' },
  { code: 'EDC15C7', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_legacy' },
  { code: 'EDC16C39', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_mid' },
  { code: 'EDC17C57', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_full' },
  {
    code: 'EDC17CP14',
    brand: 'kia_hyundai',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    workspaceEcuId: 'EDC17CP14',
  },
  { code: 'MD1CS012', brand: 'kia_hyundai', fuel: 'DIESEL', preset: 'diesel_md1', isNew: true },
  { code: 'MED17.9.21', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid', workspaceEcuId: 'MED17.9.21' },
  {
    code: 'MEDG17.9.8',
    brand: 'kia_hyundai',
    fuel: 'PETROL',
    preset: 'petrol_mid',
    workspaceEcuId: 'MEDG17.9.8',
  },
  { code: 'MEG17.9.12', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid', workspaceEcuId: 'MEG17.9.12' },
  { code: 'MEG17.9.2', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'MG7.9.8', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ', workspaceEcuId: 'MG7.9.8' },
  { code: 'MT86', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ' },
  { code: 'SIM2K-140', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ' },
  { code: 'SIM2K-141', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ' },
  {
    code: 'SIM2K-240',
    brand: 'kia_hyundai',
    fuel: 'PETROL',
    preset: 'petrol_mid',
    workspaceEcuId: 'SIM2K-240',
  },
  { code: 'SIM2K-241', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'SIM2K-242', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid' },
  {
    code: 'SIM2K-250',
    brand: 'kia_hyundai',
    fuel: 'PETROL',
    preset: 'petrol_mid',
    workspaceEcuId: 'SIM2K-250',
  },
  { code: 'SIM2K-260', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_mid', isNew: true },
  { code: 'SIM2K-340', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ' },
  { code: 'SIM2K-341', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ' },
  { code: 'SIM2K-43', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ', isNew: true },
  { code: 'SIM2K-47', brand: 'kia_hyundai', fuel: 'PETROL', preset: 'petrol_econ', isNew: true },

  // 2. VAG — 15 ECUs (1 NEW)
  { code: 'DCM3.7', brand: 'vag', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'DQ200', brand: 'vag', fuel: 'TCU', preset: 'tcu_dq' },
  {
    code: 'EDC17C46',
    brand: 'vag',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    workspaceEcuId: 'EDC17C46',
  },
  { code: 'EDC17C54', brand: 'vag', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'EDC17C64', brand: 'vag', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'EDC17C74', brand: 'vag', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'ME17.5.26', brand: 'vag', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'MED17.5', brand: 'vag', fuel: 'PETROL', preset: 'petrol_euro_hi' },
  {
    code: 'MED17.5.2',
    brand: 'vag',
    fuel: 'PETROL',
    preset: 'petrol_euro_hi',
    workspaceEcuId: 'MED17.5.2',
  },
  { code: 'MED17.5.21', brand: 'vag', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'MED17.5.25', brand: 'vag', fuel: 'PETROL', preset: 'petrol_modern' },
  { code: 'MED17.5.5', brand: 'vag', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'MED9', brand: 'vag', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'PCR2.1', brand: 'vag', fuel: 'DIESEL', preset: 'diesel_pcr', workspaceEcuId: 'PCR2.1' },
  { code: 'SIMOS18', brand: 'vag', fuel: 'PETROL', preset: 'petrol_euro_hi' },

  // 3. BMW — 18 ECUs (1 NEW)
  { code: 'EDC17C50', brand: 'bmw', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'MEVD17.2', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.2', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.3', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.4', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.5', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.6', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.8', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.9', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MEVD17.2.G', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw' },
  { code: 'MG1CS003', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_euro_hi', isNew: true },
  { code: 'MSD80', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },
  { code: 'MSD81', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },
  { code: 'MSD85', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },
  { code: 'MSD87', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },
  { code: 'MSV70', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'MSV80', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },
  { code: 'MSV90', brand: 'bmw', fuel: 'PETROL', preset: 'petrol_bmw_no_immo' },

  // 4. Renault — 12 ECUs (0 NEW)
  { code: 'EDC17C42', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'EMS3110', brand: 'renault', fuel: 'PETROL', preset: 'petrol_econ' },
  { code: 'EMS3120', brand: 'renault', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'EMS3125', brand: 'renault', fuel: 'PETROL', preset: 'petrol_mid', workspaceEcuId: 'EMS3125' },
  { code: 'EMS3150', brand: 'renault', fuel: 'PETROL', preset: 'petrol_no_immo' },
  { code: 'EMS3155', brand: 'renault', fuel: 'PETROL', preset: 'petrol_no_immo' },
  { code: 'SID305', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'SID306', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_pcr' },
  { code: 'SID307', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'SID309', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'SID310', brand: 'renault', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'V40/V42', brand: 'renault', fuel: 'PETROL', preset: 'petrol_mid', workspaceEcuId: 'V40-V42' },

  // 5. Nissan — 12 ECUs (Hitachi SH7055 IMMO strictly preserved)
  {
    code: 'Hitachi GEN2',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH72533',
    partNumber: 'BED301 / 23710-4BA2B',
    calibrationNumber: '23710-4BA2B',
    mcu: 'Renesas SH72533 · 2 MB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH7055',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi_no_immo',
    workspaceEcuId: 'HITACHI SH7055',
    partNumber: 'MEC32-240 / A56-T98',
    calibrationNumber: '23710-8J500',
    mcu: 'Renesas SH7055F · 512 KB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH7058',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH7058',
    partNumber: 'MEC93-610 / A56-B83',
    calibrationNumber: '23710-3TA1A',
    mcu: 'Renesas SH7058 · 1 MB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH7059',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH7059',
    partNumber: 'MEC107-110 / 23710-1AA0A',
    calibrationNumber: '23710-1AA0A',
    mcu: 'Renesas SH7059 · 1.5 MB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH72531',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH72531',
    partNumber: 'BED401-100 / 23710-4BA0A',
    calibrationNumber: '23710-4BA0A',
    mcu: 'Renesas SH72531 · 1.25 MB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH7253X',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH7253X',
    partNumber: 'BED431-100 / 23710-6CA0B',
    calibrationNumber: '23710-6CA0B',
    mcu: 'Renesas SH72531 / SH72533',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi SH72543',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI SH72543',
    partNumber: 'BED501-100 / 23710-5AA2A',
    calibrationNumber: '23710-5AA2A',
    mcu: 'Renesas SH72543 · 2 MB',
    manufacturer: 'Hitachi',
  },
  {
    code: 'Hitachi Gen3 RH850',
    brand: 'nissan',
    fuel: 'PETROL',
    preset: 'petrol_hitachi',
    workspaceEcuId: 'HITACHI RH850',
    partNumber: '23703-6CA3A / BED590',
    calibrationNumber: '23710-6CF0A',
    mcu: 'Renesas RH850 R7F701205 · 4 MB',
    manufacturer: 'Hitachi',
  },
  { code: 'EMS3110', brand: 'nissan', fuel: 'PETROL', preset: 'petrol_hitachi' },
  { code: 'EMS3120', brand: 'nissan', fuel: 'PETROL', preset: 'petrol_hitachi' },
  { code: 'EMS3125', brand: 'nissan', fuel: 'PETROL', preset: 'petrol_hitachi', workspaceEcuId: 'EMS3125' },
  { code: 'EMS3150', brand: 'nissan', fuel: 'PETROL', preset: 'petrol_hitachi' },
  { code: 'EMS3155', brand: 'nissan', fuel: 'PETROL', preset: 'petrol_hitachi' },

  // 6. Mercedes — 8 ECUs (0 NEW)
  { code: 'CRD2', brand: 'mercedes', fuel: 'DIESEL', preset: 'diesel_mid' },
  { code: 'CRD3', brand: 'mercedes', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'EDC17C66', brand: 'mercedes', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'EDC17CP10', brand: 'mercedes', fuel: 'DIESEL', preset: 'diesel_mid' },
  {
    code: 'EDC17CP46',
    brand: 'mercedes',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    workspaceEcuId: 'EDC17CP46',
  },
  { code: 'MED17.7.1', brand: 'mercedes', fuel: 'PETROL', preset: 'petrol_modern' },
  {
    code: 'MED17.7.2',
    brand: 'mercedes',
    fuel: 'PETROL',
    preset: 'petrol_modern',
    workspaceEcuId: 'MED17.7.2',
  },
  { code: 'MED17.7.3', brand: 'mercedes', fuel: 'PETROL', preset: 'petrol_modern' },

  // 7. Chevrolet — 8 ECUs (5 NEW)
  { code: 'DCM3.7', brand: 'chevrolet', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'E37', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E37' },
  { code: 'E38', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', workspaceEcuId: 'ACDELCO E38' },
  { code: 'E39', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', workspaceEcuId: 'ACDELCO E39' },
  { code: 'E78', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E78' },
  { code: 'E80', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E80' },
  { code: 'E83', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E83' },
  { code: 'MT86', brand: 'chevrolet', fuel: 'PETROL', preset: 'petrol_econ' },

  // 8. Opel — 8 ECUs (6 NEW)
  { code: 'DCM3.7', brand: 'opel', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'E37', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E37' },
  { code: 'E38', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E38' },
  { code: 'E39', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', workspaceEcuId: 'ACDELCO E39' },
  { code: 'E39A', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E39A' },
  { code: 'E78', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E78' },
  { code: 'E83', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', workspaceEcuId: 'ACDELCO E83' },
  { code: 'E92', brand: 'opel', fuel: 'PETROL', preset: 'petrol_gm', isNew: true, workspaceEcuId: 'ACDELCO E92' },

  // 9. Toyota — GEN1/GEN2 Petrol & Diesel GEN1/GEN2/GEN3 (+ 32 Engine Families merged below)
  {
    code: 'GEN1',
    brand: 'toyota',
    fuel: 'PETROL',
    preset: 'toyota_petrol',
    workspaceEcuId: 'DENSO 76F00XX',
    partNumber: '89661-06R40',
    calibrationNumber: '89663-06E82',
    mcu: 'NEC 76F0070 / 76F0085',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN1',
    brand: 'toyota',
    fuel: 'DIESEL',
    preset: 'toyota_diesel_gen12',
    workspaceEcuId: 'DENSO 76F00XX D4D',
    partNumber: '89661-0KS11',
    calibrationNumber: '89663-0K620',
    mcu: 'NEC 76F0070 / 76F0085',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN2',
    brand: 'toyota',
    fuel: 'PETROL',
    preset: 'toyota_petrol',
    workspaceEcuId: 'DENSO PRADO 1GR',
    partNumber: '89661-60L70',
    calibrationNumber: '89663-60E65',
    mcu: 'NEC 76F0196',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN2',
    brand: 'toyota',
    fuel: 'DIESEL',
    preset: 'toyota_diesel_gen12',
    workspaceEcuId: 'DENSO 76F0199',
    partNumber: '89661-0KU10',
    calibrationNumber: '89663-0KL91',
    mcu: 'NEC 76F0199 / 76F0219',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN2 D76F0219F1',
    brand: 'toyota',
    fuel: 'PETROL',
    preset: 'toyota_petrol',
    isNew: true,
    workspaceEcuId: 'DENSO 89663-07351',
    partNumber: '89661-07350',
    calibrationNumber: '89663-07351',
    mcu: 'Renesas D76F0219F1 (2048 KB)',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN3',
    brand: 'toyota',
    fuel: 'PETROL',
    preset: 'toyota_petrol',
    workspaceEcuId: 'DENSO R7F701202',
    partNumber: '89661-06W20',
    calibrationNumber: '89663-06Q10',
    mcu: 'Renesas R7F701202 (P5-UDS)',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN3',
    brand: 'toyota',
    fuel: 'DIESEL',
    preset: 'toyota_diesel_gen3',
    workspaceEcuId: 'DENSO 1GD R7F701202',
    partNumber: '89663-FA310-',
    calibrationNumber: '89663-FA310',
    mcu: 'Renesas R7F701202 (P5-UDS)',
    manufacturer: 'Denso',
  },
  {
    code: 'GEN4',
    brand: 'toyota',
    fuel: 'PETROL',
    preset: 'toyota_petrol',
    workspaceEcuId: 'DENSO V35A-FTS',
    partNumber: '89661-60W90',
    calibrationNumber: '89663-60Z10',
    mcu: 'Renesas R7F701202 / R7F701216 (Gen4 P5-UDS)',
    manufacturer: 'Denso',
  },

  // 10. Peugeot — Bosch ME(D)17 / MEV17 / EDC17 + Continental/Delphi
  {
    code: 'MED17.4.2',
    brand: 'peugeot',
    fuel: 'PETROL',
    preset: 'petrol_modern',
    isNew: true,
    workspaceEcuId: 'MED17.4.2',
    mcu: 'TriCore TC1767',
    manufacturer: 'Bosch',
  },
  {
    code: 'MEV17.4.2',
    brand: 'peugeot',
    fuel: 'PETROL',
    preset: 'petrol_modern',
    isNew: true,
    workspaceEcuId: 'MEV17.4.2',
    mcu: 'TriCore TC1767',
    manufacturer: 'Bosch',
  },
  {
    code: 'MED17.4.4',
    brand: 'peugeot',
    fuel: 'PETROL',
    preset: 'petrol_modern',
    isNew: true,
    workspaceEcuId: 'MED17.4.4',
    mcu: 'TriCore TC1793',
    manufacturer: 'Bosch',
  },
  {
    code: 'MEV17.4',
    brand: 'peugeot',
    fuel: 'PETROL',
    preset: 'petrol_mid',
    isNew: true,
    workspaceEcuId: 'MEV17.4',
    mcu: 'TriCore TC1766',
    manufacturer: 'Bosch',
  },
  {
    code: 'ME17.8.8',
    brand: 'peugeot',
    fuel: 'PETROL',
    preset: 'petrol_mid',
    isNew: true,
    workspaceEcuId: 'ME17.8.8',
    mcu: 'TriCore TC1728',
    manufacturer: 'Bosch',
  },
  { code: 'EDC16C34', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_mid' },
  { code: 'EDC17C10', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_full' },
  {
    code: 'EDC17C49',
    brand: 'peugeot',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    workspaceEcuId: 'EDC17C49',
    mcu: 'TriCore TC1797',
    manufacturer: 'Bosch',
  },
  { code: 'EDC17C60', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_full' },
  { code: 'SID807', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'SID807A', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_full', isNew: true },
  { code: 'DCM3.5', brand: 'peugeot', fuel: 'DIESEL', preset: 'diesel_mid' },

  // 11. Isuzu — 2 Base ECUs (+ 4HK1 added from specs)
  {
    code: '4JJ1',
    brand: 'isuzu',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    isNew: true,
    workspaceEcuId: 'TRANSTRON 4JJ1',
    partNumber: '8982451900 / 4JJ1-TCX',
    calibrationNumber: '8982451900_4JJ1',
    mcu: 'Renesas SH7058 / SH72544',
    manufacturer: 'Transtron',
  },
  {
    code: '4JK1',
    brand: 'isuzu',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    isNew: true,
    workspaceEcuId: 'TRANSTRON 4JK1',
    partNumber: '8980980662 / 4JK1-TC',
    calibrationNumber: '8980980662_4JK1',
    mcu: 'Renesas SH7058',
    manufacturer: 'Transtron',
  },

  // 12. China — 2 ECUs (0 NEW)
  { code: 'ME17.8.8', brand: 'china', fuel: 'PETROL', preset: 'petrol_mid' },
  { code: 'MED17.8.10', brand: 'china', fuel: 'PETROL', preset: 'petrol_mid' },

  // 13. Jeep
  { code: 'GPEC2', brand: 'jeep', fuel: 'PETROL', preset: 'petrol_gpec', isNew: true },
  {
    code: 'EDC17CP27',
    brand: 'jeep',
    fuel: 'DIESEL',
    preset: 'diesel_full',
    isNew: true,
    workspaceEcuId: 'EDC17CP27',
    partNumber: 'MAJ1VD53G1XX033 / 68048095AI',
    calibrationNumber: '513427 / AA951',
    vehicleLabel: 'Jeep Wrangler JK 2.8 CRD AT (2011)',
    mcu: 'TriCore TC1796',
    manufacturer: 'Bosch',
  },

  // 14. Dodge — 1 ECU (1 NEW)
  { code: 'GPEC2', brand: 'dodge', fuel: 'PETROL', preset: 'petrol_gpec', isNew: true },

  // 15. Chrysler — 1 ECU (1 NEW)
  { code: 'GPEC2', brand: 'chrysler', fuel: 'PETROL', preset: 'petrol_gpec', isNew: true },
];

function normKey(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

const SPEC_BY_NORM = new Map(
  ECU_MODULE_SPECS.flatMap((sp) => [
    [normKey(sp.moduleCode), sp] as const,
    [normKey(sp.ecuId), sp] as const,
  ])
);

const BASE_WEBSITE_ENTRIES: WebsiteEcuEntry[] = RAW_ECUS.map((row, idx) => {
  const matchedSpec =
    SPEC_BY_NORM.get(normKey(row.code)) ??
    (row.workspaceEcuId ? SPEC_BY_NORM.get(normKey(row.workspaceEcuId)) : undefined);
  return {
    id: `${row.brand}-${row.code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${row.fuel.toLowerCase()}-${idx}`,
    code: row.code,
    brandId: row.brand,
    brandName: BRAND_NAME_MAP[row.brand],
    fuel: row.fuel,
    isNew: row.isNew,
    workspaceEcuId: row.workspaceEcuId ?? matchedSpec?.ecuId,
    moduleCode: matchedSpec?.moduleCode,
    partNumber: row.partNumber ?? matchedSpec?.partNumber,
    calibrationNumber: row.calibrationNumber ?? matchedSpec?.softwareVersion,
    vehicleLabel: row.vehicleLabel ?? matchedSpec?.vehicleLabel,
    mcu: row.mcu ?? matchedSpec?.mcu,
    manufacturer: row.manufacturer ?? matchedSpec?.manufacturer,
    customPrices: CUSTOM_PRESETS[row.preset],
    autoPrices: AUTO_PRESETS[row.preset],
  };
});

// Track (brandId + normalized code) already present so every verified module appears without duplicates
const existingBrandNormKeys = new Set(
  BASE_WEBSITE_ENTRIES.flatMap((e) => {
    const keys = [`${e.brandId}:${normKey(e.code)}`];
    if (e.moduleCode) keys.push(`${e.brandId}:${normKey(e.moduleCode)}`);
    if (e.workspaceEcuId) keys.push(`${e.brandId}:${normKey(e.workspaceEcuId)}`);
    return keys;
  })
);

function pickSafePreset(
  fuel: WebsiteFuelType,
  moduleCode: string,
  fileSizeBytes: number,
  brandId?: WebsiteBrandId
): PricePreset {
  if (brandId === 'toyota') {
    if (fuel === 'PETROL') return 'toyota_petrol';
    if (fuel === 'DIESEL') {
      return fileSizeBytes >= 4_194_304 ? 'toyota_diesel_gen3' : 'toyota_diesel_gen12';
    }
  }
  if (fuel === 'TCU') return 'tcu_dq';
  if (fuel === 'DIESEL') {
    if (/^(MD1|MDG1)/.test(moduleCode)) return 'diesel_md1_no_immo';
    if (/^(EDC15|EDC7C1|DCM1)/.test(moduleCode) || fileSizeBytes <= 524288) return 'diesel_legacy_no_immo';
    return 'diesel_no_immo';
  }
  return 'petrol_no_immo';
}

const ADDED_MODULE_ENTRIES: WebsiteEcuEntry[] = ECU_MODULE_SPECS.filter(
  (spec) =>
    !existingBrandNormKeys.has(`${spec.brandId}:${normKey(spec.moduleCode)}`) &&
    !existingBrandNormKeys.has(`${spec.brandId}:${normKey(spec.ecuId)}`)
).map((spec, idx) => {
  const preset = pickSafePreset(spec.fuel, spec.moduleCode, spec.fileSizeBytes, spec.brandId);
  return {
    id: `${spec.brandId}-mod-${spec.moduleCode.toLowerCase()}-${idx}`,
    code: spec.ecuId,
    brandId: spec.brandId,
    brandName: BRAND_NAME_MAP[spec.brandId],
    fuel: spec.fuel,
    isNew: true,
    workspaceEcuId: spec.ecuId,
    moduleCode: spec.moduleCode,
    partNumber: spec.partNumber,
    calibrationNumber: spec.softwareVersion,
    vehicleLabel: spec.vehicleLabel,
    mcu: spec.mcu,
    manufacturer: spec.manufacturer,
    customPrices: CUSTOM_PRESETS[preset],
    autoPrices: AUTO_PRESETS[preset],
  };
});

export const WEBSITE_ECU_CATALOG: WebsiteEcuEntry[] = [
  ...BASE_WEBSITE_ENTRIES,
  ...ADDED_MODULE_ENTRIES,
];

export const TOTAL_ECU_COUNT = WEBSITE_ECU_CATALOG.length;
export const TOTAL_BRAND_COUNT = WEBSITE_BRANDS.length;
export const TOTAL_NEW_ECU_COUNT = WEBSITE_ECU_CATALOG.filter((e) => e.isNew).length;
export const TOTAL_TUNE_FUNCTIONS = CUSTOM_OPTION_META.length + AUTO_OPTION_META.length;

export const EUR_TO_USD_RATE = 1.086;

export function usdToEur(usd: number): number {
  if (usd <= 0) return 0;
  return Math.max(1, Math.round(usd / EUR_TO_USD_RATE));
}

export function eurToUsd(eur: number): number {
  if (eur <= 0) return 0;
  return Math.max(1, Math.round(eur * EUR_TO_USD_RATE));
}

export function countEcuOptions(entry: WebsiteEcuEntry): number {
  return (
    Object.keys(entry.customPrices).length + Object.keys(entry.autoPrices).length
  );
}
