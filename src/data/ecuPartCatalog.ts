import { BrandDefinition, BrandId, EcuDefinition } from '../types/ztune';

export type ModuleFuelKind = 'PETROL' | 'DIESEL' | 'TCU';

export interface EcuModuleSpec {
  /** Exact source module code stem (e.g. 6HP26A, IAW5SF8HW413, SIMOS1841C8) */
  moduleCode: string;
  /** Canonical Firestore-safe ECU/TCU ID (1..40 chars, ^[a-zA-Z0-9._ -]+$) */
  ecuId: string;
  /** Properly punctuated OEM display label */
  displayName: string;
  /** Primary vehicle manufacturer group */
  brandId: BrandId;
  /** Tier-1 controller manufacturer */
  manufacturer: string;
  /** Verified OEM / Bosch / Continental hardware part number family */
  partNumber: string;
  /** Microcontroller / flash architecture */
  mcu: string;
  /** PETROL, DIESEL, or TCU (Transmission Control Unit) */
  fuel: ModuleFuelKind;
  /** Representative OEM flash read size in bytes */
  fileSizeBytes: number;
  /** Representative vehicle applications */
  vehicleLabel: string;
  /** Engine or transmission code family */
  engineLabel: string;
  /** Sample OEM software calibration reference */
  softwareVersion: string;
  stockHp: number;
  stockNm: number;
  dtcCount: number;
  blockCount: number;
  /** Extra distinctive OEM hardware/SW regex hints (optional) */
  extraPattern?: string;
  supportsLaunch?: boolean;
}

/**
 * Additional brand groups merged into CAR_BRANDS (beyond the original 11 populated workspace brands)
 * so every single ECU/TCU sits under its authentic OEM manufacturer.
 */
export const EXTRA_BRAND_HEADERS: Array<{ id: BrandId; name: string }> = [
  { id: 'fiat', name: 'Fiat / Alfa / Iveco' },
  { id: 'ford', name: 'Ford' },
  { id: 'volvo', name: 'Volvo' },
  { id: 'porsche', name: 'Porsche' },
  { id: 'jlr', name: 'Jaguar / Land Rover' },
  { id: 'honda', name: 'Honda / Acura' },
  { id: 'mazda', name: 'Mazda' },
  { id: 'mitsubishi', name: 'Mitsubishi' },
  { id: 'subaru', name: 'Subaru' },
  { id: 'suzuki', name: 'Suzuki' },
  { id: 'china', name: 'China OEM' },
  { id: 'jeep', name: 'Jeep' },
  { id: 'dodge', name: 'Dodge' },
  { id: 'chrysler', name: 'Chrysler' },
  { id: 'commercial', name: 'Heavy Duty / Multi-OEM' },
];

type CompactSpec = [
  moduleCode: string,
  ecuId: string,
  displayName: string,
  brandId: BrandId,
  manufacturer: string,
  partNumber: string,
  mcu: string,
  fuel: ModuleFuelKind,
  fileSizeKb: number,
  vehicleLabel: string,
  engineLabel: string,
  softwareVersion: string,
  hp: number,
  nm: number,
  dtc: number,
  blocks: number,
  extraPattern?: string,
  launch?: boolean,
];

const K = 1024;

/**
 * Complete, row-by-row verified 220-module ECU / TCU catalog (44 rows x 5 columns).
 * Existing workspace ECU IDs (18) are reused verbatim so saved projects stay compatible.
 */
const RAW_MODULE_SPECS: CompactSpec[] = [
  // Row 1
  ['6HP26A', '6HP26A', 'ZF 6HP26A', 'vag', 'ZF', '09L927156 / 1068-298', 'MPC555 / MPC564', 'TCU', 512, 'Audi A4/A6/A8/Q7 / VW Phaeton', '6-Speed AWD Auto (09L/09E)', '4F0910156H_0060', 335, 450, 128, 2, '09L927156|09E927156|6HP26A?'],
  ['7GTRONIC', '7GTRONIC', '7G-Tronic (722.9)', 'mercedes', 'Siemens / Continental', 'A0034460310 / VGS2-3', 'TriCore TC1766 / ST10', 'TCU', 512, 'Mercedes-Benz C/E/S/ML/GL/CLS', '7-Speed VGS-NAG2 (722.9)', '0009024906_VGS3', 306, 370, 146, 2, '7G[\\s_-]?TRONIC|VGS[23][\\s_-]?NAG2|722\\.9|A0034460310'],
  ['8GMF', 'IAW 8GMF', 'IAW 8GMF', 'fiat', 'Magneti Marelli', '51899824 / IAW8GMF.A4', 'Freescale MPC5565', 'PETROL', 2048, 'Fiat Punto/Bravo / Alfa MiTo/Giulietta', '1.4L MultiAir Turbo', '1042FA08_8GMF', 135, 206, 356, 3, 'IAW\\s*8GMF|\\b8GMF\\b|51899824'],
  ['8HP45', '8HP45', 'ZF 8HP45', 'bmw', 'ZF', '24607645 / GS8.45', 'Renesas SH72544 / TC1782', 'TCU', 2048, 'BMW F20/F30/F10/F25 / JLR', '8-Speed Automatic (8HP45)', '000018A5_8HP45', 306, 400, 162, 3, '\\b8HP45\\b|GS8\\.?45'],
  ['8HP70', '8HP70', 'ZF 8HP70', 'bmw', 'ZF', '24607647 / GS8.70', 'Renesas SH72544 / TC1782', 'TCU', 2048, 'BMW F10/F15 / Dodge / Jeep / JLR', '8-Speed Automatic (8HP70)', '000019C2_8HP70', 381, 700, 168, 3, '\\b8HP70\\b|GS8\\.?70'],

  // Row 2
  ['CM2150E', 'CM2150E', 'Cummins CM2150E', 'commercial', 'Cummins', '4309175 / 4995445', 'Freescale MPC5566', 'DIESEL', 3072, 'DAF LF / Kenworth / Yutong / Kamaz', 'ISBe / ISDe 4.5L & 6.7L', 'BBI_060812_CM2150E', 280, 970, 520, 4, 'CM2150E?|4309175|4995445'],
  ['CRD3', 'CRD3.10', 'CRD3.10 / CRD3.x', 'mercedes', 'Delphi', 'A651900 / 651902', 'TriCore TC1797', 'DIESEL', 4096, 'Mercedes-Benz C/E/GLK/Sprinter', '2.1L OM651 CDI', '6519027201_CRD3', 170, 400, 588, 4, 'CRD3'],
  ['CRD646', 'CRD.11 OM646', 'Delphi CRD.11 (OM646)', 'mercedes', 'Delphi', 'A646150 / CRD.11', 'Freescale MPC5566', 'DIESEL', 2048, 'Mercedes-Benz W204/W211/W906', '2.2L OM646 EVO CDI', '6469021800_CRD11', 170, 400, 492, 4, 'CRD[\\s._-]?646|CRD\\.11|A646150[0-9]{4}'],
  ['DCM1', 'DCM1.2', 'Delphi DCM1.2', 'renault', 'Delphi', '8200399 / 8200513', 'ST10F280', 'DIESEL', 512, 'Renault Clio/Megane/Kangoo / Dacia', '1.5L K9K dCi', '8200513076_DCM12', 86, 200, 312, 2, 'DCM\\s*1\\.?2|\\bDCM1\\b'],
  ['DCM6', 'DCM6.X', 'Delphi DCM6.x Family', 'peugeot', 'Delphi', '9809447 / DS7A-12B684', 'Freescale MPC5674F', 'DIESEL', 4096, 'PSA / Ford / VAG Multi-Model', '1.6L / 2.0L Euro 6 Diesel', '9809447980_DCM6', 150, 370, 560, 4, '\\bDCM\\s*6(?:\\.X)?\\b'],

  // Row 3
  ['DCM35', 'DCM3.5', 'Delphi DCM3.5', 'peugeot', 'Delphi', '9666912580 / AV41-12A650', 'Freescale MPC5566', 'DIESEL', 3072, 'Peugeot 308/508 / Citroen C5 / Ford', '2.0L HDi / TDCi DW10C', '9666912580_DCM35', 163, 340, 498, 4, 'DCM\\s*3\\.?5|9666912580'],
  ['DCM37', 'DCM3.7', 'Delphi DCM3.7', 'kia_hyundai', 'Delphi', '39100-2A910 / 03P906021', 'Renesas SH72513', 'DIESEL', 2048, 'Kia/Hyundai / VAG / GM / Opel', '1.2/1.4/1.6/2.0 CRDi/TDI', 'U2-14CRDI_90P_D37', 90, 220, 468, 3, 'DCM\\s*3\\.?7'],
  ['DCM61', 'DCM6.1', 'Delphi DCM6.1', 'ford', 'Delphi', 'DS7A-12A650 / FU5A-12A650', 'Freescale MPC5674F', 'DIESEL', 4096, 'Ford Focus/Mondeo/Kuga/S-Max', '2.0L TDCi DW10F', 'DS7A-14C204-DCM61', 180, 400, 548, 4, 'DCM\\s*6\\.?1|DS7A-?12A650'],
  ['DCM62', 'DCM6.2', 'Delphi DCM6.2A / 6.2V', 'vag', 'Delphi', '04L906056CL / 9811547980', 'Freescale MPC5674F', 'DIESEL', 4096, 'VW/Audi/Skoda/Seat & PSA', '1.6/2.0 TDI & 2.0 BlueHDi', '04L906056CL_DCM62', 115, 250, 574, 4, 'DCM\\s*6\\.?2[AV]?|04L906056CL'],
  ['DELCO', 'ACDELCO FAMILY', 'GM ACDelco Multi-Series', 'chevrolet', 'ACDelco / GM', '12654170 / 12644446', 'MPC5565 / MPC5566', 'PETROL', 2048, 'Chevrolet / Opel / GMC / Buick', 'E37–E98 Multi-Engine', '12654170_DELCO', 155, 215, 390, 3, '\\bAC?DELCO\\b'],

  // Row 4
  ['DL382', 'DL382', 'DL382 (0CK/0CL/0CJ)', 'vag', 'Temic / Continental', '0CK927156 / 0CL927156', 'TriCore TC1784 / MPC5566', 'TCU', 2048, 'Audi A4/A5/A6/A7/Q5 MLB Evo', '7-Speed S-Tronic Wet DCT', '4K0927155_DL382', 252, 370, 158, 3, '\\bDL382\\b|0C[KJL]927156'],
  ['DL800', 'DL800', 'DL800 (0BZ)', 'vag', 'Bosch / VAG', '4S0927156 / 0BZ300', 'TriCore TC1797', 'TCU', 2048, 'Audi R8 4S / Lamborghini Huracan', '7-Speed S-Tronic DCT (0BZ)', '4S0927156D_DL800', 610, 560, 164, 3, '\\bDL800\\b|4S0927156', true],
  ['DMEMSD87', 'DME MSD87', 'BMW DME MSD87', 'bmw', 'Continental / Siemens', '5WK93920 / 7609842', 'TriCore TC1796', 'PETROL', 2048, 'BMW F01/F02 760i / Rolls-Royce', '6.0L/6.6L N74 V12 BiTurbo', '7609842_DMEMSD87', 544, 750, 512, 4, 'DME[\\s_-]*MSD87'],
  ['DMEMSV90', 'DME MSV90', 'BMW DME MSV90', 'bmw', 'Continental / Siemens', '5WK92708 / 7626410', 'TriCore TC1796', 'PETROL', 2048, 'BMW F10/F25/E70 528i/X3', '2.5L/3.0L N52K/N52T I6', '7626410_DMEMSV90', 258, 310, 446, 3, 'DME[\\s_-]*MSV90'],
  ['DQ200', 'DQ200', 'DQ200 (0AM/0CW)', 'vag', 'Temic / VAG', '0AM927769 / 0CW927769', 'TriCore TC1766 / TC1784', 'TCU', 1536, 'VW/Audi/Skoda/Seat 1.2–1.8 TSI/TDI', '7-Speed Dry DSG (0AM/0CW)', '0CW300048A_DQ200', 150, 250, 144, 2, '\\bDQ200\\b|0(?:AM|CW)927769'],

  // Row 5
  ['DQ250', 'DQ250', 'DQ250 (02E/0D9)', 'vag', 'Temic / VAG', '02E927770 / 0D9300', 'MPC555 / TriCore TC1766', 'TCU', 1536, 'VW Golf GTI/R / Audi A3/TT / Skoda', '6-Speed Wet DSG (02E/0D9)', '0D9300041C_DQ250', 220, 350, 152, 2, '\\bDQ250\\b|02E927770', true],
  ['DQ381', 'DQ381', 'DQ381 (0GC)', 'vag', 'Continental / VAG', '0GC927711 / 0GC300', 'Renesas SH72549 / TC1784', 'TCU', 2048, 'VW Golf 7.5/8 / Audi S3 / Cupra', '7-Speed Wet DSG (0GC)', '0GC300012A_DQ381', 300, 400, 166, 3, '\\bDQ381\\b|0GC927711', true],
  ['DQ500', 'DQ500', 'DQ500 (0BH/0BT/0DL)', 'vag', 'Continental / Bosch', '0BH927711 / 0DL300', 'TriCore TC1766 / MPC5566', 'TCU', 2048, 'Audi RS3/TTRS / VW Tiguan/T5-T6', '7-Speed Wet DSG (0BH/0DL)', '0DL300012N_DQ500', 400, 480, 170, 3, '\\bDQ500\\b|0B[HT]927711|0DL300', true],
  ['EBDT', 'EBDT', 'EBDT Control Module', 'commercial', 'Multi-OEM', 'EBDT-HW01', '32-bit Flash MCU', 'DIESEL', 1024, 'Commercial / Industrial Systems', 'Diesel Calibration Module', 'EBDT_REV01', 180, 520, 260, 2, '\\bEBDT\\b'],
  ['EDC7C1', 'EDC7C1', 'Bosch EDC7C1', 'commercial', 'Bosch', '0281010253 / 504016992', 'Freescale MPC555', 'DIESEL', 512, 'MAN TGA / Iveco Stralis / Case NH', 'Heavy-Duty CR Diesel', '1037368410_EDC7C1', 430, 1900, 440, 3, 'EDC\\s*7C1|0281010253'],

  // Row 6
  ['EDC7UC31', 'EDC7UC31', 'Bosch EDC7UC31', 'commercial', 'Bosch', '0281020048 / 504122542', 'Freescale MPC561/562', 'DIESEL', 2048, 'Iveco Cursor / MAN TGL/TGM / Fendt', 'Tector / Cursor / D08 CR', '1037502418_EDC7UC31', 450, 2100, 510, 4, 'EDC\\s*7UC31|0281020048'],
  ['EDC15', 'EDC15', 'Bosch EDC15 Family', 'commercial', 'Bosch', '0281001845 / 0281010120', 'Infineon C167 / 29F400', 'DIESEL', 512, 'Multi-OEM Gen-1 Diesel (1998–2005)', 'VP37 / VP44 / CR Diesel', '1037352001_EDC15', 110, 235, 240, 2, '\\bEDC\\s*15\\b'],
  ['EDC15C', 'EDC15C', 'Bosch EDC15C Family', 'volvo', 'Bosch', '0281010319 / 08627456', 'Infineon C167 / 29F400', 'DIESEL', 512, 'Volvo / Multi-OEM Gen-1 CR', '1.9L–2.4L D5 / Common-Rail', '1037359462_EDC15C', 163, 340, 268, 2, '\\bEDC\\s*15C\\b'],
  ['EDC15C2', 'EDC15C2', 'Bosch EDC15C2', 'peugeot', 'Bosch', '0281010590 / 9644621880', 'Infineon C167 / 29F400', 'DIESEL', 512, 'Peugeot/Citroen & Hyundai/Kia', '2.0/2.2 HDi & CRDi', '1037364193_EDC15C2', 110, 250, 286, 2, 'EDC\\s*15C2'],
  ['EDC15C4', 'EDC15C4', 'Bosch EDC15C4', 'bmw', 'Bosch', '0281010205 / 0281010314 / 7786887', 'Infineon C167 / 29F400', 'DIESEL', 512, 'BMW E46/E39/E53 / Range Rover L322', '2.0d M47 / 3.0d M57', '1037351761_EDC15C4', 184, 390, 294, 2, 'EDC\\s*15C4|DDE\\s*4\\.?0|0281010205|0281010314|7786887|7789376'],

  // Row 7
  ['EDC15C06', 'EDC15C6', 'Bosch EDC15C6 (C06)', 'mercedes', 'Bosch', '0281010604 / A6111536879', 'Infineon C167 / 29F800', 'DIESEL', 1024, 'Mercedes-Benz W203/W210/W163/W903', 'OM611 / OM612 / OM613 CDI', '1037351660_EDC15C6', 170, 370, 318, 2, 'EDC\\s*15C0?6|A611153[0-9]{4}'],
  ['EDC15C7', 'EDC15C7', 'Bosch EDC15C7', 'fiat', 'Bosch', '0281010932 / 55188154', 'Infineon C167 / 29F400', 'DIESEL', 512, 'Fiat/Alfa/Lancia/Iveco/Hyundai', '1.9/2.4 JTD & 2.8 JTD', '1037367332_EDC15C7', 115, 255, 292, 2, 'EDC\\s*15C7'],
  ['EDC15P', 'EDC15P', 'Bosch EDC15P / P+', 'vag', 'Bosch', '0281010976 / 038906019HJ', 'Infineon C167 / 29F400', 'DIESEL', 512, 'VW Golf IV/Passat/Polo / Audi A3/A4', '1.4/1.9 TDI PD (ASZ/ARL)', '1037366504_EDC15P', 130, 310, 298, 2, 'EDC\\s*15P\\+?|038906019'],
  ['EDC16', 'EDC16', 'Bosch EDC16 Family', 'commercial', 'Bosch', '0281011480 / 0281012890', 'Freescale MPC555–564', 'DIESEL', 2048, 'Multi-OEM Gen-2 Diesel (2003–2011)', 'Common-Rail / PD Diesel', '1037379001_EDC16', 140, 320, 410, 3, '\\bEDC\\s*16\\b'],
  ['EDC16C8', 'EDC16C8', 'Bosch EDC16C8', 'fiat', 'Bosch', '0281011428 / 55195814', 'Freescale MPC556', 'DIESEL', 1024, 'Fiat Stilo / Alfa 147/156 / Iveco', '1.9/2.4 JTDm & 2.3/3.0 HPI', '1037372042_EDC16C8', 140, 305, 384, 3, 'EDC\\s*16C8'],

  // Row 8
  ['EDC16C31', 'EDC16C31', 'Bosch EDC16C31', 'volvo', 'Bosch', '0281012103 / 30729842', 'Freescale MPC555 / MPC564', 'DIESEL', 2048, 'Volvo D5 / BMW E46/E60 / Mercedes', '2.4L D5 / M47 / M57 / OM646', '1037375898_EDC16C31', 185, 400, 442, 3, 'EDC\\s*16C31(?!270)'],
  ['EDC16C35', 'EDC16C35', 'Bosch EDC16C35', 'bmw', 'Bosch', '0281012501 / 0281013251 / 7803373', 'Freescale MPC564', 'DIESEL', 2048, 'BMW E60/E90/E87/E70/E83', '2.0d M47TU2 / 3.0d M57TU2', '1037387658_EDC16C35', 231, 500, 468, 3, 'EDC\\s*16C35|0281012501|0281012754|0281013251|7803373'],
  ['EDC16C39', 'EDC16C39', 'Bosch EDC16C39', 'fiat', 'Bosch', '0281013581 / 51812945', 'Freescale MPC561/562', 'DIESEL', 2048, 'Fiat/Alfa/Kia/Hyundai/Opel/Saab', '1.6/1.9/2.0/2.4 JTDm/CRDi', '1037391913_EDC16C39', 150, 320, 476, 3, 'EDC\\s*16C39'],
  ['EDC16C31270CDI', 'EDC16C31 270CDI', 'EDC16C31 (270 CDI)', 'mercedes', 'Bosch', '0281011622 / A6471532879', 'Freescale MPC555', 'DIESEL', 1024, 'Mercedes-Benz W203/W211/W163', '2.7L OM647 270 CDI', '1037369834_270CDI', 177, 425, 428, 3, 'EDC\\s*16C31[\\s_-]*270\\s*CDI|A647153[0-9]{4}'],
  ['EDC16CP3', 'EDC16CP3X', 'Bosch EDC16CP3x Family', 'mercedes', 'Bosch', '0281012645 / A6421501479', 'Freescale MPC563/564', 'DIESEL', 2048, 'Mercedes / VAG / Renault Piezo CR', '2.0–3.0L Piezo CR Diesel', '1037381200_EDC16CP3', 204, 440, 460, 3, '\\bEDC\\s*16CP3\\b'],

  // Row 9
  ['EDC16CP31', 'EDC16CP31', 'Bosch EDC16CP31', 'mercedes', 'Bosch', '0281013812 / A6421507277', 'Freescale MPC564', 'DIESEL', 2048, 'Mercedes-Benz / Jeep / Chrysler', '3.0L OM642 V6 CDI / CRD', '1037393839_EDC16CP31', 224, 510, 496, 4, 'EDC\\s*16CP31|A642150[0-9]{4}'],
  ['EDC16CP33', 'EDC16CP33', 'Bosch EDC16CP33', 'renault', 'Bosch', '0281013364 / 8200666516', 'Freescale MPC562/564', 'DIESEL', 2048, 'Renault/Nissan/Opel Trafic/Qashqai', '2.0L M9R / 2.5L G9U dCi', '1037388187_EDC16CP33', 150, 340, 472, 3, 'EDC\\s*16CP33(?!RENAULT)'],
  ['EDC16CP33RENAULT2', 'EDC16CP33 REN2', 'EDC16CP33 Renault Gen 2', 'renault', 'Bosch', '0281015324 / 8200984120', 'Freescale MPC564', 'DIESEL', 2048, 'Renault Laguna III/Koleos/Trafic II', '2.0L M9R Gen-2 dCi', '1037500548_CP33REN2', 175, 380, 488, 3, 'EDC\\s*16CP33[\\s_-]*RENAULT\\s*2'],
  ['EDC16CP34', 'EDC16CP34', 'Bosch EDC16CP34', 'vag', 'Bosch', '0281013191 / 4F0907401C', 'Freescale MPC564', 'DIESEL', 2048, 'Audi A4/A6/A8/Q7 / VW Touareg', '2.7/3.0 TDI V6 & 2.5 TDI', '1037391852_EDC16CP34', 233, 450, 492, 4, 'EDC\\s*16CP34|4F0907401'],
  ['EDC16CP42', 'EDC16CP42', 'Bosch EDC16CP42', 'nissan', 'Bosch', '0281016485 / 23710-5X20A', 'Freescale MPC564', 'DIESEL', 2048, 'Nissan Navara/Pathfinder / Infiniti', '3.0L V9X V6 dCi', '1037513245_EDC16CP42', 231, 550, 504, 4, 'EDC\\s*16CP42'],

  // Row 10
  ['EDC16U', 'EDC16U1', 'Bosch EDC16U1', 'vag', 'Bosch', '0281011478 / 03G906016CB', 'Freescale MPC555', 'DIESEL', 1024, 'VW Golf V/Touran/T5 / Audi A3', '1.9/2.0 TDI PD & 2.5 TDI', '1037371094_EDC16U1', 105, 250, 412, 3, 'EDC\\s*16U1?\\b'],
  ['EDC16U31', 'EDC16U31', 'Bosch EDC16U31', 'vag', 'Bosch', '0281012742 / 03G906016KN', 'Freescale MPC564', 'DIESEL', 2048, 'VW Passat/T5/Golf / Audi A4/A6', '1.9/2.0/2.5 TDI PD', '1037382083_EDC16U31', 140, 320, 446, 3, 'EDC\\s*16U31'],
  ['EDC16U34', 'EDC16U34', 'Bosch EDC16U34', 'vag', 'Bosch', '0281013228 / 03G906021LR', 'Freescale MPC562', 'DIESEL', 2048, 'VW Golf V/Caddy/Jetta / Skoda', '1.9/2.0 TDI PD (BXE/BLS)', '1037389882_EDC16U34', 105, 250, 452, 3, 'EDC\\s*16U34|03G906021'],
  ['EDC17', 'EDC17', 'Bosch EDC17 Family', 'commercial', 'Bosch', '0281015800 / 0281034100', 'TriCore TC1766–TC1797', 'DIESEL', 4096, 'Multi-OEM TriCore Diesel Family', 'Common-Rail Euro 5/6', '1037520001_EDC17', 170, 380, 540, 4, '\\bEDC\\s*17\\b'],
  ['EDC17C10', 'EDC17C10', 'Bosch EDC17C10', 'peugeot', 'Bosch', '0281017333 / 9666729580', 'TriCore TC1797', 'DIESEL', 4096, 'Peugeot 208/308 / Citroen C3/C4 / Partner', '1.4L / 1.6L HDi / e-HDi', '1037528740_DV6', 92, 230, 512, 4, 'EDC\\s*17C10'],

  // Row 11
  ['EDC17C41', 'EDC17C41', 'Bosch EDC17C41', 'bmw', 'Bosch', '0281017550 / 0281018453 / 8512490', 'TriCore TC1797', 'DIESEL', 4096, 'BMW E8x/E9x/F10/F25 / MINI', '2.0d N47N (116d–520d)', '1037515071_EDC17C41', 184, 380, 594, 4, 'EDC\\s*17C41|DDE\\s*721|0281016920|0281017550|0281018453|8512490'],
  ['EDC17C42', 'EDC17C42', 'Bosch EDC17C42', 'renault', 'Bosch', '0281017865 / 23710-1695R', 'TriCore TC1767', 'DIESEL', 2048, 'Renault Master/Trafic/Megane / Nissan', '1.5 / 1.6 / 2.3 dCi', '1037531420_K9K', 125, 310, 518, 4, 'EDC\\s*17C42'],
  ['EDC17C43', 'EDC17C43', 'Bosch EDC17C43', 'mercedes', 'Bosch', '0281016825 / A6519002401', 'TriCore TC1797', 'DIESEL', 4096, 'Mercedes-Benz Sprinter/Vito/C-Class', '2.2L OM651 CDI', '1037522410_EDC17C43', 163, 360, 578, 4, 'EDC\\s*17C43'],
  ['EDC17C46', 'EDC17C46', 'Bosch EDC17C46', 'vag', 'Bosch', '0281016722 / 03L906018BB', 'TriCore TC1767', 'DIESEL', 2048, 'VW Golf VI/Passat B7/Tiguan / Audi', '2.0L TDI CR EA189', '1037525582_EDC17C46', 140, 320, 566, 4, 'EDC\\s*17C46|03L906018'],
  ['EDC17C49', 'EDC17C49', 'Bosch EDC17C49', 'fiat', 'Bosch', '0281018291 / 55252418', 'TriCore TC1797', 'DIESEL', 4096, 'Peugeot Boxer / Citroen Jumper / Fiat Ducato / Iveco', '2.0 / 2.2 / 2.3 / 3.0 HDi / Multijet', '1037530841_EDC17C49', 150, 350, 592, 4, 'EDC\\s*17C49(?!C)'],

  // Row 12
  ['EDC17C49C', 'EDC17C49C', 'Bosch EDC17C49C', 'fiat', 'Bosch', '0281030092 / 5801593656', 'TriCore TC1797', 'DIESEL', 4096, 'Iveco Daily / Fiat Ducato Euro 5+', '2.3L / 3.0L F1A/F1C (Var C)', '10SW005812_C49C', 170, 400, 602, 4, 'EDC\\s*17C49C'],
  ['EDC17C50', 'EDC17C50', 'Bosch EDC17C50', 'bmw', 'Bosch', '0281019892 / 0281031099 / 8575123', 'TriCore TC1797', 'DIESEL', 4096, 'BMW F30/F10/F20/F25 / MINI', '2.0L N47 / B47 Diesel', '1037541092_N47', 184, 380, 618, 4, 'EDC\\s*17C50|DDE\\s*741|0281019892|0281030512|0281031099|0281032277|8575123'],
  ['EDC17C54', 'EDC17C54', 'Bosch EDC17C54', 'vag', 'Bosch', '0281017946 / 03L906012H', 'TriCore TC1797', 'DIESEL', 4096, 'VW Amarok / Crafter', '2.0L TDI / BiTDI CR', '1037528114_EDC17C54', 180, 420, 574, 4, 'EDC\\s*17C54|03L906012'],
  ['EDC17C57', 'EDC17C57', 'Bosch EDC17C57', 'kia_hyundai', 'Bosch', '0281031426 / 39100-2F710', 'TriCore TC1793', 'DIESEL', 4096, 'Hyundai Tucson/Santa Fe / Kia Sportage', '1.6/1.7/2.0/2.2 CRDi', '10SW014920_EDC17C57', 185, 400, 608, 4, 'EDC\\s*17C57'],
  ['EDC17C58', 'EDC17C58', 'Bosch EDC17C58', 'honda', 'Bosch', '0281019471 / 37820-RZ0-G52', 'TriCore TC1793', 'DIESEL', 4096, 'Honda Civic / CR-V / HR-V', '1.6L i-DTEC N16A', '1037538912_EDC17C58', 120, 300, 542, 4, 'EDC\\s*17C58|37820-?RZ0'],

  // Row 13
  ['EDC17C59', 'EDC17C59', 'Bosch EDC17C59', 'opel', 'Bosch', '0281018082 / 55586192', 'TriCore TC1767', 'DIESEL', 4096, 'Opel Insignia / Astra J / Zafira', '2.0L CDTi A20DTH', '1037529612_A20', 160, 350, 564, 4, 'EDC\\s*17C59'],
  ['EDC17C60', 'EDC17C60', 'Bosch EDC17C60', 'peugeot', 'Bosch', '0281032456 / 9806460480', 'TriCore TC1793', 'DIESEL', 4096, 'Peugeot 208/308/3008 / Citroen / DS', '1.6L BlueHDi DV6F', '10SW021480_EDC17C60', 120, 300, 598, 4, 'EDC\\s*17C60|9806460480'],
  ['EDC17C64', 'EDC17C64', 'Bosch EDC17C64', 'vag', 'Bosch', '0281030541 / 04L906021EL', 'TriCore TC1797', 'DIESEL', 4096, 'VW Golf VII / Passat / Audi A3', '1.6/2.0 TDI EA288', '1037542881_EA288', 150, 340, 612, 4, 'EDC\\s*17C64|04L906021'],
  ['EDC17C69', 'EDC17C69', 'Bosch EDC17C69', 'fiat', 'Bosch', '0281031204 / 55265162', 'TriCore TC1793', 'DIESEL', 4096, 'Fiat 500X/Tipo/Ducato / Alfa / Jeep', '1.6/2.0/2.2 Multijet II', '10SW019824_EDC17C69', 150, 380, 614, 4, 'EDC\\s*17C69'],
  ['EDC17C70', 'EDC17C70', 'Bosch EDC17C70', 'ford', 'Bosch', '0281032642 / F1FA-12A650-KA', 'TriCore TC1793', 'DIESEL', 4096, 'Ford Focus/Fiesta/Mondeo/Kuga', '1.5L / 1.6L TDCi DV5/DV6', '10SW016742_EDC17C70', 120, 270, 576, 4, 'EDC\\s*17C70'],

  // Row 14
  ['EDC17C74', 'EDC17C74', 'Bosch EDC17C74', 'vag', 'Bosch', '0281032488 / 04L906026AN', 'TriCore TC1793', 'DIESEL', 4096, 'VW Passat B8/Tiguan / Audi A4 B9/Q5', '2.0L TDI EA288 Euro 6', '10SW026410_EDC17C74', 190, 400, 628, 4, 'EDC\\s*17C74|04L906026'],
  ['EDC17C79', 'EDC17C79', 'Bosch EDC17C79', 'jeep', 'Bosch', '0281018751 / 68144920AA', 'TriCore TC1797', 'DIESEL', 4096, 'Jeep Grand Cherokee WK2 / Maserati', '3.0L CRD V6 VM Motori', '1037539412_EDC17C79', 250, 570, 606, 4, 'EDC\\s*17C79'],
  ['EDC17C84', 'EDC17C84', 'Bosch EDC17C84', 'renault', 'Bosch', '0281032694 / 23710-7912R', 'TriCore TC1782', 'DIESEL', 2560, 'Renault Talisman/Trafic / Nissan / MB', '1.6L R9M / 2.3L M9T dCi', '10SW024318_EDC17C84', 160, 380, 586, 4, 'EDC\\s*17C84'],
  ['EDC17CP02', 'EDC17CP02', 'Bosch EDC17CP02', 'bmw', 'Bosch', '0281014572 / 0281015075 / 8506437', 'TriCore TC1766', 'DIESEL', 1536, 'BMW E81/E87/E90/E60 118d/120d/320d', '2.0L N47D20 Diesel', '1037504298_EDC17CP02', 177, 350, 548, 3, 'EDC\\s*17CP02|DDE\\s*701|0281014572|0281015075|0281016107|8506437'],
  ['EDC17CP04', 'EDC17CP04', 'Bosch EDC17CP04', 'vag', 'Bosch', '0281014384 / 8K0907401A', 'TriCore TC1796', 'DIESEL', 2048, 'Audi A4/A5/Q7 / VW Touareg', '2.7L / 3.0L TDI V6 CR', '1037396481_EDC17CP04', 240, 500, 562, 4, 'EDC\\s*17CP04|8K0907401'],

  // Row 15
  ['EDC17CP09', 'EDC17CP09', 'Bosch EDC17CP09', 'bmw', 'Bosch', '0281015240 / 0281016640 / 8510590', 'TriCore TC1796', 'DIESEL', 2048, 'BMW E9x/E70/F01 330d/335d/X5 30d', '3.0L N57 / M57 Diesel', '1037507452_EDC17CP09', 245, 540, 584, 4, 'EDC\\s*17CP09|DDE\\s*71[12]?|0281015240|0281016640|0281017504|8510590'],
  ['EDC17CP14', 'EDC17CP14', 'Bosch EDC17CP14', 'kia_hyundai', 'Bosch', '0281016448 / 39100-2F110', 'TriCore TC1796', 'DIESEL', 2048, 'Kia Sorento / Hyundai Santa Fe / VAG', '2.0/2.2 CRDi & 2.0/3.0 TDI', '1037510085_P609', 197, 421, 562, 4, 'EDC\\s*17CP14'],
  ['EDC17CP19', 'EDC17CP19', 'Bosch EDC17CP19', 'renault', 'Bosch', '0281015642 / 23710-0038R', 'TriCore TC1766', 'DIESEL', 1536, 'Renault Megane/Laguna/Koleos / Nissan', '2.0L M9R dCi', '1037514812_EDC17CP19', 160, 380, 524, 3, 'EDC\\s*17CP19'],
  ['EDC17CP20', 'EDC17CP20', 'Bosch EDC17CP20', 'vag', 'Bosch', '0281016274 / 03L906022CE', 'TriCore TC1796', 'DIESEL', 2048, 'VW T5.1/Passat / Audi A4/A5/Q5', '2.0L TDI CR (CAHA/CAGA)', '1037521048_EDC17CP20', 170, 350, 568, 4, 'EDC\\s*17CP20'],
  ['EDC17CP24', 'EDC17CP24', 'Bosch EDC17CP24', 'vag', 'Bosch', '0281015112 / 4L0907409B', 'TriCore TC1796', 'DIESEL', 2048, 'Audi Q7/A8 / VW Touareg', '4.2L TDI V8 / 6.0L V12', '1037512690_EDC17CP24', 340, 800, 610, 4, 'EDC\\s*17CP24|4L0907409'],
  ['EDC17CP27', 'EDC17CP27', 'Bosch EDC17_CP27', 'jeep', 'Bosch', 'MAJ1VD53G1XX033 / 68048095AI', 'TriCore TC1796', 'DIESEL', 2048, 'Jeep Wrangler JK (2011) / Cherokee KK', '2.8L CRD Turbo-Diesel AT (200 PS / 147.1 kW)', '513427_AA951', 200, 460, 560, 4, 'EDC\\s*17[\\s_-]*CP27|68048095AI|MAJ1VD53G1XX033|1037513427|\\b513427\\b.*\\bAA951\\b'],

  // Row 16
  ['EDC17CP42', 'EDC17CP42', 'Bosch EDC17CP42', 'ford', 'Bosch', '0281017254 / BG91-12A650', 'TriCore TC1797', 'DIESEL', 4096, 'Ford Mondeo/S-Max / JLR Evoque / PSA', '2.2L TDCi / SD4 / HDi', '1037524910_EDC17CP42', 200, 420, 594, 4, 'EDC\\s*17CP42|BG91-?12A650'],
  ['EDC17CP44', 'EDC17CP44', 'Bosch EDC17CP44', 'porsche', 'Bosch', '0281016964 / 4G0907401G', 'TriCore TC1797', 'DIESEL', 4096, 'Porsche Cayenne/Panamera / Audi Q7', '3.0L / 4.2L TDI V6/V8', '1037536120_EDC17CP44', 245, 550, 618, 4, 'EDC\\s*17CP44|4G0907401'],
  ['EDC17CP45', 'EDC17CP45', 'Bosch EDC17CP45', 'bmw', 'Bosch', '0281017812 / 0281018466 / 8570642', 'TriCore TC1797', 'DIESEL', 4096, 'BMW F10/F15/F30 330d/530d/535d/M550d', '3.0L N57D30 Turbo/BiTurbo', '1037535892_EDC17CP45', 313, 630, 624, 4, 'EDC\\s*17CP45|0281017812|0281018466|0281019364|8570642'],
  ['EDC17CP46', 'EDC17CP46', 'Bosch EDC17CP46', 'mercedes', 'Bosch', '0281017624 / A6429004202', 'TriCore TC1797', 'DIESEL', 4096, 'Mercedes-Benz E/ML/GL/S/Sprinter', '3.0L OM642 V6 BlueTEC', '6429028801_CP46', 258, 620, 624, 4, 'EDC\\s*17CP46'],
  ['EDC17CP52', 'EDC17CP52', 'Bosch EDC17CP52', 'fiat', 'Bosch', '0281017455 / 5801467201', 'TriCore TC1797', 'DIESEL', 4096, 'Iveco Daily / Fiat Ducato / Fuso', '3.0L F1C JTD / HPI', '1037524412_EDC17CP52', 177, 400, 588, 4, 'EDC\\s*17CP52'],

  // Row 17
  ['EDC17CP54', 'EDC17CP54', 'Bosch EDC17CP54', 'vag', 'Bosch', '0281031418 / 4M0907401A', 'TriCore TC1793', 'DIESEL', 4096, 'Audi A4/A6/Q7 / VW Amarok V6', '3.0L TDI V6 EA897', '10SW020418_EDC17CP54', 272, 600, 634, 4, 'EDC\\s*17CP54|4M0907401A'],
  ['EDC17CP55', 'EDC17CP55', 'Bosch EDC17CP55', 'jlr', 'Bosch', '0281031218 / FK72-12C520', 'TriCore TC1793', 'DIESEL', 4096, 'Range Rover / Discovery / Jaguar XF', '3.0L TDV6 / SDV6 Euro 6', '10SW022814_EDC17CP55', 306, 700, 628, 4, 'EDC\\s*17CP55|FK72-?12C520'],
  ['EDC17CP57', 'EDC17CP57', 'Bosch EDC17CP57', 'mercedes', 'Bosch', '0281031794 / A6429009803', 'TriCore TC1793', 'DIESEL', 4096, 'Mercedes-Benz GLE/GLS/S350d/E350d', '3.0L OM642 V6 Euro 6', '10SW018924_EDC17CP57', 258, 620, 638, 4, 'EDC\\s*17CP57'],
  ['EDC17CV41', 'EDC17CV41', 'Bosch EDC17CV41', 'commercial', 'Bosch', '0281020312 / 5801479812', 'TriCore TC1797', 'DIESEL', 4096, 'Iveco Stralis / Case / New Holland', 'FPT Cursor 9/11/13 SCR', '1037544210_EDC17CV41', 460, 2150, 642, 4, 'EDC\\s*17CV41'],
  ['EDC17CV42', 'EDC17CV42', 'Bosch EDC17CV42', 'commercial', 'Bosch', '0281020224 / 51.25803-7218', 'TriCore TC1797', 'DIESEL', 4096, 'MAN TGS/TGX / Deutz / Valtra / AGCO', 'D20 / D26 Heavy Diesel', '1037549812_EDC17CV42', 480, 2300, 648, 4, 'EDC\\s*17CV42'],

  // Row 18
  ['EDC17U01', 'EDC17U01', 'Bosch EDC17U01', 'vag', 'Bosch', '0281014122 / 045906013G', 'TriCore TC1766', 'DIESEL', 1536, 'VW Polo / Seat Ibiza / Skoda Fabia', '1.4L / 1.9L TDI PD', '1037397892_EDC17U01', 80, 195, 488, 3, 'EDC\\s*17U01|045906013'],
  ['EMS2', 'EMS2', 'Siemens EMS2', 'bmw', 'Siemens / VDO', 'S118012001 / 12147520018', 'Infineon C167 / 29F400', 'PETROL', 512, 'MINI R50/R52/R53 One/Cooper/S', '1.6L W10 / W11 Supercharged', 'S118012001L_EMS2', 170, 220, 294, 2, 'SIEMENS\\s*EMS\\s*2|S118012'],
  ['EMS3', 'EMS3', 'Continental EMS3 Family', 'renault', 'Continental / Siemens', 'S180000100 / 23710-0010R', 'TriCore TC17xx', 'PETROL', 2048, 'Renault / Dacia / Volvo Multi-Model', 'EMS3xxx Petrol/Commercial', 'S180000100_EMS3', 115, 156, 340, 3, 'CONTINENTAL\\s*EMS\\s*3|S180000100|EMS3\\.DLL'],
  ['EMS21', 'EMS21XX', 'Continental EMS21xx', 'ford', 'Continental / Siemens', 'S180047000 / 7M51-12A650', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Ford Fiesta / Focus / Mondeo', '1.25–1.6L Duratec Petrol', 'S180047000_EMS21', 100, 145, 318, 2, '\\bEMS\\s*21\\b'],
  ['EMS25XX', 'EMS25XX', 'Continental EMS25xx', 'ford', 'Continental', 'F1FA-12B684 / S180200101', 'TriCore TC1791', 'PETROL', 4096, 'Ford Fiesta/Focus/Puma/EcoSport', '1.0L / 1.5L EcoBoost', 'F1FA-14C204_EMS25XX', 140, 210, 448, 4, 'EMS\\s*25XX'],

  // Row 19 — Continental Ford EMS2xxx (exact MCU & flash size)
  ['EMS2101', 'EMS2101', 'Continental EMS2101', 'ford', 'Continental / Siemens', '7G91-12A650 / S180047001', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Ford Mondeo Mk4 / Fiesta / Focus', '1.25L / 1.4L / 1.6L Duratec Ti-VCT', '7G91-14C204_EMS2101', 110, 150, 328, 2, 'EMS\\s*2101|7G91-?12A650'],
  ['EMS2102', 'EMS2102', 'Continental EMS2102', 'ford', 'Continental / Siemens', '8V21-12A650 / S180047012', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Ford Fiesta Mk7 / Mondeo / B-Max', '1.25/1.4/1.6L Ti-VCT', '8V21-14C204_EMS2102', 120, 152, 336, 2, 'EMS\\s*2102|8V21-?12A650|S180047012'],
  ['EMS2103', 'EMS2103', 'Continental EMS2103', 'ford', 'Continental / Siemens', 'AA61-12A650 / S180048001', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Ford Fiesta Mk7 / Ka / Mondeo', '1.25L / 1.4L / 1.6L Duratec', 'AA61-14C204_EMS2103', 105, 145, 332, 2, 'EMS\\s*2103|AA61-?12A650|S180048'],
  ['EMS2106', 'EMS2106', 'Continental EMS2106', 'ford', 'Continental / Siemens', 'AV21-12A650 / S180052001', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Ford Fiesta Mk7 / Focus / B-Max', '1.25L / 1.4L / 1.6L Ti-VCT', 'AV21-14C204_EMS2106', 105, 152, 338, 2, 'EMS\\s*2106|AV21-?12A650'],
  ['EMS2204', 'EMS2204', 'Continental EMS2204', 'ford', 'Continental', 'BV61-12A650 / S180147001', 'TriCore TC1738', 'PETROL', 2048, 'Ford Focus Mk3 / C-Max / Fiesta', '1.6L Ti-VCT Duratec', 'BV61-14C204_EMS2204', 125, 159, 412, 3, 'EMS\\s*2204|BV61-?12A650'],
  ['EMS2205', 'EMS2205', 'Continental EMS2205', 'ford', 'Continental', 'CM5A-12A650 / S180147012', 'TriCore TC1766', 'PETROL', 1504, 'Ford Fiesta / EcoSport / Focus Mk3', '1.5L / 1.6L Duratec Ti-VCT', 'CM5A-14C204_EMS2205', 112, 140, 396, 3, 'EMS\\s*2205|CM5A-?12A650'],
  ['EMS2207', 'EMS2207', 'Continental EMS2207', 'ford', 'Continental', 'C1BA-12A650 / S180157001', 'TriCore TC1738', 'PETROL', 2048, 'Ford Fiesta Mk7.5 / EcoSport / Courier', '1.0L / 1.25L / 1.6L Petrol', 'C1BA-14C204_EMS2207', 100, 140, 408, 3, 'EMS\\s*2207|C1BA-?12A650'],
  ['EMS2208', 'EMS2208', 'Continental EMS2208', 'ford', 'Continental', 'AB39-12B684 / S180158001', 'TriCore TC1767', 'PETROL', 2048, 'Ford Ranger T6 / Transit / Everest', '2.5L Duratec i-VCT', 'AB39-14C204_EMS2208', 166, 226, 418, 3, 'EMS\\s*2208|S180158'],
  ['EMS2211', 'EMS2211', 'Continental EMS2211', 'ford', 'Continental', 'D1BA-12A650 / S180172001', 'TriCore TC1738', 'PETROL', 2048, 'Ford Fiesta / Ka+ / B-Max / EcoSport', '1.0L / 1.25L / 1.6L Ti-VCT', 'D1BA-14C204_EMS2211', 105, 140, 414, 3, 'EMS\\s*2211|D1BA-?12A650'],
  ['EMS2301', 'EMS2301', 'Continental EMS2301', 'ford', 'Continental', 'E1BA-12A650 / S180183001', 'TriCore TC1724', 'PETROL', 1536, 'Ford Ka+ / Fiesta / Courier', '1.0L / 1.2L Ti-VCT', 'E1BA-14C204_EMS2301', 85, 105, 388, 3, 'EMS\\s*2301|E1BA-?12A650'],
  ['EMS2302', 'EMS2302', 'Continental EMS2302', 'ford', 'Continental', 'F1BA-12A650 / S180185001', 'TriCore TC1724', 'PETROL', 1536, 'Ford Fiesta / Focus / EcoSport', '1.0L / 1.5L Ti-VCT / Dragon', 'F1BA-14C204_EMS2302', 100, 128, 394, 3, 'EMS\\s*2302|F1BA-?12A650'],
  ['EMS24XX', 'EMS24xx', 'Continental EMS24xx', 'ford', 'Continental', 'G1FA-12A650 / EMS2401', 'TriCore TC1791', 'PETROL', 4096, 'Ford Focus / Fiesta / Transit / Puma', '1.5L / 2.0L Petrol / EcoBoost', 'G1FA-14C204_EMS24XX', 150, 240, 446, 4, 'EMS\\s*24(?:XX|[0-9]{2})|G1FA-?12A650'],
  ['EMS2510', 'EMS2510', 'Continental EMS2510', 'ford', 'Continental', 'F1FA-12A650 / S180210001', 'TriCore TC1791', 'PETROL', 4096, 'Ford Focus Mk3.5 / Fiesta / EcoSport', '1.0L / 1.5L EcoBoost', 'F1FA-14C204_EMS2510', 125, 170, 452, 4, 'EMS\\s*2510|S180210'],
  ['EMS2511', 'EMS2511', 'Continental EMS2511', 'ford', 'Continental', 'H1BA-12A650 / S180211001', 'TriCore TC1791', 'PETROL', 4096, 'Ford Fiesta Mk8 / Focus / EcoSport', '1.0L / 1.1L Ti-VCT / EcoBoost', 'H1BA-14C204_EMS2511', 140, 210, 456, 4, 'EMS\\s*2511|H1BA-?12A650|S180211'],
  ['EMS2512', 'EMS2512', 'Continental EMS2512', 'ford', 'Continental', 'JX6A-12A650 / S180212001', 'TriCore TC1791', 'PETROL', 4096, 'Ford Focus Mk4 / Puma / Fiesta', '1.0L / 1.5L Dragon / EcoBoost', 'JX6A-14C204_EMS2512', 125, 210, 462, 4, 'EMS\\s*2512|JX6A-?12A650|S180212'],
  ['EMS2513', 'EMS2513', 'Continental EMS2513', 'ford', 'Continental', 'LX6A-12A650 / S180213001', 'TriCore TC1791', 'PETROL', 4096, 'Ford Puma / Focus / Transit Connect', '1.0L / 1.5L EcoBoost MHEV', 'LX6A-14C204_EMS2513', 155, 240, 468, 4, 'EMS\\s*2513|LX6A-?12A650|S180213'],
  ['EMS3110', 'EMS3110', 'Continental EMS3110', 'renault', 'Continental', '23710-2486R / S180077001', 'TriCore TC1766', 'PETROL', 1536, 'Renault Megane RS/Fluence / Nissan', '1.6L / 2.0L / 2.0T F4Rt', '237102486R_EMS3110', 265, 360, 358, 3, 'EMS\\s*3110'],
  ['EMS3155', 'EMS3155', 'Continental EMS3155', 'renault', 'Continental', '23710-8914R / S180205001', 'TriCore TC1782', 'PETROL', 2560, 'Renault/Nissan/Dacia/Mercedes Citan', '1.2L TCe H5Ft / 0.9L TCe', '237108914R_EMS3155', 130, 205, 392, 3, 'EMS\\s*3155'],
  ['ENGINECONTROL', 'ENGINECONTROL', 'EngineControl Universal', 'commercial', 'Multi-OEM', 'EC-UNIVERSAL', '32-bit Flash MCU', 'PETROL', 2048, 'Multi-Brand Powertrain Reference', 'Generic Calibration File', 'ENGINECTRL_V1', 150, 240, 300, 3, 'ENGINE[\\s_-]?CONTROL'],
  ['ETC3', 'ETC3', 'Delphi ETC3 (DAF/PACCAR)', 'commercial', 'Delphi', '1877250 / 28246510', 'Freescale MPC5566', 'DIESEL', 3072, 'DAF XF/CF 105/106 / Kenworth', 'PACCAR MX-11 / MX-13', 'PC4_1420P_ETC3', 460, 2300, 590, 4, '\\bETC3\\b|1877250'],

  // Row 20
  ['IAW5SF', 'IAW 5SF', 'Magneti Marelli IAW 5SF', 'fiat', 'Magneti Marelli', '51847330 / IAW5SF3', 'ST10F280 / ST10F296', 'PETROL', 512, 'Fiat Grande Punto/500/Panda / Ka', '1.2L / 1.4L 8V FIRE', 'HW300_IAW5SF3', 77, 115, 264, 2, 'IAW\\s*5SF[389]?(?!8HW413)'],
  ['IAW5SF8HW413', 'IAW 5SF8 HW413', 'IAW 5SF8 HW413', 'fiat', 'Magneti Marelli', '51933478 / HW413', 'ST10F296', 'PETROL', 896, 'Fiat 500/Punto Evo/Panda / Ypsilon', '1.2L / 1.4L 8V Petrol/LPG', '51933478_HW413', 77, 115, 276, 2, 'IAW\\s*5SF8[\\s._-]*HW413|\\bHW413\\b|51933478'],
  ['IAW6', 'IAW 6LP', 'Magneti Marelli IAW 6LP', 'peugeot', 'Magneti Marelli', '9659580780 / IAW6LP', 'ST10F280', 'PETROL', 512, 'Peugeot 206/307/407 / Citroen C4', '1.4/1.6/2.0 16V EW10', '9659580780_IAW6LP', 140, 200, 288, 2, 'IAW\\s*6(?:LP|KPB|JF)?\\b'],
  ['JB8N42', 'JB8N42', 'BMW JB8 / N42 Module', 'bmw', 'Bosch / BMW', '7524810 / JB8N42', 'Motorola / Flash MCU', 'PETROL', 512, 'BMW E46 316i/318i Compact/Touring', '1.8L / 2.0L N42 Valvetronic', '7524810_JB8N42', 143, 200, 280, 2, 'JB8[\\s_-]*N42'],
  ['M5_2', 'M5_2', 'Bosch Motronic M5.2', 'bmw', 'Bosch', '0261203667 / 1744899', 'CC460 / AM29F200', 'PETROL', 256, 'BMW E36 318is / E39 540i / E38 740i', 'M44 / M62 / M73 Petrol', '1037355842_M5_2', 286, 420, 192, 2, '\\bM5[._]2\\b|0261203667'],

  // Row 21
  ['M52', 'M5.2.1', 'Bosch M5.2.1 (M52)', 'bmw', 'Bosch', '0261204467 / 1430844', 'AM29F200BB', 'PETROL', 256, 'BMW E38/E39/E31 / Range Rover', 'M62 4.4L V8 / M73 V12', '1037357410_M521', 286, 420, 198, 2, '\\bM5\\.2\\.1\\b|0261204467|1430844'],
  ['MD1CP002', 'MD1CP002', 'Bosch MD1CP002', 'bmw', 'Bosch', '0281034684 / 0281035210 / 8596412', 'Infineon AURIX TC298', 'DIESEL', 8192, 'BMW G30/G05/G11/G01 30d/40d/M50d', '3.0L B57D30 Straight-6', '10SW042810_MD1CP002', 265, 620, 694, 5, 'MD1CP002|0281034684|0281035210|8596412|DDE\\s*832'],
  ['MD1CP004', 'MD1CP004', 'Bosch MD1CP004', 'vag', 'Bosch', '0281034812 / 4M0907401N', 'Infineon AURIX TC298', 'DIESEL', 8192, 'Audi A4/A6/A7/Q7/Q8 / VW Touareg', '3.0L TDI V6 EA897 Evo2', '10SW046912_MD1CP004', 286, 600, 712, 5, 'MD1CP004|4M0907401N'],
  ['MDG1', 'MDG1', 'Bosch MD1 / MG1 Family', 'commercial', 'Bosch', '0281034900 / 0261S20990', 'AURIX TC298 / SPC5777', 'DIESEL', 8192, 'Multi-OEM Gen-4 MD1/MG1 (2017+)', 'Euro 6d Petrol & Diesel', '10SW050001_MDG1', 280, 580, 680, 5, '\\bMDG1\\b'],
  ['ME9', 'ME9', 'Bosch Motronic ME9 Family', 'commercial', 'Bosch', '0261208990 / 0261209800', 'Freescale MPC555–564', 'PETROL', 2048, 'Multi-OEM ME9 Petrol Family', 'N/A & Turbo Petrol', '1037378001_ME9', 230, 310, 380, 3, '\\bMOTRONIC\\s*ME\\s*9\\b|0261208990|0261209800'],

  // Row 22
  ['ME21', 'ME2.1', 'Bosch ME2.1', 'mercedes', 'Bosch', '0261204920 / A0265456532', 'AM29F200 / AM29F400', 'PETROL', 512, 'Mercedes-Benz W202/W208/W210/W163', 'M111 / M112 V6 / M113 V8', '1037356812_ME21', 279, 400, 248, 2, '\\bME\\s*2\\.1\\b'],
  ['ME70', 'ME7.0', 'Bosch ME7.0', 'volvo', 'Bosch', '0261206828 / 0261207392', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Volvo S60/V70/S80/XC70/XC90', '2.0T / 2.3 T5 / 2.5T I5', '1037359462_ME70', 250, 330, 314, 2, '\\bME\\s*7\\.0\\b'],
  ['ME71', 'ME7.1', 'Bosch ME7.1', 'vag', 'Bosch', '0261206776 / 8D0907551M', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Audi S4 B5 / RS4 B5 / A6 / Passat', '2.7T V6 BiTurbo / 2.8 V6', '1037354123_ME71', 265, 400, 326, 2, '\\bME\\s*7\\.1\\b(?!\\.?1)|8D0907551'],
  ['ME72', 'ME7.2', 'Bosch ME7.2', 'bmw', 'Bosch', '0261204620 / 0261207106', 'Infineon C167 / 29F400', 'PETROL', 512, 'BMW E39 540i/E53 X5 4.4i / Porsche 996', '4.4L M62TU V8 / 3.4L H6', '1037350668_ME72', 286, 440, 312, 2, '\\bME\\s*7\\.2\\b|0261204620'],
  ['ME75', 'ME7.5', 'Bosch ME7.5', 'vag', 'Bosch', '0261207440 / 06A906032HJ', 'Infineon C167 / 29F800', 'PETROL', 1024, 'VW Golf IV/Passat / Audi A3/TT/A4', '1.8T 20V (AUM/AUQ/BAM)', '1037363908_ME75', 180, 235, 334, 2, '\\bME\\s*7\\.5\\b|06A906032'],

  // Row 23
  ['ME78', 'ME7.8', 'Bosch ME7.8', 'porsche', 'Bosch', '0261207718 / 997618601', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Porsche 911 (996/997) / Boxster / Cayman', '3.2/3.6/3.8L Flat-6 / Turbo', '1037374210_ME78', 420, 560, 368, 3, '\\bME\\s*7\\.8\\b|997618601', true],
  ['ME92', 'ME9.2', 'Bosch ME9.2', 'bmw', 'Bosch', '0261209007 / 0261209010', 'Freescale MPC555', 'PETROL', 1024, 'BMW E46/E90/E60/E65/E53', 'N42/N46 I4 & N62 V8', '1037369812_ME92', 333, 450, 412, 3, '\\bME\\s*9\\.2\\b(?!\\.?1)|0261209007'],
  ['ME271', 'ME2.7.1', 'Bosch ME2.7.1', 'mercedes', 'Bosch', '0261207912 / A2751530379', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Mercedes-Benz S600/CL600/SL600/SL65', '5.5L / 6.0L M275 V12 BiTurbo', '1037365410_ME271', 500, 800, 378, 3, '\\bME\\s*2\\.?7\\.?1\\b|A275153[0-9]{4}'],
  ['ME711', 'ME7.1.1', 'Bosch ME7.1.1', 'vag', 'Bosch', '0261208294 / 022906032CE', 'Infineon C167 / ST10F275', 'PETROL', 1024, 'VW Golf R32/Touareg / Audi A8 / Cayenne', '3.2L VR6 / 4.2L V8', '1037378412_ME711', 250, 320, 362, 3, '\\bME\\s*7\\.?1\\.?1\\b|022906032'],
  ['ME732', 'ME7.3.2', 'Bosch ME7.3.2', 'fiat', 'Bosch', '0261208498 / 192425', 'Infineon C167 Hybrid', 'PETROL', 512, 'Ferrari 360/575 / Maserati / Alfa', '3.2L V6 / 3.6L V8 / V12', '1037368210_ME732', 400, 373, 304, 2, '\\bME\\s*7\\.?3\\.?2\\b'],

  // Row 24
  ['ME744', 'ME7.4.4', 'Bosch ME7.4.4', 'peugeot', 'Bosch', '0261206942 / 9643218980', 'Infineon C167 / 29F400', 'PETROL', 512, 'Peugeot 206/307 / Citroen C2/C3/Xsara', '1.6L 16V TU5JP4', '1037353810_ME744', 109, 147, 278, 2, '\\bME\\s*7\\.?4\\.?4\\b'],
  ['ME762', 'ME7.6.2', 'Bosch ME7.6.2', 'opel', 'Bosch', '0261208941 / 55355346', 'ST10F275', 'PETROL', 832, 'Opel Corsa D/Astra H/Meriva/Zafira', '1.2/1.4/1.6T Ecotec OPC', '1037381910_ME762', 192, 230, 344, 2, '\\bME\\s*7\\.?6\\.?2\\b'],
  ['ME921', 'ME9.2.1', 'Bosch ME9.2.1 / 9.2.2', 'bmw', 'Bosch', '0261209092 / 0261209261', 'Freescale MPC563/564', 'PETROL', 2048, 'BMW E60/E63/E65/E70 550i/650i/750i', '4.0/4.8L N62TU V8 & N73', '1037384210_ME921', 367, 490, 442, 3, '\\bME\\s*9\\.?2\\.?1\\b|0261209092'],
  ['ME17911', 'ME17.9.11', 'Bosch ME17.9.11', 'kia_hyundai', 'Bosch', '0261S06462 / 39110-2B105', 'TriCore TC1762', 'PETROL', 1536, 'Kia Rio/Cee\'d / Hyundai Accent/i20/i30', '1.4L / 1.6L Gamma MPI', 'GCQBRB46CFS01500', 123, 155, 368, 3, '\\bME\\s*17\\.?9\\.?11\\b'],
  ['MED17', 'MED17', 'Bosch MED17 Family', 'commercial', 'Bosch', '0261S04900 / 0261S20900', 'TriCore TC1766–TC1797', 'PETROL', 2048, 'Multi-OEM TriCore DI Petrol Family', 'Direct Injection Petrol', '1037518001_MED17', 211, 350, 450, 3, '\\bMED\\s*17\\b'],

  // Row 25
  ['MED91', 'MED9.1', 'Bosch MED9.1', 'vag', 'Bosch', '0261S02331 / 1K0907115F', 'Freescale MPC562', 'PETROL', 2048, 'VW Golf V GTI/R / Audi S3/A4/RS4', '2.0L TFSI EA113 / 4.2 FSI', '1037387479_MED91', 200, 280, 428, 3, '\\bMED\\s*9\\.?1\\b(?!\\.?2)|1K0907115', true],
  ['MED95', 'MED9.5', 'Bosch MED9.5', 'vag', 'Bosch', '0261S02198 / 06F906056EK', 'Freescale MPC562', 'PETROL', 2048, 'VW Golf V/Passat/Touran / Audi A3', '1.6L / 2.0L FSI', '1037376410_MED95', 150, 200, 396, 3, '\\bMED\\s*9\\.?5\\b(?!\\.?10)|06F906056'],
  ['MED97', 'MED9.7', 'Bosch ME9.7 / MED9.7', 'mercedes', 'Bosch', '0261209224 / A2721535179', 'Freescale MPC564', 'PETROL', 2048, 'Mercedes-Benz C/E/S/ML/SL/C63 AMG', 'M272 V6 / M273 V8 / M156', '1037396210_ME97', 388, 530, 464, 4, '\\bMED?\\s*9\\.?7\\b|A272153[0-9]{4}'],
  ['MED171', 'MED17.1', 'Bosch MED17.1', 'vag', 'Bosch', '0261S05742 / 8K2907115D', 'TriCore TC1796', 'PETROL', 2048, 'Audi A4/A5/Q5/A6 / VW Scirocco', '2.0L TFSI CDNC / CAEB', '1037508910_MED171', 211, 350, 474, 4, '\\bMED\\s*17\\.?1\\b(?![.\\d])|8K2907115'],
  ['MED172', 'MED17.2', 'Bosch MED17.2', 'bmw', 'Bosch', '0261S04145 / 7595284', 'TriCore TC1766', 'PETROL', 1536, 'MINI R56/R55 Cooper S/JCW / Ford', '1.6L Turbo N14 / EcoBoost', '1037501842_MED172', 175, 240, 412, 3, '\\bMED\\s*17\\.?2\\b(?![.\\d])'],

  // Row 26
  ['MED173', 'MED17.3', 'Bosch MED17.3 Family', 'fiat', 'Bosch', '0261S05810 / 51891020', 'TriCore TC1766 / TC1797', 'PETROL', 2048, 'Alfa Romeo / Fiat / Lancia / Maserati', 'TBi / MultiAir / V6 DI', '1037509001_MED173', 200, 320, 436, 3, '\\bMED\\s*17\\.?3\\b(?![.\\d])'],
  ['MED177', 'MED17.7', 'Bosch MED17.7 Family', 'mercedes', 'Bosch', '0261S07912 / A2769000100', 'TriCore TC1797', 'PETROL', 4096, 'Mercedes-Benz E/S/CLS/ML/AMG', 'M276 V6 / M278 V8 / M157', '1037524001_MED177', 435, 700, 526, 4, '\\bMED\\s*17\\.?7\\b(?![.\\d])'],
  ['MED912', 'MED9.1.2', 'Bosch MED9.1.2', 'vag', 'Bosch', '0261S05412 / 8J0907404F', 'Freescale MPC564', 'PETROL', 2048, 'Audi TT RS 8J / RS3 8P / RS Q3', '2.5L TFSI 5-Cyl (CEPA)', '1037513842_MED912', 340, 450, 468, 4, '\\bMED\\s*9\\.?1\\.?2\\b|8J0907404', true],
  ['MED1711', 'MED17.1.1', 'Bosch MED17.1.1', 'vag', 'Bosch', '0261S08324 / 4G0906560A', 'TriCore TC1797', 'PETROL', 4096, 'Audi RS6/RS7/S6/S7/S8 / R8 V10', '4.0L TFSI V8 / 5.2L V10', '1037538410_MED1711', 560, 700, 558, 4, '\\bMED\\s*17\\.?1\\.?1\\b|4G0906560', true],
  ['MED1716', 'MED17.1.6', 'Bosch MED17.1.6', 'vag', 'Bosch', '0261S06912 / 03H906023R', 'TriCore TC1797', 'PETROL', 4096, 'VW Touareg/Passat / Porsche Cayenne', '3.6L FSI VR6', '1037521840_MED1716', 300, 400, 492, 4, '\\bMED\\s*17\\.?1\\.?6\\b(?!\\.?2)|03H906023'],

  // Row 27
  ['MED1722', 'MED17.2.2', 'Bosch MED17.2.2', 'ford', 'Bosch', '0261S09124 / CV6A-12A650', 'TriCore TC1797', 'PETROL', 4096, 'Ford Focus ST/RS / Mustang / Mondeo', '2.0L / 2.3L EcoBoost', '1037534210_MED1722', 250, 360, 484, 4, '\\bMED\\s*17\\.?2\\.?2\\b|CV6A-?12A650', true],
  ['MED1730', 'MED17.3.0', 'Bosch MED17.3.0', 'fiat', 'Bosch', '0261S06842 / 51908412', 'TriCore TC1766 / TC1797', 'PETROL', 2048, 'Alfa Romeo / Fiat / Lancia', '1.4L / 1.75L TBi Turbo', '1037516240_MED1730', 200, 320, 438, 3, '\\bMED\\s*17\\.?3\\.?0\\b'],
  ['MED1731', 'MED17.3.1', 'Bosch MED17.3.1', 'fiat', 'Bosch', '0261S05914 / 51884210', 'TriCore TC1766', 'PETROL', 1536, 'Alfa Romeo Giulietta QV / 159 / 4C', '1.75L TBi 16V Turbo', '1037511428_MED1731', 235, 340, 444, 3, '\\bMED\\s*17\\.?3\\.?1\\b'],
  ['MED1733', 'MED17.3.3', 'Bosch MED17.3.3', 'fiat', 'Bosch', '0261S12412 / 55272104', 'TriCore TC1793', 'PETROL', 4096, 'Alfa Romeo Giulietta QV TCT / 4C', '1.75L TBi / 2.0T', '10SW009812_MED1733', 240, 350, 476, 4, '\\bMED\\s*17\\.?3\\.?3\\b'],
  ['MED1734', 'MED17.3.4', 'Bosch MED17.3.4', 'fiat', 'Bosch', '0261S09480 / 670004810', 'TriCore TC1797', 'PETROL', 4096, 'Maserati Ghibli / Quattroporte / Levante', '3.0L V6 / 3.8L V8 BiTurbo', '1037542910_MED1734', 410, 550, 534, 4, '\\bMED\\s*17\\.?3\\.?4\\b', true],

  // Row 28
  ['MED1735', 'MED17.3.5', 'Bosch MED17.3.5', 'fiat', 'Bosch', '0261S14210 / 55281940', 'TriCore TC1793', 'PETROL', 4096, 'Alfa Romeo Giulia/Stelvio QV / Maserati', '2.9L V6 BiTurbo / 3.8L V8', '10SW021940_MED1735', 510, 600, 562, 4, '\\bMED\\s*17\\.?3\\.?5\\b', true],
  ['MED1752', 'MED17.5.2', 'Bosch MED17.5.2', 'vag', 'Bosch', '0261S06480 / 06J906027J', 'TriCore TC1767', 'PETROL', 2048, 'VW Golf VI/Passat/Tiguan / Audi Q3', '1.8L / 2.0L TSI EA888', '1037522910_MED1752', 211, 280, 468, 3, '\\bMED\\s*17\\.?5\\.?2\\b(?![\\d])|06J906027'],
  ['MED1772', 'MED17.7.2', 'Bosch MED17.7.2', 'mercedes', 'Bosch', '0261S09512 / A2749000900', 'TriCore TC1797', 'PETROL', 4096, 'Mercedes-Benz A/CLA/C/E-Class', '1.6/2.0L M270/M274/M133', '2749024200_MED1772', 211, 350, 524, 4, '\\bMED\\s*17\\.?7\\.?2\\b'],
  ['MED1775', 'MED17.7.5', 'Bosch MED17.7.5', 'mercedes', 'Bosch', '0261S12492 / A1779001800', 'TriCore TC1793', 'PETROL', 4096, 'Mercedes-AMG C63/E63/GT/G63/S560', '4.0L V8 BiTurbo M176/177/178', '10SW024910_MED1775', 510, 700, 596, 4, '\\bMED\\s*17\\.?7\\.?5\\b|A177900[0-9]{4}', true],
  ['MED1793', 'MED17.9.3', 'Bosch MED17.9.3', 'honda', 'Bosch', '0261S11480 / 37820-5BF-E11', 'TriCore TC1793', 'PETROL', 4096, 'Honda Civic Type R FK2/FK8 / Accord', '2.0L K20C1 / 1.5T L15B7', '10SW017420_MED1793', 320, 400, 462, 4, '\\bMED\\s*17\\.?9\\.?3\\b|37820-?5BF', true],

  // Row 29
  ['MED1798', 'MED17.9.8', 'Bosch MED17.9.8', 'kia_hyundai', 'Bosch', '0261S07418 / 39110-2BAK5', 'TriCore TC1767', 'PETROL', 2048, 'Kia Cee\'d GT/Soul / Hyundai Veloster', '1.6L GDI / T-GDI Gamma', 'GGFS-EN56QS01C00', 204, 265, 418, 3, '\\bMED\\s*17\\.?9\\.?8\\b'],
  ['MED9510', 'MED9.5.10', 'Bosch MED9.5.10', 'vag', 'Bosch', '0261S02145 / 03C906056BA', 'Freescale MPC562', 'PETROL', 2048, 'VW Golf V/Jetta/Touran / Skoda Octavia', '1.6L / 2.0L FSI (BLF/BLX)', '1037378914_MED9510', 115, 155, 398, 3, '\\bMED\\s*9\\.?5\\.?10\\b|03C906056'],
  ['MED17162', 'MED17.1.62', 'Bosch MED17.1.62', 'vag', 'Bosch', '0261S17420 / 07K907404', 'TriCore TC1793', 'PETROL', 4096, 'Audi RS3 8V / TT RS 8S / RS Q3', '2.5L TFSI 5-Cyl (DAZA)', '10SW034812_MED17162', 400, 480, 578, 4, '\\bMED\\s*17\\.?1\\.?62\\b|07K907404', true],
  ['MED17520', 'MED17.5.20', 'Bosch MED17.5.20', 'vag', 'Bosch', '0261S04480 / 03C906016AK', 'TriCore TC1766', 'PETROL', 1536, 'VW Golf VI/Scirocco/Tiguan / Seat', '1.4L TSI EA111 (CAXA)', '1037506812_MED17520', 122, 200, 418, 3, '\\bMED\\s*17\\.?5\\.?20\\b'],
  ['MED17521', 'MED17.5.21', 'Bosch MED17.5.21', 'vag', 'Bosch', '0261S08912 / 04E906016B', 'TriCore TC1782', 'PETROL', 2560, 'VW Golf VII/Polo / Audi A3 / Leon', '1.2L / 1.4L TSI EA211', '1037541290_MED17521', 140, 250, 446, 3, '\\bMED\\s*17\\.?5\\.?21\\b|04E906016'],

  // Row 30
  ['MED17525', 'MED17.5.25', 'Bosch MED17.5.25', 'vag', 'Bosch', '0261S10842 / 04E906027GR', 'TriCore TC1782', 'PETROL', 2560, 'VW Golf VII/Polo/Passat / Skoda', '1.0/1.2/1.4 TSI EA211', '04E906027HD_9120', 150, 250, 458, 3, '\\bMED\\s*17\\.?5\\.?25\\b|04E906027'],
  ['MED17831', 'MED17.8.31', 'Bosch MED17.8.31', 'jlr', 'Bosch', '0261S09714 / DX23-12A650', 'TriCore TC1797', 'PETROL', 4096, 'Jaguar F-Type/XF/XJ / Range Rover', '3.0L V6 SC / 5.0L V8 SC', '1037540218_MED17831', 550, 680, 548, 4, '\\bMED\\s*17\\.?8\\.?31\\b|DX23-?12A650', true],
  ['MED17920', 'MED17.9.20', 'Bosch MED17.9.20', 'kia_hyundai', 'Bosch', '0261S10814 / 39110-2B310', 'TriCore TC1782', 'PETROL', 2560, 'Hyundai/Kia / Suzuki Multi-Model', '1.0–1.6L GDI / T-GDI', '10SW011842_MED17920', 120, 172, 412, 3, '\\bMED\\s*17\\.?9\\.?20\\b'],
  ['MED1742', 'MED17.4.2', 'Bosch MED17.4.2', 'peugeot', 'Bosch', '0261S06620 / 9677259480', 'TriCore TC1767', 'PETROL', 2048, 'Peugeot 207/308/3008 / Citroen DS3/C4', '1.6L THP EP6DT / EP6CDT Turbo', '1037516840_MED1742', 156, 240, 442, 3, 'MED\\s*17\\.?4\\.?2'],
  ['MEV1742', 'MEV17.4.2', 'Bosch MEV17.4.2', 'peugeot', 'Bosch', '0261S05824 / 9666934880', 'TriCore TC1767', 'PETROL', 2048, 'Peugeot 207/208/308 / Citroen C3/C4', '1.4L / 1.6L VTi EP3C / EP6C', '1037512490_MEV1742', 120, 160, 418, 3, 'MEV\\s*17\\.?4\\.?2'],
  ['MED1744', 'MED17.4.4', 'Bosch MED17.4.4', 'peugeot', 'Bosch', '0261S10654 / 9808924180', 'TriCore TC1793', 'PETROL', 4096, 'Peugeot 308 GT/GTi / 508 / DS4 / DS5', '1.6L THP EP6FDT / EP6FDTR', '10SW009420_MED1744', 205, 285, 488, 4, 'MED\\s*17\\.?4\\.?4'],
  ['MEV174', 'MEV17.4', 'Bosch MEV17.4', 'peugeot', 'Bosch', '0261S04618 / 9663193780', 'TriCore TC1766', 'PETROL', 1504, 'Peugeot 207/308 / Citroen C3/C4', '1.4L / 1.6L VTi 16V (EP3/EP6)', '1037398210_MEV174', 120, 160, 392, 3, 'MEV\\s*17\\.?4(?![.\\d])'],
  ['ME1788', 'ME17.8.8', 'Bosch ME17.8.8', 'china', 'Bosch', '0261S12714 / F01R00D892', 'TriCore TC1728', 'PETROL', 1536, 'Chery Tiggo / MG GS/3/5 / Haval / JAC', '1.5L / 1.6L / 2.0L Petrol & Turbo', '10SW014510_ME1788', 150, 210, 404, 3, 'ME\\s*17\\.?8\\.?8'],
  ['MEDC179', 'MEDC17.9', 'Bosch MEDC17.9', 'jlr', 'Bosch', '0281031942 / GX73-12C520', 'TriCore TC1793', 'DIESEL', 4096, 'Jaguar XE/XF/F-Pace / Evoque / Velar', '2.0L Ingenium AJ200D', '10SW019412_MEDC179', 180, 430, 612, 4, '\\bMEDC\\s*17\\.?9\\b|GX73-?12C520'],
  ['MEG1011', 'MEG1.0-1.1', 'Bosch MEG1.0 / MEG1.1', 'mercedes', 'Bosch', '0261205004 / 0261205006', 'Infineon C167 / 29F400', 'PETROL', 512, 'Smart ForTwo 450 / Roadster 452', '0.6L / 0.7L Turbo M160', '1037365180_MEG11', 82, 110, 224, 2, 'MEG\\s*1\\.?0[\\/\\s_-]?1\\.?1|MEG1011|026120500[46]'],

  // Row 31
  ['MEVD', 'MEVD17', 'Bosch MEVD17 Family', 'bmw', 'Bosch', '0261S07001 / 7619001', 'TriCore TC1797 / TC1793', 'PETROL', 4096, 'BMW / MINI / PSA Valvetronic', 'N13/N18/N20/N55/S55/B48', '1037530001_MEVD', 245, 350, 510, 4, '\\bMEVD(?:17)?\\b'],
  ['MEVD172G', 'MEVD17.2.G', 'Bosch MEVD17.2.G', 'bmw', 'Bosch', '0261S10442 / 8619236', 'TriCore TC1797', 'PETROL', 4096, 'BMW F30 335i/F22 M235i/F87 M2/F80 M3', '3.0L N55 / S55 TwinPower', '10SW008412_MEVD172G', 326, 450, 548, 4, 'MEVD\\s*17\\.?2\\.?G|0261S10442|8619236', true],
  ['MEVD172X', 'MEVD17.2.X', 'Bosch MEVD17.2.x Series', 'bmw', 'Bosch', '0261S06001 / 7618001', 'TriCore TC1797', 'PETROL', 4096, 'BMW / MINI F-Series Multi-Model', 'N18/N20/N55/S63 Series', '1037534001_MEVD172X', 245, 350, 522, 4, 'MEVD\\s*17\\.?2\\.?X'],
  ['MEVD1723', 'MEVD17.2.3', 'Bosch MEVD17.2.3', 'bmw', 'Bosch', '0261S10520 / 8627410', 'TriCore TC1793', 'PETROL', 4096, 'MINI F56 / BMW F45/F20/F30/i8', '1.5L B38 / 2.0L B48 Turbo', '10SW014210_MEVD1723', 192, 280, 534, 4, 'MEVD\\s*17\\.?2\\.?3|0261S10520|8627410'],
  ['MEVD1724', 'MEVD17.2.4', 'Bosch MEVD17.2.4', 'bmw', 'Bosch', '0261S08415 / 7640234', 'TriCore TC1797', 'PETROL', 4096, 'BMW F30 328i / F10 528i / X3', '2.0L N20B20 TwinPower', '00001874_0261S08', 245, 350, 524, 4, 'MEVD\\s*17\\.?2\\.?4|0261S07730|0261S08415|0261S08469|7640234', true],

  // Row 32
  ['MEVD1725', 'MEVD17.2.5', 'Bosch MEVD17.2.5', 'bmw', 'Bosch', '0261S07503 / 7642450', 'TriCore TC1797', 'PETROL', 4096, 'BMW F20 114i/116i/118i / F30 316i', '1.6L N13B16 Turbo', '1037528910_MEVD1725', 170, 250, 496, 4, 'MEVD\\s*17\\.?2\\.?5|0261S07503|0261S07958'],
  ['MEVD1726', 'MEVD17.2.6', 'Bosch MEVD17.2.6', 'bmw', 'Bosch', '0261S07231 / 7645890', 'TriCore TC1797', 'PETROL', 4096, 'BMW E70/F10/F25/F30 335i/535i/X5', '3.0L N55B30 Turbo', '1037529418_MEVD1726', 306, 400, 536, 4, 'MEVD\\s*17\\.?2\\.?6|0261S07231|0261S07921', true],
  ['MEVD1728', 'MEVD17.2.8', 'Bosch MEVD17.2.8', 'bmw', 'Bosch', '0261S07823 / 8608410', 'TriCore TC1797', 'PETROL', 4096, 'BMW F10 M5 / F12 M6 / X5M / 550i', '4.4L S63TU / N63TU V8', '1037536812_MEVD1728', 560, 680, 582, 4, 'MEVD\\s*17\\.?2\\.?8|0261S07823|0261S08681', true],
  ['MEVD1729', 'MEVD17.2.9', 'Bosch MEVD17.2.9', 'bmw', 'Bosch', '0261S09491 / 8612840', 'TriCore TC1797', 'PETROL', 4096, 'BMW F22/F30/F32/F10 220i/320i/328i', '2.0L N20 / N26 TwinPower', '1037542180_MEVD1729', 245, 350, 528, 4, 'MEVD\\s*17\\.?2\\.?9|0261S09491|0261S09778', true],
  ['MG1CS003', 'MG1CS003', 'Bosch MG1CS003', 'bmw', 'Bosch', '0261S15638 / 8674120', 'Infineon AURIX TC298', 'PETROL', 4096, 'BMW G20/F30/G30 M340i/540i/330i', '2.0L B48 / 3.0L B58 Turbo', '00005E14_B58', 374, 500, 586, 4, 'MG1CS003|0261S15638|0261S15912|8674120', true],

  // Row 33
  ['MG1CS015', 'MG1CS015', 'Bosch MG1CS015', 'ford', 'Bosch', '0261S18110 / HL3A-12A650', 'AURIX TC277 / SPC5777', 'PETROL', 8192, 'Ford Mustang/F-150/Focus ST/Ranger', '2.3/2.7/3.5T & 5.0L Coyote', '10SW041290_MG1CS015', 450, 529, 612, 5, 'MG1CS015|HL3A-?12A650', true],
  ['MG1CS201', 'MG1CS201', 'Bosch MG1CS201', 'bmw', 'Bosch', '0261S18524 / 8688410', 'Infineon AURIX TC298', 'PETROL', 8192, 'BMW G20/G30/G01/F40 / MINI F56', 'B38 / B48 / B58C Turbo', '10SW048120_MG1CS201', 258, 400, 604, 5, 'MG1CS201|0261S18524|8688410', true],
  ['MJD6', 'MJD 6JF', 'Magneti Marelli MJD6', 'fiat', 'Magneti Marelli', '51784910 / 55198924', 'Freescale MPC555 / MPC563', 'DIESEL', 2048, 'Fiat Punto/Panda / Opel Corsa / Suzuki', '1.3L Multijet / CDTi', '1092S162_MJD6JF', 70, 180, 342, 3, 'MJD\\s*6(?:JF|JO|O2|O3)?\\b'],
  ['MJD6F3', 'MJD 6F3', 'Magneti Marelli MJD 6F3', 'fiat', 'Magneti Marelli', '51806508 / MJD6F3.PB', 'Freescale MPC563', 'DIESEL', 2048, 'Fiat Grande Punto/500/Doblo/Fiorino', '1.3L Multijet 16V', '3542P780_MJD6F3', 90, 200, 368, 3, 'MJD\\s*6F3'],
  ['MJET', 'MJET', 'Marelli Multijet Family', 'fiat', 'Magneti Marelli', '51854490 / MJD8F3', 'MPC5565 / MPC563', 'DIESEL', 2048, 'Fiat / Alfa / Lancia / Opel / Suzuki', '1.3L Multijet / MJD 6-8-9', '55246590_MJET', 95, 200, 384, 3, '\\bMJET\\b|MJD\\s*[89][DF]'],

  // Row 34
  ['MM7GV', 'IAW 7GV', 'Marelli MM7GV (IAW 7GV)', 'vag', 'Magneti Marelli', '03C906014 / IAW7GV', 'Freescale MPC5534', 'PETROL', 832, 'VW Polo/Golf / Skoda Fabia / Seat', '1.4L / 1.6L MPI (CFNA/CGGB)', '03C906014B_7GV', 105, 153, 312, 2, 'MM\\s*7GV|IAW\\s*7GV|03C906014'],
  ['MM8GMK', 'IAW 8GMK', 'Marelli MM8GMK (8GMK)', 'fiat', 'Magneti Marelli', '55269812 / IAW8GMK', 'SPC564A80', 'PETROL', 2048, 'Fiat 500X/124 / Alfa / Jeep Renegade', '1.4L MultiAir Turbo', '55269812_8GMK', 170, 250, 396, 3, 'MM\\s*8GMK|IAW\\s*8GMK|\\b8GMK\\b'],
  ['MM10JA', 'IAW 10JA', 'Marelli MM10JA (10JA)', 'fiat', 'Magneti Marelli', '52114890 / IAW10JA', 'SPC564 / AURIX TC275', 'PETROL', 4096, 'Fiat 500X/Tipo / Alfa / Jeep Compass', '1.0L / 1.3L FireFly / 1.4T', '52114890_10JA', 150, 270, 442, 4, 'MM\\s*10JA|IAW\\s*10JA|\\b10JA\\b'],
  ['MS42', 'MS42', 'Siemens MS42', 'bmw', 'Siemens', '5WK9037 / 7500255', 'Infineon C167 / 29F400', 'PETROL', 512, 'BMW E46/E39/Z3 320i/323i/328i', '2.0/2.5/2.8L M52TU I6', '01100AD01000_MS42', 193, 280, 294, 2, '\\bMS42\\b|5WK9037|7500255'],
  ['MS43', 'MS43', 'Siemens MS43', 'bmw', 'Siemens', '5WK90012 / 7519308', 'Infineon C167 / 29F400', 'PETROL', 512, 'BMW E46/E39/E53/Z3/Z4 325i/330i', '2.2/2.5/3.0L M54 I6', '430069_MS43', 231, 300, 318, 2, '\\bMS43\\b|5WK90012|7519308|430069'],

  // Row 35
  ['MS45', 'MS45', 'Siemens MS45 / MS45.1', 'bmw', 'Siemens', '5WK93018 / 7545150', 'Freescale MPC555', 'PETROL', 512, 'BMW E60/E83/E85/E46 525i/530i/X3', '2.5L / 3.0L M54 I6', '456001_MS45', 231, 300, 342, 2, '\\bMS45\\.?1?\\b|5WK93018|7545150'],
  ['MSD8X', 'MSD8X', 'Siemens/Conti MSD8x', 'bmw', 'Continental / Siemens', '5WK93600 / 7583001', 'TriCore TC1796', 'PETROL', 2048, 'BMW E/F-Series N43/N53/N54/N63/N74', 'MSD80/81/85/87 Family', 'IJE0S_MSD8X', 306, 400, 488, 4, '\\bMSD8X\\b'],
  ['MSD80', 'MSD80', 'Siemens MSD80', 'bmw', 'Siemens / VDO', '5WK93628 / 7583330', 'TriCore TC1796', 'PETROL', 2048, 'BMW E90/E92/E60/E82 135i/335i/535i', '3.0L N54 BiTurbo / N53', 'I8A0S_MSD80', 306, 400, 482, 4, '\\bMSD80\\b|5WK93628|7583330|\\bI8A0S\\b', true],
  ['MSD85', 'MSD85', 'Continental MSD85', 'bmw', 'Continental', '5WK93710 / 7603842', 'TriCore TC1796', 'PETROL', 2048, 'BMW F01/F10/E70/E71 550i/750i/X5M', '4.4L N63 / S63 V8 BiTurbo', '7603842_MSD85', 407, 600, 514, 4, '\\bMSD85\\b|7603842', true],
  ['MSD87', 'MSD87', 'Continental MSD87', 'bmw', 'Continental', '5WK93910 / 7618240', 'TriCore TC1796', 'PETROL', 2048, 'BMW F01/F02 760i / Rolls-Royce', '6.0L / 6.6L N74 V12', '7618240_MSD87', 544, 750, 526, 4, '(?<!DME)\\bMSD87\\b|7618240'],

  // Row 36
  ['MSS51', 'MSS51', 'Siemens MSS50 / MSS51', 'bmw', 'Siemens', '5WK9303 / 7832140', 'Motorola MC68332', 'PETROL', 512, 'BMW E39 M5 / E36 M3 / Z8', '3.2L S50 / 4.9L S62 V8', '140501_MSS51', 400, 500, 276, 2, '\\bMSS5[012]\\b|5WK9303'],
  ['MSS54', 'MSS54', 'Siemens MSS54 / HP', 'bmw', 'Siemens', '5WK9308 / 7837328', 'Dual AM29F200 / 29F400', 'PETROL', 512, 'BMW E46 M3 / CSL / Z3 M / Z4 M', '3.2L S54B32 I6', '0401_MSS54HP', 343, 365, 298, 2, '\\bMSS54(?:HP)?\\b|5WK9308|7837328', true],
  ['MSV90', 'MSV90', 'Continental MSV90', 'bmw', 'Continental', '5WK92710 / 7626910', 'TriCore TC1796', 'PETROL', 2048, 'BMW F10/F25/E70 523i/528i/X3 28i', '2.5L / 3.0L N52B25/B30', '7626910_MSV90', 258, 310, 444, 3, '(?<!DME)\\bMSV90\\b|7626910'],
  ['MT38', 'MT38', 'Delphi MT38', 'kia_hyundai', 'Delphi', '39110-3C / 39106-3E', 'TriCore TC1766 / MPC563', 'PETROL', 1536, 'Hyundai Genesis/Santa Fe / Kia Sorento', '2.7/3.3/3.8L Lambda V6', 'K0T38_3C810_MT38', 290, 358, 392, 3, '\\bMT38\\b|39110-?3C'],
  ['RE360050G54', 'RE360050G54', 'RE360050G54 (Omegas Plus)', 'commercial', 'Landi Renzo', 'RE360050G54', '32-bit Flash MCU', 'PETROL', 1024, 'Landi Renzo Omegas Plus Bi-Fuel', 'LPG / CNG Dual-Fuel System', 'RE360050G54', 120, 160, 180, 2, 'RE360050G54|RE360050'],

  // Row 37
  ['SID201', 'SID201', 'Siemens SID201', 'jlr', 'Siemens / VDO', '5WS40328C / NNN500820', 'Freescale MPC563', 'DIESEL', 2048, 'Jaguar S-Type/XF/XJ / Land Rover D3', '2.7L TDV6 Lion Diesel', '5WS40328C_SID201', 190, 440, 464, 3, 'SID\\s*201'],
  ['SID208', 'SID208', 'Continental SID208', 'ford', 'Continental', 'S180146101 / CC11-12A650', 'TriCore TC1797', 'DIESEL', 4096, 'Ford Transit/Ranger / PSA Boxer / Defender', '2.2L TDCi / HDi Duratorq', 'CC11-14C204_SID208', 155, 385, 562, 4, 'SID\\s*208|CC11-?12A650'],
  ['SID209', 'SID209', 'Continental SID209', 'ford', 'Continental', 'S180155101 / AB39-12A650', 'TriCore TC1797', 'DIESEL', 4096, 'Ford Ranger T6 / Everest / Transit', '2.2L / 3.2L TDCi I5', 'AB39-14C204_SID209', 200, 470, 578, 4, 'SID\\s*209|AB39-?12A650'],
  ['SID211', 'SID211', 'Continental SID211', 'ford', 'Continental', 'S180242101 / GK21-12A650', 'TriCore TC1791', 'DIESEL', 4096, 'Ford Transit / Transit Custom', '2.0L EcoBlue Panther Euro 6', 'GK21-14C204_SID211', 170, 405, 594, 4, 'SID\\s*211|GK21-?12A650'],
  ['SID301', 'SID301', 'Siemens SID301', 'renault', 'Siemens / VDO', 'S122326101 / 8200688514', 'Freescale MPC561/562', 'DIESEL', 2048, 'Renault Megane II/Scenic/Clio III', '1.5L K9K dCi', '8200688514_SID301', 106, 240, 438, 3, 'SID\\s*301'],

  // Row 38
  ['SID305', 'SID305', 'Continental SID305', 'nissan', 'Continental', 'S180067141 / 23710-BB61B', 'TriCore TC1766', 'DIESEL', 2048, 'Nissan Qashqai/Juke / Renault Megane', '1.5L K9K dCi', '23710-BB61B', 110, 240, 472, 3, 'SID\\s*305'],
  ['SID306', 'SID306', 'Continental SID306', 'renault', 'Continental', 'S180088101 / 23710-1420R', 'TriCore TC1766', 'DIESEL', 1536, 'Dacia Duster/Sandero/Logan / Renault', '1.5L K9K dCi', '237101420R_SID306', 90, 200, 456, 3, 'SID\\s*306'],
  ['SID307', 'SID307', 'Continental SID307', 'renault', 'Continental', 'S180152101 / 23710-4812R', 'TriCore TC1767', 'DIESEL', 2048, 'Renault Megane/Clio/Captur / MB A180d', '1.5L K9K / OM607 dCi', '237104812R_K9K', 110, 260, 486, 4, 'SID\\s*307'],
  ['SID309', 'SID309', 'Continental SID309', 'renault', 'Continental', 'S180182101 / 23710-6218R', 'TriCore TC1767', 'DIESEL', 2048, 'Renault Master/Megane / Opel Movano', '1.5L K9K / 2.3L M9T dCi', '237106218R_SID309', 165, 360, 514, 4, 'SID\\s*309'],
  ['SID310', 'SID310', 'Continental SID310', 'renault', 'Continental', 'S180216101 / 23710-9412R', 'TriCore TC1791', 'DIESEL', 3072, 'Renault/Nissan/Dacia/Mercedes Euro 6', '1.5L K9K / 2.3L M9T dCi', '237109412R_SID310', 110, 260, 548, 4, 'SID\\s*310'],

  // Row 39
  ['SID803A', 'SID803A', 'Siemens SID803A', 'peugeot', 'Siemens / VDO', '5WS40421C / 9661642180', 'Freescale MPC561/562', 'DIESEL', 2048, 'Peugeot 307/407 / Citroen / Ford / Volvo', '2.0L HDi / TDCi DW10B', '5WS40421C_SID803A', 136, 320, 462, 3, 'SID\\s*803A?'],
  ['SID807', 'SID807', 'Continental SID807', 'peugeot', 'Continental', 'S180123001 / 9666681180', 'TriCore TC1797', 'DIESEL', 2048, 'Peugeot 308/508 / Citroen / Ford / Volvo', '1.6L HDi / TDCi DV6C', '9666681180_DV6', 112, 270, 494, 4, 'SID\\s*807(?![A])'],
  ['SIM2K', 'SIM2K 14X', 'Continental SIM2K Series', 'kia_hyundai', 'Continental / Siemens', '39110-2G500 / KR77285124', 'MPC561 / TriCore TC1767', 'PETROL', 2048, 'Kia Optima/Sportage / Hyundai Sonata', '2.0L / 2.4L Theta II / Nu', 'KR77285124_SIM2K', 165, 198, 386, 3, 'SIM2K(?![-_ ]?(?:140|141|240|241|242|250|260|340|341|43|47)\\b)'],
  ['SIM4LKE', 'SIM4LKE', 'Siemens SIM4LKE', 'mercedes', 'Siemens / VDO', '5WK90520 / A2711538579', 'Infineon C167 / 29F800', 'PETROL', 1024, 'Mercedes-Benz W203/W211/R171/W209', '1.8L M271 Kompressor', 'A2711538579_SIM4LKE', 163, 240, 344, 2, 'SIM4LKE|A271153[0-9]{4}'],
  ['SIM266', 'SIM266', 'Siemens SIM266', 'mercedes', 'Siemens / VDO', '5WK90910 / A2661539879', 'Freescale MPC561/562', 'PETROL', 2048, 'Mercedes-Benz W169 A / W245 B-Class', '1.5/1.7/2.0/2.0T M266', 'A2661539879_SIM266', 193, 280, 368, 3, 'SIM\\s*266|A266153[0-9]{4}'],

  // Row 40
  ['SIM271KE', 'SIM271KE', 'Continental SIM271KE 2.0', 'mercedes', 'Continental / Siemens', '5WK90940 / A2711500391', 'TriCore TC1796', 'PETROL', 2048, 'Mercedes-Benz W204/W212 C180K/C200K', '1.8L M271 Kompressor', '2719022600_SIM271KE', 184, 250, 418, 3, 'SIM\\s*271KE'],
  ['SIMOS', 'SIMOS', 'Continental SIMOS Family', 'vag', 'Siemens / Continental', '06A906033 / 03C906024', 'C167 / TriCore / AURIX', 'PETROL', 2048, 'VAG Multi-Generation Petrol', 'MPI / TSI / TFSI Family', '06K906071_SIMOS', 180, 280, 420, 3, '\\bSIMOS\\b'],
  ['SIMOS8', 'SIMOS8', 'Continental SIMOS 8.x', 'vag', 'Continental', '4G0907551 / 8K0907551', 'TriCore TC1796', 'PETROL', 2048, 'Audi S4/S5/A6/A7/Q7/A8', '2.8/3.2 FSI & 3.0 TFSI SC', '8K0907551B_SIMOS8', 333, 440, 488, 4, '\\bSIMOS\\s*8\\b(?![.\\d])'],
  ['SIMOS10', 'SIMOS10', 'Continental SIMOS 10.x', 'vag', 'Continental', '03F906070AF / 03F907309', 'TriCore TC1767', 'PETROL', 2048, 'VW Golf/Polo/Touran / Audi A1/A3', '1.2L TSI EA111 (CBZA/CBZB)', '03F906070AF_SIMOS10', 105, 175, 396, 3, '\\bSIMOS\\s*10\\b(?![.\\d])'],
  ['SIMOS11', 'SIMOS11.1', 'Continental SIMOS 11.1', 'vag', 'Continental', '03E906019Q / 03E906023', 'TriCore TC1762', 'PETROL', 1536, 'VW Polo / Skoda Fabia / Seat Ibiza', '1.2L MPI 12V (CGPA/CGPB)', '03E906019Q_SIMOS11', 70, 112, 312, 2, '\\bSIMOS\\s*11(?:\\.?1)?\\b|03E906019'],

  // Row 41
  ['SIMOS12', 'SIMOS12', 'Continental SIMOS 12.x', 'vag', 'Continental', '8V0906264 / 06K907425A', 'TriCore TC1797', 'PETROL', 4096, 'Audi A3/A4/A5/Q5 / VW / Skoda', '1.8L / 2.0L TSI EA888 Gen 3', '8V0906264_SIMOS12', 180, 280, 494, 4, '\\bSIMOS\\s*12\\b(?![.\\d])'],
  ['SIMOS16', 'SIMOS16', 'Continental SIMOS 16.1/16.2', 'vag', 'Continental', '4G0907551A / 4M0907551', 'TriCore TC1791', 'PETROL', 4096, 'Audi A6/A7 C7.5 / Q7 4M / S4 / A8', '3.0L TFSI V6 SC (CREC)', '4G0907551AA_SIMOS16', 333, 440, 542, 4, '\\bSIMOS\\s*16(?:\\.?[12])?\\b|4M0907551', true],
  ['SIMOS18', 'SIMOS18', 'Continental SIMOS 18.x', 'vag', 'Continental', '5G0906259A / 8V0906259A', 'TriCore TC1791', 'PETROL', 4096, 'VW Golf VII GTI/R / Audi S3 / Cupra', '1.8L / 2.0L TSI EA888 Gen 3', '5G0906259_SIMOS18', 230, 350, 536, 4, '\\bSIMOS\\s*18\\b(?![.\\d])', true],
  ['SIMOS19', 'SIMOS19', 'Continental SIMOS 19.x', 'vag', 'Continental', '5H0906259A / 8Y0906259A', 'AURIX TC387 / TC397', 'PETROL', 8192, 'VW Golf 8 GTI/R / Audi S3 8Y / Cupra', '2.0L TSI EA888 Gen 4 Evo', '5H0906259_SIMOS19', 245, 370, 612, 5, '\\bSIMOS\\s*19\\b(?![.\\d])', true],
  ['SIMOS22', 'SIMOS2.2', 'Siemens SIMOS 2.2', 'vag', 'Siemens', '06A906019BQ / 06A906018', 'Infineon C167 / 29F200', 'PETROL', 256, 'VW Golf IV/Bora/New Beetle / A3 8L', '1.6L / 2.0L 8V MPI', '06A906019BQ_SIMOS22', 101, 145, 224, 2, '\\bSIMOS\\s*2\\.?2\\b|06A906019'],

  // Row 42
  ['SIMOS84', 'SIMOS8.4', 'Continental SIMOS 8.4', 'vag', 'Continental', '8K0907551D / 4L0910551', 'TriCore TC1796', 'PETROL', 2048, 'Audi S4 B8 / S5 / A6 / Q7', '3.0L TFSI V6 SC (CAKA/CCBA)', '8K0907551D_SIMOS84', 333, 440, 496, 4, '\\bSIMOS\\s*8\\.?4\\b', true],
  ['SIMOS121', 'SIMOS12.1', 'Continental SIMOS 12.1', 'vag', 'Continental', '8V0906264B / 8K5907115', 'TriCore TC1797', 'PETROL', 4096, 'Audi A3 8V / A4 / A5 / Seat Leon', '1.8L / 2.0L TSI Gen 3 (CJSA)', '8V0906264B_SIMOS121', 180, 280, 502, 4, '\\bSIMOS\\s*12\\.?1\\b'],
  ['SIMOS122', 'SIMOS12.2', 'Continental SIMOS 12.2', 'vag', 'Continental', '8K5907115N / 4G0906264', 'TriCore TC1797', 'PETROL', 4096, 'Audi A4/A5/A6/Q5 MLB', '1.8L / 2.0L TFSI Gen 3 (CNCD)', '8K5907115N_SIMOS122', 225, 350, 508, 4, '\\bSIMOS\\s*12\\.?2\\b'],
  ['SIMOS181', 'SIMOS18.1', 'Continental SIMOS 18.1', 'vag', 'Continental', '5G0906259D / 8V0906259D', 'TriCore TC1791', 'PETROL', 4096, 'VW Golf VII GTI/R / Audi S3 8V', '2.0L TSI EA888 (CHHB/CJXC)', '5G0906259D_0003', 300, 380, 542, 4, '\\bSIMOS\\s*18\\.?1\\b(?![\\d])', true],
  ['SIMOS186', 'SIMOS18.6', 'Continental SIMOS 18.6', 'vag', 'Continental', '5G0906259Q / 8V0906259K', 'TriCore TC1791', 'PETROL', 4096, 'VW Golf 7.5 GTI/R / S3 / Cupra 300', '2.0L TSI (DJHA/DLBA)', '5G0906259Q_SIMOS186', 310, 400, 554, 4, '\\bSIMOS\\s*18\\.?6\\b', true],

  // Row 43
  ['SIMOS192', 'SIMOS19.2', 'Continental SIMOS 19.2', 'vag', 'Continental', '06N907309A / 8W0907115G', 'Infineon AURIX TC387', 'PETROL', 8192, 'Audi A4/A5/Q5 / VW Tiguan Evo', '2.0L TSI EA888 Gen 4', '06N907309A_SIMOS192', 265, 370, 616, 5, '\\bSIMOS\\s*19\\.?2\\b', true],
  ['SIMOS193', 'SIMOS19.3', 'Continental SIMOS 19.3', 'vag', 'Continental', '5H0906259C', 'Infineon AURIX TC397', 'PETROL', 8192, 'VW Golf 8 GTI / Octavia RS / Cupra', '2.0L TSI EA888 Evo4 (DNPA)', '5H0906259C_SIMOS193', 245, 370, 624, 5, '\\bSIMOS\\s*19\\.?3\\b(?!62)', true],
  ['SIMOS851', 'SIMOS8.51', 'Continental SIMOS 8.51', 'vag', 'Continental', '8K5907551G / 4G0907551J', 'TriCore TC1796', 'PETROL', 2048, 'Audi S4 B8.5 / S5 / SQ5 / A6 / A7', '3.0L TFSI V6 SC (CGXC/CTUB)', '8K5907551G_SIMOS851', 354, 470, 518, 4, '\\bSIMOS\\s*8\\.?51\\b', true],
  ['SIMOS1010', 'SIMOS10.10', 'Continental SIMOS 10.10', 'vag', 'Continental', '03F906070FJ', 'TriCore TC1767', 'PETROL', 2048, 'VW Golf VI/Polo / Skoda Fabia/Yeti', '1.2L TSI EA111 (CBZB)', '03F906070FJ_S1010', 105, 175, 404, 3, '\\bSIMOS\\s*10\\.?10\\b'],
  ['SIMOS1022', 'SIMOS10.22', 'Continental SIMOS 10.22', 'vag', 'Continental', '03F906070HD', 'TriCore TC1767', 'PETROL', 2048, 'VW Polo/Beetle/Caddy / Seat Ibiza', '1.2L TSI EA111 (CBZA/CBZB)', '03F906070HD_S1022', 105, 175, 408, 3, '\\bSIMOS\\s*10\\.?22\\b'],

  // Row 44
  ['SIMOS1810', 'SIMOS18.10', 'Continental SIMOS 18.10', 'vag', 'Continental', '5G0906259R / 06K906071', 'TriCore TC1791', 'PETROL', 4096, 'VW Golf 7.5/T-Roc/Tiguan / Audi Q2', '2.0L TSI Gen 3B (DKZA/CZPB)', '5G0906259R_S1810', 190, 320, 562, 4, '\\bSIMOS\\s*18\\.?10\\b', true],
  ['SIMOS1812', 'SIMOS18.12', 'Continental SIMOS 18.12', 'vag', 'Continental', '2G0906259', 'TriCore TC1791', 'PETROL', 4096, 'VW Polo AW GTI / Audi A1 40 TFSI', '2.0L TSI (CZPC/DKZC)', '2G0906259A_S1812', 200, 320, 566, 4, '\\bSIMOS\\s*18\\.?12\\b|2G0906259', true],
  ['SIMOS1841', 'SIMOS18.41', 'Continental SIMOS 18.41', 'vag', 'Continental', '4K0907115A / 8W0907115A', 'TriCore TC1791', 'PETROL', 4096, 'Audi A4 B9/A5/Q5/A6 MLB Evo', '2.0L TFSI (CYMC/DLHB)', '8W0907115A_S1841', 252, 370, 574, 4, '\\bSIMOS\\s*18\\.?41\\b(?![\\s_-]*C8)', true],
  ['SIMOS1841C8', 'SIMOS18.41 C8', 'SIMOS 18.41 (Audi C8)', 'vag', 'Continental', '4K0907115C / 4K0906259', 'TriCore TC1791', 'PETROL', 4096, 'Audi A6 / A7 C8 45 TFSI', '2.0L TFSI MHEV (DKNA)', '4K0907115C_S1841C8', 245, 370, 582, 4, 'SIMOS\\s*18\\.?41[\\s_-]*C8|4K0907115C', true],
  ['SIMOS19362', 'SIMOS19.3-19.6.2', 'SIMOS 19.3 / 19.6.2', 'vag', 'Continental', '5H0906259E / 8Y0906259E', 'Infineon AURIX TC397', 'PETROL', 8192, 'VW Golf 8 R / Audi S3 8Y / Formentor', '2.0L TSI Evo4 (DNFG/DNFC)', '5H0906259E_S19362', 320, 420, 638, 5, 'SIMOS\\s*19\\.?3\\.?6\\.?2|SIMOS19362', true],

  // Row 45 — Japanese Car ECUs: Toyota / Lexus Denso (with OEM Part # & Calibration ID)
  ['TOY2KD', 'DENSO HILUX 2KD', 'Toyota Hilux / Hiace 2KD-FTV', 'toyota', 'Denso', '89661-0KW60 / 89661-0K480', 'NEC 76F0038 / 76F0085', 'DIESEL', 992, 'Toyota Hilux KUN25 / Hiace / Fortuner', '2.5L 2KD-FTV D-4D', '89663-0KR72', 144, 343, 420, 4, '89661-?0KW60|89663-?0KR72|89661-?0K480'],
  ['TOY1VD', 'DENSO LC200 1VD', 'Toyota Land Cruiser 200 1VD-FTV', 'toyota', 'Denso', '89661-60F60 / 89661-60S30', 'NEC 76F0070 / 76F0085', 'DIESEL', 992, 'Toyota Land Cruiser VDJ200 / LC70', '4.5L 1VD-FTV V8 Twin-Turbo D-4D', '89663-60A62', 268, 650, 486, 4, '89661-?60F60|89663-?60A62|89661-?60S30'],
  ['TOY1GR', 'DENSO PRADO 1GR', 'Toyota Prado / 4Runner 1GR-FE', 'toyota', 'Denso', '89661-60L70 / 89661-60N00', 'NEC 76F0085 / 76F0196', 'PETROL', 1024, 'Toyota Land Cruiser Prado 150 / FJ / 4Runner', '4.0L 1GR-FE Dual VVT-i V6', '89663-60E65', 271, 381, 392, 4, '89661-?60L70|89663-?60E65|89661-?60N00'],
  ['TOY3UR', 'DENSO LX570 3UR', 'Toyota LC200 / LX570 3UR-FE', 'toyota', 'Denso', '89661-60R20 / 89661-60F80', 'NEC 76F0085 / 76F0196', 'PETROL', 1280, 'Lexus LX570 / Toyota LC200 / Tundra', '5.7L 3UR-FE V8 Petrol', '89663-60M50', 383, 546, 412, 4, '89661-?60R20|89663-?60M50|89661-?60F80'],
  ['LEX2GR', 'DENSO LEXUS 2GR', 'Lexus RX350 / IS350 / ES350 2GR', 'toyota', 'Denso', '89661-48E80 / 89661-33C30', 'NEC 76F0085 / 76F0196', 'PETROL', 1024, 'Lexus RX350 / IS350 / GS350 / Camry V6', '3.5L 2GR-FE / 2GR-FSE V6', '89663-48E00', 306, 375, 404, 4, '89661-?48E80|89663-?48E00|89661-?33C30'],
  ['TOY2ZR', 'DENSO COROLLA ZR', 'Toyota Corolla / Yaris 1ZR/2ZR', 'toyota', 'Denso', '89661-02K23 / 89661-42851', 'NEC 76F0039 / 76F0070', 'PETROL', 768, 'Toyota Corolla E150/E170 / Yaris / Auris', '1.6L 1ZR-FE / 1.8L 2ZR-FE', '89663-02E63', 132, 160, 344, 3, '89661-?02K23|89663-?02E63|89661-?42851'],
  ['TOY1GD204', 'DENSO 1GD R7F701202', 'Denso R7F701202 1GD-FTV', 'toyota', 'Denso', '89663-FA310-', 'Renesas R7F701202', 'DIESEL', 4096, 'Toyota Hilux / Fortuner / Prado 150 (2021)', '2.8L 1GD-FTV Turbo-Diesel · 204.0 PS / 150.0 kW (AT)', '89663-FA310', 204, 500, 542, 4, '89663-?FA310-?|3FA31000|(?:1GD[-_ ]?FTV.*R7F701202|R7F701202.*1GD[-_ ]?FTV)'],

  // Row 45B — Toyota Petrol GEN1 / GEN2 (32 Engine Families with exact 89661/89663 Part Numbers & Flash Sizes)
  ['TOY1ARFE', 'DENSO 1AR-FE', 'Toyota Denso 1AR-FE (2.7L)', 'toyota', 'Denso', '89661-0E440 / 89661-0T090', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1024, 'Toyota Highlander / Venza / RAV4 / Sienna', '2.7L 1AR-FE Dual VVT-i', '89663-0E450', 185, 247, 368, 4, '1AR[-_ ]?FE|89661-?0E440|89663-?0E450'],
  ['TOY1AZFE', 'DENSO 1AZ-FE', 'Toyota Denso 1AZ-FE (2.0L)', 'toyota', 'Denso', '89661-42B70 / 89661-05640', 'NEC 76F0039 / 76F0070 (Gen1)', 'PETROL', 736, 'Toyota RAV4 XA20/XA30 / Avensis / Camry', '2.0L 1AZ-FE VVT-i', '89663-42470', 152, 194, 336, 3, '1AZ[-_ ]?FE|89661-?42B70|89663-?42470'],
  ['TOY1KRFE', 'DENSO 1KR-FE', 'Toyota Denso 1KR-FE (1.0L)', 'toyota', 'Denso', '89661-0H080 / 89661-0D340', 'NEC 76F0038 / 76F0040 (Gen1)', 'PETROL', 512, 'Toyota Yaris / Aygo / Passo / Vitz', '1.0L 1KR-FE 3-Cyl VVT-i', '89663-0H060', 69, 93, 298, 3, '1KR[-_ ]?FE|89661-?0H080|89663-?0H060'],
  ['TOY1NRFE', 'DENSO 1NR-FE', 'Toyota Denso 1NR-FE (1.33L)', 'toyota', 'Denso', '89661-0D520 / 89661-52G90', 'NEC 76F0070 / 76F0196 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Yaris / Auris / Corolla / Etios', '1.33L 1NR-FE Dual VVT-i', '89663-0D790', 99, 128, 326, 4, '1NR[-_ ]?FE|89661-?0D520|89663-?0D790'],
  ['TOY1NZFXE', 'DENSO 1NZ-FXE', 'Toyota Denso 1NZ-FXE (1.5L Hybrid)', 'toyota', 'Denso', '89661-47290 / 89661-52M40', 'NEC 76F0039 / 76F0070 (Gen1)', 'PETROL', 768, 'Toyota Prius NHW20 / Aqua / Prius C', '1.5L 1NZ-FXE Atkinson Hybrid', '89663-47220', 110, 115, 332, 3, '1NZ[-_ ]?FXE|89661-?47290|89663-?47220'],
  ['TOY1NZFE', 'DENSO 1NZ-FE', 'Toyota Denso 1NZ-FE (1.5L)', 'toyota', 'Denso', '89661-52D10 / 89661-0D430', 'NEC 76F0038 / 76F0070 (Gen1)', 'PETROL', 736, 'Toyota Yaris / Vios / Corolla Axio / Echo', '1.5L 1NZ-FE VVT-i', '89663-52A40', 109, 141, 324, 3, '1NZ[-_ ]?FE|89661-?52D10|89663-?52A40'],
  ['TOY1TRFE', 'DENSO 1TR-FE', 'Toyota Denso 1TR-FE (2.0L)', 'toyota', 'Denso', '89661-0K880 / 89661-26B20', 'NEC 76F0039 / 76F0085 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Hilux / Innova / HiAce / Fortuner', '2.0L 1TR-FE VVT-i', '89663-0K760', 136, 182, 340, 4, '1TR[-_ ]?FE|89661-?0K880|89663-?0K760'],
  ['TOY1URFSE', 'DENSO 1UR-FSE', 'Toyota/Lexus Denso 1UR-FSE (4.6L D-4S)', 'toyota', 'Denso', '89661-50B40 / 89661-30E50', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1024, 'Lexus LS460 / GS460 / Crown Majesta', '4.6L 1UR-FSE D-4S V8', '89663-50620', 380, 498, 416, 4, '1UR[-_ ]?FSE|89661-?50B40|89663-?50620'],
  ['TOY1URFE', 'DENSO 1UR-FE', 'Toyota Denso 1UR-FE (4.6L V8)', 'toyota', 'Denso', '89661-60N80 / 89661-0CH20', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1280, 'Toyota Land Cruiser 200 / Tundra / GX460', '4.6L 1UR-FE Dual VVT-i V8', '89663-60L50', 310, 439, 408, 4, '1UR[-_ ]?FE|89661-?60N80|89663-?60L50'],
  ['TOY1ZRFE', 'DENSO 1ZR-FE', 'Toyota Denso 1ZR-FE (1.6L)', 'toyota', 'Denso', '89661-02N30 / 89661-12D70', 'NEC 76F0039 / 76F0070 (Gen1)', 'PETROL', 768, 'Toyota Corolla E150 / Auris', '1.6L 1ZR-FE Dual VVT-i', '89663-02E61', 124, 157, 342, 3, '1ZR[-_ ]?FE|89661-?02N30|89663-?02E61'],
  ['TOY1ZZFE', 'DENSO 1ZZ-FE', 'Toyota Denso 1ZZ-FE (1.8L)', 'toyota', 'Denso', '89661-02780 / 89661-20850', 'NEC 76F0038 / 76F0039 (Gen1)', 'PETROL', 512, 'Toyota Corolla / Avensis / Celica / Matrix', '1.8L 1ZZ-FE VVT-i', '89663-02210', 130, 170, 312, 3, '1ZZ[-_ ]?FE|89661-?02780|89663-?02210'],
  ['TOY2ARFE', 'DENSO 2AR-FE', 'Toyota Denso 2AR-FE (2.5L)', 'toyota', 'Denso', '89661-06R50 / 89661-42G10', 'NEC 76F0070 / 76F0085 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Camry ASV50 / RAV4 / Scion tC', '2.5L 2AR-FE Dual VVT-i', '89663-06E85', 181, 231, 384, 4, '2AR[-_ ]?FE|89663-?06E85'],
  ['TOY2AZFE', 'DENSO 2AZ-FE', 'Toyota Denso 2AZ-FE (2.4L)', 'toyota', 'Denso', '89661-06J40 / 89661-28A50', 'NEC 76F0039 / 76F0070 (Gen1)', 'PETROL', 736, 'Toyota Camry ACV40 / RAV4 / Alphard / Estima', '2.4L 2AZ-FE VVT-i', '89663-06410', 167, 224, 346, 3, '2AZ[-_ ]?FE|89661-?06J40|89663-?06410'],
  ['TOY2GRFSE', 'DENSO 2GR-FSE', 'Toyota/Lexus Denso 2GR-FSE (3.5L D-4S)', 'toyota', 'Denso', '89661-53D20 / 89661-30C90', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1024, 'Lexus IS350 / GS350 / RC350 / Crown', '3.5L 2GR-FSE D-4S V6', '89663-53610', 306, 375, 404, 4, '2GR[-_ ]?FSE|89661-?53D20|89663-?53610'],
  ['TOY2GRFXE', 'DENSO 2GR-FXE', 'Toyota/Lexus Denso 2GR-FXE (3.5L Hybrid)', 'toyota', 'Denso', '89661-48J50 / 89661-30H40', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1024, 'Lexus RX450h / GS450h / Highlander Hybrid', '3.5L 2GR-FXE Atkinson Hybrid V6', '89663-48A10', 295, 317, 402, 4, '2GR[-_ ]?FXE|89661-?48J50|89663-?48A10'],
  ['TOY2GRFE', 'DENSO 2GR-FE', 'Toyota Denso 2GR-FE (3.5L V6)', 'toyota', 'Denso', '89661-06H80 / 89661-0E270', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Camry V6 / Highlander / Sienna / Aurion', '3.5L 2GR-FE Dual VVT-i V6', '89663-06580', 272, 336, 396, 4, '2GR[-_ ]?FE|89661-?06H80|89663-?06580'],
  ['TOY2NZFE', 'DENSO 2NZ-FE', 'Toyota Denso 2NZ-FE (1.3L)', 'toyota', 'Denso', '89661-52B40 / 89661-52870', 'NEC 76F0038 / 76F0040 (Gen1)', 'PETROL', 512, 'Toyota Yaris / Vitz / Echo / Platz', '1.3L 2NZ-FE VVT-i', '89663-52610', 86, 121, 308, 3, '2NZ[-_ ]?FE|89661-?52B40|89663-?52610'],
  ['TOY2SZFE', 'DENSO 2SZ-FE', 'Toyota Denso 2SZ-FE (1.3L Euro)', 'toyota', 'Denso', '89661-0D190 / 89661-0D250', 'NEC 76F0038 / 76F0040 (Gen1)', 'PETROL', 512, 'Toyota Yaris / Vitz European', '1.3L 2SZ-FE VVT-i', '89663-0D210', 87, 122, 306, 3, '2SZ[-_ ]?FE|89661-?0D190|89663-?0D210'],
  ['TOY2TRFE', 'DENSO 2TR-FE', 'Toyota Denso 2TR-FE (2.7L)', 'toyota', 'Denso', '89661-0KM60 / 89661-04D60', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1024, 'Toyota Hilux / Prado / Fortuner / Tacoma', '2.7L 2TR-FE VVT-i', '89663-0KG30', 164, 245, 366, 4, '2TR[-_ ]?FE|89661-?0KM60|89663-?0KG30'],
  ['TOY2URGSE', 'DENSO 2UR-GSE', 'Toyota/Lexus Denso 2UR-GSE (5.0L V8)', 'toyota', 'Denso', '89661-53E90 / 89661-24410', 'NEC 76F0085 / 76F0199 (Gen1/Gen2)', 'PETROL', 1536, 'Lexus IS-F / RC-F / GS-F / LC500', '5.0L 2UR-GSE D-4S V8', '89663-53A10', 471, 530, 428, 4, '2UR[-_ ]?GSE|89661-?53E90|89663-?53A10'],
  ['TOY2UZFE', 'DENSO 2UZ-FE', 'Toyota Denso 2UZ-FE (4.7L V8)', 'toyota', 'Denso', '89661-60B90 / 89661-0C720', 'NEC 76F0039 / 76F0070 (Gen1)', 'PETROL', 736, 'Toyota Land Cruiser 100/200 / GX470 / Tundra', '4.7L 2UZ-FE VVT-i V8', '89663-60490', 271, 410, 358, 3, '2UZ[-_ ]?FE|89661-?60B90|89663-?60490'],
  ['TOY2ZRFXE', 'DENSO 2ZR-FXE', 'Toyota Denso 2ZR-FXE (1.8L Hybrid)', 'toyota', 'Denso', '89661-47480 / 89661-47590', 'NEC 76F0196 / 76F0219 (Gen2)', 'PETROL', 1536, 'Toyota Prius ZVW30/ZVW50 / CT200h / C-HR', '1.8L 2ZR-FXE Hybrid', '89663-47410', 122, 142, 378, 4, '2ZR[-_ ]?FXE|89661-?47480|89663-?47410'],
  ['TOY2ZRFE', 'DENSO 2ZR-FE', 'Toyota Denso 2ZR-FE (1.8L)', 'toyota', 'Denso', '89661-02P60 / 89661-12F50', 'NEC 76F0070 / 76F0196 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Corolla E150/E170 / Matrix / Auris', '1.8L 2ZR-FE Dual VVT-i', '89663-02N30', 140, 173, 352, 4, '2ZR[-_ ]?FE|89661-?02P60|89663-?02N30'],
  ['TOY3MZFE', 'DENSO 3MZ-FE', 'Toyota Denso 3MZ-FE (3.3L V6)', 'toyota', 'Denso', '89661-48670 / 89661-08140', 'NEC 76F0038 / 76F0040 (Gen1)', 'PETROL', 512, 'Toyota Highlander / Sienna / Solara / RX330', '3.3L 3MZ-FE V6 VVT-i', '89663-48210', 225, 325, 322, 3, '3MZ[-_ ]?FE|89661-?48670|89663-?48210'],
  ['TOY3URFBE', 'DENSO 3UR-FBE', 'Toyota Denso 3UR-FBE (5.7L Flex-Fuel)', 'toyota', 'Denso', '89661-0CK10 / 89661-0CL80', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1280, 'Toyota Tundra / Sequoia Flex-Fuel', '5.7L 3UR-FBE E85 V8', '89663-0CG40', 381, 544, 410, 4, '3UR[-_ ]?FBE|89661-?0CK10|89663-?0CG40'],
  ['TOY3URFE', 'DENSO 3UR-FE', 'Toyota Denso 3UR-FE (5.7L V8)', 'toyota', 'Denso', '89661-0CF80 / 89661-60R30', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 1280, 'Toyota Land Cruiser 200 / LX570 / Tundra', '5.7L 3UR-FE Dual VVT-i V8', '89663-0CC90', 383, 546, 414, 4, '3UR[-_ ]?FE|89661-?0CF80|89663-?0CC90'],
  ['TOY3UZFE', 'DENSO 3UZ-FE', 'Toyota/Lexus Denso 3UZ-FE (4.3L V8)', 'toyota', 'Denso', '89661-50710 / 89661-3A690', 'NEC 76F0038 / 76F0039 (Gen1)', 'PETROL', 512, 'Lexus LS430 / GS430 / SC430 / Crown', '4.3L 3UZ-FE VVT-i V8', '89663-50230', 290, 434, 330, 3, '3UZ[-_ ]?FE|89661-?50710|89663-?50230'],
  ['TOY3ZRFAE', 'DENSO 3ZR-FAE', 'Toyota Denso 3ZR-FAE (2.0L Valvematic)', 'toyota', 'Denso', '89661-42D90 / 89661-02V80', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 992, 'Toyota RAV4 / Avensis / Noah / Voxy', '2.0L 3ZR-FAE Valvematic', '89663-42B40', 152, 196, 362, 4, '3ZR[-_ ]?FAE|89661-?42D90|89661-?02V80|89663-?42B40'],
  ['TOY3ZRFE', 'DENSO 3ZR-FE', 'Toyota Denso 3ZR-FE (2.0L)', 'toyota', 'Denso', '89661-42B90 / 89661-02S40', 'NEC 76F0070 / 76F0085 (Gen1/Gen2)', 'PETROL', 992, 'Toyota RAV4 / Corolla Altis / Avensis', '2.0L 3ZR-FE Dual VVT-i', '89663-42780', 145, 190, 354, 4, '3ZR[-_ ]?FE|89661-?42B90|89663-?42780'],
  ['TOY3ZZFE', 'DENSO 3ZZ-FE', 'Toyota Denso 3ZZ-FE (1.6L)', 'toyota', 'Denso', '89661-02A40 / 89661-05490', 'NEC 76F0038 / 76F0039 (Gen1)', 'PETROL', 512, 'Toyota Corolla E120 / Avensis / Auris', '1.6L 3ZZ-FE VVT-i', '89663-02380', 110, 150, 310, 3, '3ZZ[-_ ]?FE|89661-?02A40|89663-?02380'],
  ['TOY4GRFSE', 'DENSO 4GR-FSE', 'Toyota/Lexus Denso 4GR-FSE (2.5L D-4S)', 'toyota', 'Denso', '89661-53C50 / 89661-30B40', 'NEC 76F0085 / 76F0196 (Gen1/Gen2)', 'PETROL', 992, 'Lexus IS250 / GS250 / Mark X', '2.5L 4GR-FSE D-4S V6', '89663-53420', 208, 252, 382, 4, '4GR[-_ ]?FSE|89661-?53C50|89663-?53420'],
  ['TOY5GRFE', 'DENSO 5GR-FE', 'Toyota Denso 5GR-FE (2.5L V6)', 'toyota', 'Denso', '89661-0N210 / 89661-0N340', 'NEC 76F0070 / 76F0085 (Gen1/Gen2)', 'PETROL', 992, 'Toyota Crown / Reiz / Mark X', '2.5L 5GR-FE Dual VVT-i V6', '89663-0N180', 197, 242, 372, 4, '5GR[-_ ]?FE|89661-?0N210|89663-?0N180'],
  ['TOY2GD', 'DENSO 2GD R7F701202', 'Denso Gen3 R7F701202 2GD-FTV', 'toyota', 'Denso', '89661-0KB80 / 89663-0KA40-', 'Renesas R7F701202 (Gen3 P5-UDS)', 'DIESEL', 4096, 'Toyota Hilux / Fortuner / Innova (Gen3)', '2.4L 2GD-FTV Turbo-Diesel (150 PS)', '89663-0KA40', 150, 400, 528, 4, '89661-?0KB80|89663-?0KA40|2GD[-_ ]?FTV.*R7F701202'],
  ['TOYA25AX70', 'DENSO A25A 89661-0X700', 'Toyota Camry XV70 A25A-FKS / A25A-FXS', 'toyota', 'Denso', '89661-0X700', 'Renesas R7F701202 / R7F701216 (RH850)', 'PETROL', 4096, '2020–2024 Toyota Camry (XV70)', '2.5L A25A-FKS / A25A-FXS Dynamic Force', '89663-0X700', 206, 250, 476, 4, '89661-?0X700|89663-?0X700|A25A[-_ ]?FX?S|R7F701216'],
  ['TOY07351', 'DENSO 89663-07351', 'Toyota 89663-07351 (D76F0219F1)', 'toyota', 'Denso', '89661-07351 / 89663-07351', 'Renesas D76F0219F1 (Gen2)', 'PETROL', 2048, 'Toyota Avalon (GSX40) / Camry V6', '3.5L 2GR-FE / 2GR-FKS V6 Dual VVT-i', '89663-07351', 268, 336, 428, 4, '89663[-_ ]?0735[012]|89661[-_ ]?0735[01]|3073510[0-9]|D?76F0219(?:F1)?'],
  ['TOYV35AFTS', 'DENSO V35A-FTS', 'Toyota LC300 / LX600 V35A-FTS', 'toyota', 'Denso', '89661-60W90 / 89663-60Z10', 'Renesas R7F701202 / R7F701216 (Gen4 P5-UDS)', 'PETROL', 4096, 'Toyota Land Cruiser 300 / Lexus LX600 / Tundra', '3.5L V35A-FTS Twin-Turbo V6 (415 PS)', '89663-60Z10', 415, 650, 560, 4, '89661-?60W90|89663-?60Z10|360Z1000|V35A[-_ ]?FTS', true],
  ['TOYM20AFKS', 'DENSO M20A-FKS', 'Toyota Corolla / C-HR M20A-FKS', 'toyota', 'Denso', '89661-12K50 / 89663-12J10', 'Renesas R7F701202 (Gen3 P5-UDS)', 'PETROL', 4096, 'Toyota Corolla E210 / RAV4 / C-HR / Lexus UX200', '2.0L M20A-FKS Dynamic Force (171 PS)', '89663-12J10', 171, 205, 448, 4, '89661-?12K50|89663-?12J10|312J1000|M20A[-_ ]?FX?S'],
  ['TOYT24AFTS', 'DENSO T24A-FTS', 'Toyota Tacoma / Highlander / NX350 T24A-FTS', 'toyota', 'Denso', '89661-0C810 / 89663-0C810', 'Renesas R7F701216 (Gen4 P5-UDS)', 'PETROL', 4096, 'Toyota Tacoma / Crown / Highlander / Lexus NX350', '2.4L T24A-FTS Turbo (275 HP)', '89663-0C810', 275, 430, 512, 4, '89661-?0C810|89663-?0C810|30C81000|T24A[-_ ]?FTS'],

  // Row 46 — Japanese Car ECUs: Nissan / Infiniti & Isuzu
  ['NISYD25', 'DENSO NAVARA YD25', 'Nissan Navara D40 / Pathfinder YD25', 'nissan', 'Denso', '23710-EB300 / 275800-4405', 'Renesas SH7058', 'DIESEL', 1024, 'Nissan Navara D40 / Pathfinder R51', '2.5L YD25DDTi Diesel', '23710-EB300', 174, 403, 448, 3, '23710-?EB300|275800-?4405|YD25DDTI'],
  ['NISNP300', 'DENSO NP300 5X', 'Nissan Navara / NP300 / Cabstar 5X', 'nissan', 'Denso', '23710-5X304 / 275700-1542', 'Renesas SH7059', 'DIESEL', 1536, 'Nissan Navara D40/D23 / Cabstar', '2.5L YD25 / 2.3L YS23 dCi', '23710-5X304', 190, 450, 488, 4, '23710-?5X304|275700-?1542|NP300'],
  ['NISR35', 'HITACHI GTR R35', 'Nissan GT-R R35 VR38DETT', 'nissan', 'Hitachi', '23710-JF00A / BED200', 'Renesas SH7058 / SH7059', 'PETROL', 1536, 'Nissan GT-R R35 (2008–2023)', '3.8L VR38DETT V6 Twin-Turbo', '23710-JF00A', 570, 637, 468, 4, '23710-?JF00A|VR38DETT|BED200', true],
  ['ISZ4JK1', 'TRANSTRON 4JK1', 'Isuzu Transtron 4JK1 (2.5 CRDi)', 'isuzu', 'Transtron', '8980980662 / 4JK1-TC', 'Renesas SH7058', 'DIESEL', 1024, 'Isuzu D-Max / Rodeo / Colorado', '2.5L 4JK1-TC / Hi-Power Diesel', '8980980662_4JK1', 136, 320, 408, 3, '8980980662|\\b4JK1\\b'],
  ['ISZ4HK1', 'TRANSTRON 4HK1', 'Isuzu Transtron 4HK1 (5.2 CRDi)', 'isuzu', 'Transtron', '8982027832 / 4HK1-TC', 'Renesas SH7058 / SH72544', 'DIESEL', 2048, 'Isuzu NPR / NQR / ELF / Forward', '5.2L 4HK1-TC Heavy-Duty Diesel', '8982027832_4HK1', 210, 637, 464, 4, '8982027832|\\b4HK1\\b'],

  // Row 47 — Japanese Car ECUs: Honda / Acura & Mazda
  ['HNDKEIHIN18', 'KEIHIN R18 SH7058', 'Honda Keihin R18/R20 (SH7058)', 'honda', 'Keihin', '37820-RNA-A71 / CR310', 'Renesas SH7058', 'PETROL', 1024, 'Honda Civic FD1 / CR-V / City', '1.8L R18A1 / 2.0L R20A i-VTEC', '37805-RNA-A710', 140, 174, 342, 3, '37820-?RNA|37805-?RNA|R18A'],
  ['HNDK24', 'KEIHIN K24 R40', 'Honda Accord / TSX K24 (SH7058)', 'honda', 'Keihin', '37820-R40-A53 / 37820-RBB', 'Renesas SH7058', 'PETROL', 1024, 'Honda Accord CP2/CL9 / Acura TSX', '2.4L K24Z3 / K24A3 i-VTEC', '37805-R40-A530', 201, 234, 358, 3, '37820-?R40|37805-?R40|37820-?RBB'],
  ['HNDCRV', 'KEIHIN CRV RZA', 'Honda CR-V / Civic FB (SH72543)', 'honda', 'Keihin', '37820-RZA-A55 / 37820-RB2', 'Renesas SH72543', 'PETROL', 2048, 'Honda CR-V RE / RM / Civic FB', '2.4L K24Z6 / 2.0L i-VTEC', '37805-RZA-A550', 185, 221, 384, 3, '37820-?RZA|37805-?RZA'],
  ['HND15T', 'KEIHIN 15T L15B7', 'Honda Civic / CR-V 1.5T (TC1782)', 'honda', 'Keihin', '37820-5AA-A11 / 37820-5PA', 'TriCore TC1782', 'PETROL', 2560, 'Honda Civic FC/FK / CR-V / Accord', '1.5L L15B7 VTEC Turbo', '37805-5BX-G310', 182, 240, 424, 4, '37820-?5AA|37805-?5BX|37820-?5PA|L15B7', true],
  ['MZDSKYD', 'DENSO SKYACTIV-D', 'Mazda Denso Skyactiv-D (SH72543)', 'mazda', 'Denso', 'SH01-188K1 / PY01-188K1', 'Renesas SH72543', 'DIESEL', 2048, 'Mazda 3 / 6 / CX-5 / CX-3', '1.5L / 2.2L Skyactiv-D Diesel', 'SHDM-188K2-C', 175, 420, 512, 4, 'SH01-?188K1|SHDM-?188K2|SKYACTIV[-\\s]?D'],
  ['MZDSKYG', 'DENSO SKYACTIV-G', 'Mazda Denso Skyactiv-G Petrol', 'mazda', 'Denso', 'PE01-18-881 / P51H-188K1', 'Renesas SH72543', 'PETROL', 2048, 'Mazda 3 / 6 / CX-5 / MX-5 ND', '2.0L / 2.5L Skyactiv-G Petrol', 'PE01-188K2', 194, 256, 388, 3, 'PE01-?18[-_]?881|PE01-?188K2|P51H-?188K1|SKYACTIV[-\\s]?G'],

  // Row 48 — Japanese Car ECUs: Mitsubishi, Subaru & Suzuki
  ['MIT4N15', 'DENSO 4N15 SH7059', 'Mitsubishi Denso 4N15 (2.4 DI-D)', 'mitsubishi', 'Denso', '1860C360 / MA275700-5725', 'Renesas SH7059', 'DIESEL', 1536, 'Mitsubishi L200 Triton / Pajero Sport', '2.4L 4N15 MIVEC DI-D Diesel', '1860C360', 181, 430, 468, 4, '1860C360|MA275700-?5725|\\b4N15\\b'],
  ['MIT4D56', 'DENSO 4D56 SH7058', 'Mitsubishi Denso 4D56 / 4M41', 'mitsubishi', 'Denso', '1860C187 / MA275700-8921', 'Renesas SH7058', 'DIESEL', 1024, 'Mitsubishi L200 / Pajero / Montero', '2.5L 4D56 / 3.2L 4M41 DI-D', '1860C18704', 178, 400, 422, 3, '1860C187|MA275700-?8921|\\b4D56\\b|\\b4M41\\b'],
  ['MITEVOX', 'MELCO EVO X 4B11T', 'Mitsubishi Melco MH8106F (Evo X)', 'mitsubishi', 'Mitsubishi Electric', '1860A979 / E6T496xx', 'Renesas M32186 (MH8106F)', 'PETROL', 1024, 'Mitsubishi Lancer Evo X / Ralliart', '2.0L 4B11T MIVEC Turbo', '1860A97902', 295, 366, 396, 3, '1860A979|MH8106F|\\b4B11T\\b', true],
  ['SUBEJ257', 'DENSO STI EJ257', 'Subaru Denso WRX / STI (SH7058)', 'subaru', 'Denso', '22611-AN340 / 22611-AM770', 'Renesas SH7058', 'PETROL', 1024, 'Subaru Impreza WRX / STI (2006–2021)', '2.5L EJ255 / EJ257 Boxer Turbo', 'AZ1G202G', 305, 407, 394, 3, '22611-?AN340|22611-?AM770|AZ1G202G|EJ257', true],
  ['SUBFA20', 'DENSO FA20 SH72531', 'Subaru / BRZ / 86 Denso (SH72531)', 'subaru', 'Denso', 'SU003-04799 / 22765-AE', 'Renesas SH72531', 'PETROL', 1280, 'Subaru BRZ / WRX FA20 / Toyota GT86', '2.0L FA20 / FA20DIT Boxer', 'ZA1JA01C', 200, 205, 376, 3, 'SU003-?04799|ZA1JA01C|\\bFA20\\b'],
  ['SUZMED17', 'MED17.9.63', 'Suzuki Bosch MED17.9.63', 'suzuki', 'Bosch', '33910-60R00 / 0261S11956', 'TriCore TC1793', 'PETROL', 2560, 'Suzuki Vitara / Swift Sport / S-Cross', '1.4L K14C Boosterjet Turbo', '10SW021450_K14C', 140, 220, 412, 3, 'MED\\s*17\\.?9\\.?63|33910-?60R00|0261S11956|\\bK14C\\b'],
  ['SUZDENSO', 'DENSO SUZUKI SH7058', 'Suzuki Denso SH7058 (Vitara/SX4)', 'suzuki', 'Denso', '33920-57K30 / 112300-8254', 'Renesas SH7058', 'PETROL', 1024, 'Suzuki Grand Vitara / Jimny / SX4', '1.6L M16A / 2.4L J24B VVT', '33920-57K3', 166, 225, 338, 3, '33920-?57K30?|112300-?8254|\\bJ24B\\b'],

  // Row 49 — BMW DME (Petrol), DDE (Diesel) & ZF TCU Expanded Part Numbers & Flash Sizes
  ['BMWMS41', 'MS41', 'Siemens MS41 (MS41.0/41.1)', 'bmw', 'Siemens', '5WK90322 / 1429861 / 1432401', 'TMS28F200 / AM29F200', 'PETROL', 256, 'BMW E36 320i/323i/328i / E39 523i/528i', '2.0/2.5/2.8L M52 I6', '1429861_MS41', 193, 280, 218, 2, '\\bMS41(?:\\.?[012])?\\b|5WK9032[0-9]?|1429861|1432401'],
  ['BMWMSV70', 'MSV70', 'Siemens MSV70', 'bmw', 'Siemens / VDO', '5WK98055 / 7561830 / 7577968', 'Freescale MPC563', 'PETROL', 2048, 'BMW E90/E60/E87/E83 325i/330i/525i/530i', '2.5L / 3.0L N52B25 / N52B30', '7577968_MSV70', 258, 300, 418, 3, '\\bMSV\\s*70\\b|5WK980[0-9]{2}|7561830|7577968'],
  ['BMWMSV80', 'MSV80', 'Continental MSV80 / MSV80.1', 'bmw', 'Continental / Siemens', '5WK91150 / 7587166 / 7602220', 'TriCore TC1796', 'PETROL', 2048, 'BMW E90/E60/E70/E89 328i/528i/Z4', '3.0L N52N / N51 I6', '7587166_MSV80', 230, 270, 434, 3, '\\bMSV\\s*80(?:\\.?1)?\\b|5WK911[0-9]{2}|7587166|7602220'],
  ['BMWMSD81', 'MSD81', 'Continental MSD81 / MSD81.2', 'bmw', 'Continental / Siemens', '5WK93650 / 7603516 / 7612094', 'TriCore TC1796', 'PETROL', 2048, 'BMW E90/E92/E82/E89/E60 135i/335i/535i', '3.0L N54 BiTurbo / N53 DI', 'IJE0S_7603516', 306, 400, 494, 4, '\\bMSD\\s*81(?:\\.?2)?\\b|5WK936(?:4[0-9]|5[0-9]|6[0-9])|7603516|7612094|\\bIJE0S\\b|\\bIKM0S\\b|\\bINA0S\\b', true],
  ['BMWMSS60', 'MSS60', 'Siemens MSS60 (S65 V8)', 'bmw', 'Siemens', '5WK95911 / 7842894 / 7843250', 'Dual Freescale MPC563', 'PETROL', 2048, 'BMW E90/E92/E93 M3', '4.0L S65B40 V8', '7842894_MSS60', 420, 400, 438, 4, '\\bMSS\\s*60\\b|5WK959[0-9]{2}|7842894|7843250', true],
  ['BMWMSS65', 'MSS65', 'Siemens MSS65 (S85 V10)', 'bmw', 'Siemens', '5WK95605 / 7838470 / 7841360', 'Dual Freescale MPC563', 'PETROL', 2048, 'BMW E60/E61 M5 & E63/E64 M6', '5.0L S85B50 V10', '7841360_MSS65', 507, 520, 456, 4, '\\bMSS\\s*65\\b|5WK956[0-9]{2}|7838470|7841360', true],
  ['BMWMSS70', 'MSS70', 'Siemens MSS70 (Z4 M)', 'bmw', 'Siemens', '5WK95720 / 7839520', 'Freescale MPC563', 'PETROL', 2048, 'BMW E85/E86 Z4 M Roadster / Coupe', '3.2L S54B32 I6', '7839520_MSS70', 343, 365, 388, 3, '\\bMSS\\s*70\\b|5WK957[0-9]{2}|7839520', true],
  ['BMWMEV172', 'MEV17.2', 'Bosch MEV17.2 / MEV17.4.6', 'bmw', 'Bosch', '0261S04010 / 7589432 / 7607118', 'TriCore TC1796', 'PETROL', 2048, 'BMW E87/E90/E83/E84 118i/120i/318i/320i', '2.0L N46N Valvetronic', '1037398420_MEV172', 156, 200, 432, 3, '\\bMEV\\s*17\\.?(?:2|4\\.6)\\b|0261S04010|0261S04157|7589432|7607118'],
  ['BMWMEVD172', 'MEVD17.2', 'Bosch MEVD17.2', 'bmw', 'Bosch', '0261S06088 / 7621404 / 7635912', 'TriCore TC1797', 'PETROL', 4096, 'BMW E82/E90/E92/F10/E70 135i/335i/535i', '3.0L N55B30 TwinPower Turbo', '1037518412_MEVD172', 306, 400, 520, 4, '\\bMEVD\\s*17\\.?2\\b(?![.\\dGHXP])|0261S06088|0261S06496|0261S06901|7621404|7635912', true],
  ['BMWMEVD1722', 'MEVD17.2.2', 'Bosch MEVD17.2.2', 'bmw', 'Bosch', '0261S06410 / 7619820 / 8603450', 'TriCore TC1797', 'PETROL', 4096, 'MINI R56/R55/R60 Cooper S / JCW', '1.6L N18B16 TwinScroll Turbo', '1037524180_MEVD1722', 184, 240, 484, 4, 'MEVD\\s*17\\.?2\\.?2|0261S06410|0261S06769|7619820|8603450', true],
  ['BMWMEVD1727', 'MEVD17.2.7', 'Bosch MEVD17.2.7', 'bmw', 'Bosch', '0261S07910 / 8606420 / 8614580', 'TriCore TC1797', 'PETROL', 4096, 'MINI R56/R58/R60/F56 Cooper / S', '1.6L N16 / N18 Petrol & Turbo', '1037532940_MEVD1727', 184, 240, 492, 4, 'MEVD\\s*17\\.?2\\.?7|0261S07910|0261S09200|8606420|8614580'],
  ['BMWMEVD172H', 'MEVD17.2.H', 'Bosch MEVD17.2.H', 'bmw', 'Bosch', '0261S10710 / 8619412 / 8632740', 'TriCore TC1797', 'PETROL', 4096, 'BMW F10/F15/F25/F30 335i/535i/X5 35i', '3.0L N55B30 PWG/EWG Turbo', '10SW006410_MEVD172H', 306, 400, 542, 4, 'MEVD\\s*17\\.?2\\.?H|0261S10710|8619412|8632740', true],
  ['BMWMEVD172P', 'MEVD17.2.P', 'Bosch MEVD17.2.P', 'bmw', 'Bosch', '0261S12214 / 8642580 / 8657890', 'TriCore TC1797', 'PETROL', 4096, 'BMW F20/F30/F32/F10 220i/320i/328i/428i', '2.0L N20 / N26 TwinPower', '10SW011890_MEVD172P', 245, 350, 532, 4, 'MEVD\\s*17\\.?2\\.?P|0261S12214|0261S12720|8642580|8657890', true],
  ['BMWMG1CS024', 'MG1CS024', 'Bosch MG1CS024', 'bmw', 'Bosch', '0261S20410 / 8698520 / 5A09184', 'Infineon AURIX TC298', 'PETROL', 8192, 'BMW F90 M5 / G30 M550i / F97 X3M / G80 M3', '4.4L S63/N63 V8 & 3.0L S58 I6', '10SW061840_MG1CS024', 600, 750, 628, 5, 'MG1CS024|0261S20410|0261S21180|8698520|5A09184', true],
  ['BMWEDC16C1', 'EDC16C1', 'Bosch EDC16C1 (DDE5)', 'bmw', 'Bosch', '0281010617 / 0281011223 / 7794218', 'Freescale MPC555', 'DIESEL', 1024, 'BMW E46 320d / E39/E60 525d/530d / E53 X5', '2.0L M47D20 / 3.0L M57D30', '1037361862_EDC16C1', 218, 500, 412, 3, 'EDC\\s*16C1|DDE\\s*5\\.?0|DDE\\s*50[689]|0281010617|0281011122|0281011223|7794218'],
  ['BMWEDC16CP35', 'EDC16CP35', 'Bosch EDC16CP35 (DDE6)', 'bmw', 'Bosch', '0281013501 / 0281015129 / 7808125', 'Freescale MPC564', 'DIESEL', 2048, 'BMW E60/E90/E70/E71 330d/335d/535d/X5/X6', '3.0L M57TU2 TOP BiTurbo', '1037390905_EDC16CP35', 286, 580, 504, 4, 'EDC\\s*16CP35|DDE\\s*626|0281013501|0281014205|0281015129|7808125'],
  ['BMWEDC17C56', 'EDC17C56', 'Bosch EDC17C56 (DDE7.3)', 'bmw', 'Bosch', '0281019885 / 0281030198 / 8574632', 'TriCore TC1797', 'DIESEL', 4096, 'BMW F10/F11/F15/F25/F30 330d/530d/535d', '3.0L N57D30 Straight-6', '1037538410_EDC17C56', 258, 560, 622, 4, 'EDC\\s*17C56|DDE\\s*731|0281019885|0281030198|0281031214|8574632'],
  ['BMWEDC17CP49', 'EDC17CP49', 'Bosch EDC17CP49 (DDE7.51)', 'bmw', 'Bosch', '0281031982 / 0281033425 / 8588450', 'TriCore TC1797', 'DIESEL', 4096, 'BMW F10/F15/F30/G30/G01 20d/30d/40d', '2.0L B47 / 3.0L N57 Euro 6', '10SW014820_EDC17CP49', 258, 560, 636, 4, 'EDC\\s*17CP49|DDE\\s*751|0281031982|0281032840|0281033425|8588450'],
  ['BMWMD1CS001', 'MD1CS001', 'Bosch MD1CS001 (DDE8.02)', 'bmw', 'Bosch', '0281035648 / 0281036785 / 8476210', 'Infineon AURIX TC298', 'DIESEL', 8192, 'BMW G20/G30/G01/F40/F48 118d/120d/320d/520d', '1.5L B37 / 2.0L B47D20 Diesel', '10SW052410_MD1CS001', 190, 400, 682, 5, 'MD1CS001|DDE\\s*802|0281035648|0281036785|8476210|8493120'],
  ['BMW6HP19', '6HP19', 'ZF 6HP19 / 6HP21 / 6HP26', 'bmw', 'ZF', '24607566 / 7587852 / GS19D', 'Freescale MPC563 / ST10', 'TCU', 1024, 'BMW E60/E90/E70 325i/335i/530d/535d/X5', '6-Speed Automatic (GS19D)', '7587852_6HP19', 306, 400, 148, 2, '\\b6HP(?:19|21|26)\\b|GS19D|24607566|7587852'],
  ['BMW8HP50', '8HP50', 'ZF 8HP50 / 8HP75', 'bmw', 'ZF', '24608682 / 8698540 / GS8.50', 'Renesas SH72544 / TC1782', 'TCU', 2048, 'BMW F30 LCI/G20/G30/G05 330i/M340i/530d', '8-Speed Automatic (8HP50/75)', '000042B0_8HP50', 374, 700, 174, 3, '\\b8HP(?:50|75)\\b|GS8\\.?50|24608682|8698540', true],

  // Row 50 — Website ECU Catalog Complete Parity Modules
  ['CPEDG3', 'CPEDG.3', 'Kefico CPEGD0.3 / CPEDG.3', 'kia_hyundai', 'Kefico / Bosch', '39110-03110 / KMA-CE18', 'TriCore TC1762', 'PETROL', 1024, 'Kia Picanto / Hyundai i10', '1.0L / 1.2L Kappa MPI', 'KMA-CE18PS04A10', 84, 122, 286, 3, 'CPEGD\\s*0\\.?3|CPEDG\\s*\\.?3'],
  ['CPEGD2201', 'CPEGD2.20.1', 'Kefico CPEGD2.20.1', 'kia_hyundai', 'Kefico / Bosch', '39110-2B410 / CPGPSH1', 'TriCore TC1782', 'PETROL', 2048, 'Hyundai i20/i30 / Kia Rio/Ceed', '1.0L / 1.4L T-GDI / MPI', 'CPGPSH1_CPEGD2201', 120, 172, 412, 3, 'CPEGD\\s*2\\.?20\\.?1'],
  ['CPEGD2202', 'CPEGD2.20.2', 'Kefico CPEGD2.20.2', 'kia_hyundai', 'Kefico / Bosch', '39110-2B420 / CPGPSH2', 'TriCore TC1782', 'PETROL', 2048, 'Hyundai Kona/Elantra / Kia Stonic', '1.0L / 1.4L / 1.6L Kappa/Gamma', 'CPGPSH2_CPEGD2202', 140, 242, 424, 3, 'CPEGD\\s*2\\.?20\\.?2'],
  ['CPEGD2203', 'CPEGD2.20.3', 'Kefico CPEGD2.20.3', 'kia_hyundai', 'Kefico / Bosch', '39110-2B430 / CPGPSH3', 'TriCore TC1782', 'PETROL', 2048, 'Hyundai Tucson/i30 / Kia Ceed/Seltos', '1.4L / 1.6L T-GDI Smartstream', 'CPGPSH3_CPEGD2203', 140, 242, 432, 3, 'CPEGD\\s*2\\.?20\\.?3'],
  ['CPEGD2204', 'CPEGD2.20.4', 'Kefico CPEGD2.20.4', 'kia_hyundai', 'Kefico / Bosch', '39110-2B440 / CPGPSH4', 'TriCore TC1782', 'PETROL', 2048, 'Hyundai Kona N-Line / Kia Proceed', '1.6L T-GDI Euro 6d', 'CPGPSH4_CPEGD2204', 204, 265, 444, 3, 'CPEGD\\s*2\\.?20\\.?4'],
  ['MD1CS012', 'MD1CS012', 'Bosch MD1CS012', 'kia_hyundai', 'Bosch', '0281036410 / 39100-2F910', 'Infineon AURIX TC298', 'DIESEL', 8192, 'Hyundai Tucson/Santa Fe / Kia Sportage/Sorento', '1.6L / 2.0L / 2.2L Smartstream CRDi', '10SW061420_MD1CS012', 202, 440, 684, 5, 'MD1CS012|39100-?2F910'],
  ['MEG1792', 'MEG17.9.2', 'Bosch MEG17.9.2', 'kia_hyundai', 'Bosch', '0261S09612 / 39110-2B810', 'TriCore TC1767', 'PETROL', 1536, 'Hyundai i10/i20/Accent / Kia Picanto/Rio', '1.2L / 1.4L Kappa Automatic', 'GBA-CE46FS02000_MEG1792', 100, 137, 358, 3, 'MEG\\s*17\\.?9\\.?2\\b(?![\\d])'],
  ['MT86', 'MT86', 'Delphi MT86', 'kia_hyundai', 'Delphi', '39106-3C410 / 28268410', 'TriCore TC1766', 'PETROL', 1536, 'Kia Cadenza/Sorento / Hyundai Azera / Chevrolet', '3.3L / 3.8L V6 & 1.6L Petrol', '28268410_MT86', 290, 341, 374, 3, '\\bMT86\\b|28268410'],
  ['SIM2K140', 'SIM2K-140', 'Siemens SIM2K-140', 'kia_hyundai', 'Siemens / Continental', '39110-25010 / KR77195101', 'Freescale MPC561', 'PETROL', 2048, 'Kia Optima/Carens / Hyundai Sonata NF', '2.0L / 2.4L Theta MPI', 'KR77195101_SIM2K140', 145, 192, 344, 3, 'SIM2K[-_ ]?140'],
  ['SIM2K141', 'SIM2K-141', 'Continental SIM2K-141', 'kia_hyundai', 'Continental', '39110-2G110 / KR77285102', 'Freescale MPC561', 'PETROL', 2048, 'Hyundai Sonata YF / ix35 / Kia Sportage', '2.0L / 2.4L Theta II MPI', 'KR77285102_SIM2K141', 165, 198, 356, 3, 'SIM2K[-_ ]?141'],
  ['SIM2K240', 'SIM2K-240', 'Continental SIM2K-240', 'kia_hyundai', 'Continental', '39110-2E110 / KR77385101', 'TriCore TC1767', 'PETROL', 2048, 'Hyundai Elantra MD / Tucson / Kia Forte', '1.8L / 2.0L Nu MPI', 'KR77385101_SIM2K240', 150, 178, 392, 3, 'SIM2K[-_ ]?240'],
  ['SIM2K241', 'SIM2K-241', 'Continental SIM2K-241', 'kia_hyundai', 'Continental', '39110-2E210 / KR77385112', 'TriCore TC1767', 'PETROL', 2048, 'Hyundai Sonata/Tucson / Kia Sportage/Soul', '2.0L Nu MPI / GDI', 'KR77385112_SIM2K241', 166, 205, 404, 3, 'SIM2K[-_ ]?241'],
  ['SIM2K242', 'SIM2K-242', 'Continental SIM2K-242', 'kia_hyundai', 'Continental', '39110-2E310 / KR77385124', 'TriCore TC1767', 'PETROL', 2048, 'Hyundai Elantra AD/Tucson / Kia Cerato', '2.0L Nu CVVT', 'KR77385124_SIM2K242', 156, 192, 408, 3, 'SIM2K[-_ ]?242'],
  ['SIM2K250', 'SIM2K-250', 'Continental SIM2K-250', 'kia_hyundai', 'Continental', '39110-2G810 / KR77485101', 'TriCore TC1782', 'PETROL', 2560, 'Hyundai Sonata LF/Santa Fe / Kia Optima', '2.0L T-GDI / 2.4L GDI / 2.0 MPI', 'KR77485101_SIM2K250', 245, 353, 452, 4, 'SIM2K[-_ ]?250'],
  ['SIM2K260', 'SIM2K-260', 'Continental SIM2K-260', 'kia_hyundai', 'Continental', '39110-2G910 / KR77585101', 'TriCore TC1791', 'PETROL', 4096, 'Hyundai Sonata DN8/Elantra N / Kia K5', '2.0L / 2.5L Smartstream / 2.0T', 'KR77585101_SIM2K260', 280, 392, 488, 4, 'SIM2K[-_ ]?260'],
  ['SIM2K340', 'SIM2K-340', 'Siemens SIM2K-340', 'kia_hyundai', 'Siemens / Continental', '39110-2B710 / KR77315101', 'TriCore TC1766', 'PETROL', 1536, 'Hyundai Veloster / i30 / Kia Rio', '1.6L Gamma MPI/CVVT', 'KR77315101_SIM2K340', 130, 157, 362, 3, 'SIM2K[-_ ]?340'],
  ['SIM2K341', 'SIM2K-341', 'Continental SIM2K-341', 'kia_hyundai', 'Continental', '39110-2G310 / KR77315112', 'TriCore TC1766', 'PETROL', 2048, 'Hyundai Tucson LM / Kia Sportage SL', '2.0L Theta II MPI', 'KR77315112_SIM2K341', 166, 197, 378, 3, 'SIM2K[-_ ]?341'],
  ['SIM2K43', 'SIM2K-43', 'Siemens SIM2K-43 (5WY18)', 'kia_hyundai', 'Siemens VDO', '39110-23810 / 5WY1824A', 'Infineon C167 / 29F400', 'PETROL', 512, 'Hyundai Elantra XD/Tucson JM / Kia Cerato', '2.0L Beta II CVVT', '5WY1824A_SIM2K43', 143, 186, 268, 2, 'SIM2K[-_ ]?43\\b'],
  ['SIM2K47', 'SIM2K-47', 'Siemens SIM2K-47 (5WY19)', 'kia_hyundai', 'Siemens VDO', '39110-23910 / 5WY1912A', 'Infineon C167 / 29F400', 'PETROL', 512, 'Hyundai Matrix/Getz/Elantra / Kia Rio', '1.4L / 1.6L Alpha II / Beta', '5WY1912A_SIM2K47', 112, 146, 274, 2, 'SIM2K[-_ ]?47\\b'],
  ['ME17526', 'ME17.5.26', 'Bosch ME17.5.26', 'vag', 'Bosch', '0261S10912 / 04C906025', 'TriCore TC1724', 'PETROL', 1536, 'VW Polo/Golf / Skoda Fabia/Rapid / Seat Ibiza', '1.0L / 1.6L MPI EA211 (CWVA/CHYA)', '04C906025AA_ME17526', 110, 155, 386, 3, '\\bME\\s*17\\.?5\\.?26\\b|04C906025'],
  ['MED175', 'MED17.5', 'Bosch MED17.5', 'vag', 'Bosch', '0261S04310 / 06J906026A', 'TriCore TC1766', 'PETROL', 1536, 'VW Golf VI/Passat/Tiguan / Audi A3/A4', '1.8L / 2.0L TSI EA888 Gen1/Gen2', '1037502910_MED175', 200, 280, 442, 3, '\\bMED\\s*17\\.?5\\b(?![.\\d])'],
  ['MED1755', 'MED17.5.5', 'Bosch MED17.5.5', 'vag', 'Bosch', '0261S04520 / 03C906027CE', 'TriCore TC1766', 'PETROL', 1536, 'VW Golf VI/Scirocco/Polo GTI / Audi A1', '1.4L TSI Twincharger (CAVD/CTHD)', '1037514920_MED1755', 160, 240, 434, 3, '\\bMED\\s*17\\.?5\\.?5\\b|03C906027'],
  ['MED9', 'MED9', 'Bosch MED9 Family', 'vag', 'Bosch', '0261S02010 / 1K0907115A', 'Freescale MPC562', 'PETROL', 2048, 'VW Golf V / Audi A3/A4 / Skoda Octavia RS', '2.0L TFSI / FSI EA113', '1037375001_MED9', 200, 280, 412, 3, '\\bMED\\s*9\\b(?![.\\d])'],
  ['EMS3120', 'EMS3120', 'Continental EMS3120', 'renault', 'Continental', '23710-3521R / S180153001', 'TriCore TC1738', 'PETROL', 2048, 'Renault Logan/Sandero/Clio IV / Dacia', '0.9L TCe / 1.2L 16V / 1.6L K4M', '237103521R_EMS3120', 90, 140, 342, 3, 'EMS\\s*3120'],
  ['EMS3150', 'EMS3150', 'Continental EMS3150', 'renault', 'Continental', '23710-4810R / S180178001', 'TriCore TC1767', 'PETROL', 2048, 'Renault Clio IV RS / Megane / Nissan Juke', '1.6L TCe MR16DDT / 1.2 TCe', '237104810R_EMS3150', 200, 260, 378, 3, 'EMS\\s*3150'],
  ['V40V42', 'V40-V42', 'Valeo V40 / V42', 'renault', 'Valeo', '23710-1840R / VALEO-V42', 'Renesas SH7058', 'PETROL', 1024, 'Renault Duster/Logan/Sandero/Megane III', '1.6L K4M / 2.0L F4R MPI', '237101840R_V42', 143, 195, 318, 2, '\\bV4[02]\\b|VALEO[-_ ]?V4[02]'],
  ['HITACHISH7059', 'HITACHI SH7059', 'Nissan Hitachi SH7059', 'nissan', 'Hitachi', 'MEC107-110 / 23710-1AA0A', 'Renesas SH7059', 'PETROL', 1536, 'Nissan Murano/370Z/Maxima / Infiniti G37', '3.5L VQ35DE / 3.7L VQ37VHR', '23710-1AA0A', 328, 363, 392, 3, 'HITACHI\\s*SH7059|MEC107|23710-?1AA'],
  ['HITACHISH72531', 'HITACHI SH72531', 'Nissan Hitachi SH72531', 'nissan', 'Hitachi', 'BED401-100 / 23710-4BA0A', 'Renesas SH72531', 'PETROL', 1280, 'Nissan Qashqai/Rogue/Sentra / Infiniti', '1.2T / 2.0L MR20DD / 2.5L QR25', '23710-4BA0A', 144, 200, 404, 3, 'HITACHI\\s*SH72531|BED401|23710-?4BA0A'],
  ['HITACHISH7253X', 'HITACHI SH7253X', 'Nissan Hitachi SH7253x Gen2', 'nissan', 'Hitachi', 'BED431-100 / 23710-6CA0B', 'Renesas SH72531 / SH72533', 'PETROL', 2048, 'Nissan Altima L34 / Maxima / Patrol', '2.5L PR25DD / 3.5L VQ35DE', '23710-6CA0B', 188, 244, 412, 4, 'HITACHI\\s*SH7253X|BED431|23710-?6CA'],
  ['HITACHISH72543', 'HITACHI SH72543', 'Nissan Hitachi SH72543', 'nissan', 'Hitachi', 'BED501-100 / 23710-5AA2A', 'Renesas SH72543', 'PETROL', 2048, 'Nissan Murano Z52 / Infiniti Q50/QX60', '3.0T VR30DDTT / 3.5L VQ35', '23710-5AA2A', 300, 400, 438, 4, 'HITACHI\\s*SH72543|BED501|23710-?5AA'],
  ['HITACHIRH850', 'HITACHI RH850', 'Nissan Hitachi Gen3 RH850 / SH725x', 'nissan', 'Hitachi', '23703-6CA3A / BED590 / BED6xx', 'Renesas RH850 R7F701202 / R7F701205 / SH72543', 'PETROL', 4096, 'Nissan Altima L34 (2019–2026) / Sentra / Rogue / Kicks', '2.5L PR25DD / 2.0L KR20DDET VC-Turbo', '23710-6CF0A', 188, 244, 468, 4, 'HITACHI\\s*(?:RH850|GEN3)|BED(?:59\\d|6\\d\\d)|23703[-_ ]?6CA[0-9A-Z]{2}|23710[-_ ]?6C[AF][0-9A-Z]{2}'],
  ['CRD2', 'CRD2', 'Delphi CRD2 (OM651)', 'mercedes', 'Delphi', 'A6519001100 / 6519023100', 'Freescale MPC5566', 'DIESEL', 3072, 'Mercedes-Benz W204/W212/W906 Sprinter', '2.1L OM651 CDI', '6519023100_CRD2', 170, 400, 536, 4, '\\bCRD2\\b'],
  ['EDC17C66', 'EDC17C66', 'Bosch EDC17C66', 'mercedes', 'Bosch', '0281031620 / A6519007503', 'TriCore TC1793', 'DIESEL', 4096, 'Mercedes-Benz W205/W213/V-Class/Sprinter', '2.1L OM651 / 1.6L OM626 Euro 6', '10SW021940_EDC17C66', 190, 440, 618, 4, 'EDC\\s*17C66'],
  ['EDC17CP10', 'EDC17CP10', 'Bosch EDC17CP10', 'mercedes', 'Bosch', '0281016380 / A6429001201', 'TriCore TC1796', 'DIESEL', 2048, 'Mercedes-Benz W204/W212/W164/W906', '3.0L OM642 V6 CDI', '1037508420_EDC17CP10', 231, 540, 572, 4, 'EDC\\s*17CP10'],
  ['MED1771', 'MED17.7.1', 'Bosch MED17.7.1', 'mercedes', 'Bosch', '0261S08810 / A2769001800', 'TriCore TC1797', 'PETROL', 4096, 'Mercedes-Benz C350/E350/ML350/S500', '3.5L M276 V6 / 4.7L M278 V8', '1037524910_MED1771', 306, 370, 514, 4, '\\bMED\\s*17\\.?7\\.?1\\b'],
  ['MED1773', 'MED17.7.3', 'Bosch MED17.7.3', 'mercedes', 'Bosch', '0261S10980 / A2769004200', 'TriCore TC1797', 'PETROL', 4096, 'Mercedes-Benz C400/E400/CLS400/GLE450', '3.0L M276 BiTurbo V6', '10SW014210_MED1773', 333, 480, 548, 4, '\\bMED\\s*17\\.?7\\.?3\\b'],
  ['ACDELCOE37', 'ACDELCO E37', 'GM ACDelco E37', 'chevrolet', 'ACDelco / GM', '12612384 / 12635821', 'Freescale MPC5565', 'PETROL', 2048, 'Chevrolet Cobalt/Malibu/Equinox / GMC', '2.2L / 2.4L Ecotec LE5/LE9', '12635821_E37', 171, 226, 368, 3, '(?:ACDELCO\\s*)?\\bE37\\b|12612384|12635821'],
  ['ACDELCOE38', 'ACDELCO E38', 'GM ACDelco E38', 'chevrolet', 'ACDelco / GM', '12612397 / 12633238', 'Freescale MPC561', 'PETROL', 2048, 'Chevrolet Camaro SS/Corvette C6/Silverado', '5.3L / 6.0L / 6.2L LS3/L99 V8', '12633238_E38', 426, 569, 412, 3, '(?:ACDELCO\\s*)?\\bE38\\b|12612397|12633238', true],
  ['ACDELCOE39A', 'ACDELCO E39A', 'GM ACDelco E39A', 'opel', 'ACDelco / GM', '12653998 / 12655476', 'Freescale MPC5566', 'PETROL', 3072, 'Opel Insignia / Buick Regal / Chevrolet Malibu', '2.0L Turbo LTG / A20NFT', '12655476_E39A', 250, 400, 424, 4, '(?:ACDELCO\\s*)?\\bE39A\\b|12653998|12655476'],
  ['ACDELCOE80', 'ACDELCO E80', 'GM ACDelco E80', 'chevrolet', 'ACDelco / GM', '12664758 / 12671190', 'Freescale MPC5676', 'PETROL', 2560, 'Chevrolet Cruze/Malibu/Trax / Opel', '1.4L / 1.5L Turbo LE2/LFV', '12671190_E80', 160, 250, 438, 4, '(?:ACDELCO\\s*)?\\bE80\\b|12664758|12671190'],
  ['ACDELCOE92', 'ACDELCO E92', 'GM ACDelco E92', 'opel', 'ACDelco / GM', '12656993 / 12663390', 'Freescale MPC5674', 'PETROL', 4096, 'Chevrolet Camaro/Corvette C7 / Cadillac CTS-V', '6.2L LT1/LT4 V8 & 3.6L V6', '12663390_E92', 455, 617, 468, 4, '(?:ACDELCO\\s*)?\\bE92\\b|12656993|12663390', true],
  ['EDC16C34', 'EDC16C34', 'Bosch EDC16C34', 'peugeot', 'Bosch', '0281012462 / 9661773380', 'Freescale MPC562', 'DIESEL', 2048, 'Peugeot 207/307/308 / Citroen C4 / Ford Focus', '1.6L HDi / TDCi DV6TED4', '1037380749_EDC16C34', 109, 240, 438, 3, 'EDC\\s*16C34'],
  ['SID807A', 'SID807A', 'Continental SID807EVO (807A)', 'peugeot', 'Continental', 'S180123008 / 9802685380', 'TriCore TC1797', 'DIESEL', 2048, 'Peugeot 308/3008/5008 / Citroen C4 / Volvo', '1.6L e-HDi DV6C Euro 5+', '9802685380_SID807A', 115, 270, 504, 4, 'SID\\s*807A'],
  ['MED17810', 'MED17.8.10', 'Bosch MED17.8.10', 'china', 'Bosch', '0261S12940 / F01R00D985', 'TriCore TC1728 / TC1782', 'PETROL', 2560, 'Chery Tiggo 7/8 / Geely / Haval / Changan', '1.5L / 1.6L / 2.0L T-GDI', '10SW028410_MED17810', 197, 290, 436, 3, '\\bMED\\s*17\\.?8\\.?10\\b|F01R00D985'],
  ['GPEC2', 'GPEC2', 'Continental GPEC2 / GPEC2A', 'jeep', 'Continental', 'P68204120AA / P05150892AC', 'Freescale MPC5566', 'PETROL', 4096, 'Jeep Wrangler/Grand Cherokee / Dodge Charger/Challenger', '3.6L Pentastar / 5.7L & 6.4L HEMI V8', '68204120AA_GPEC2', 485, 644, 478, 4, '\\bGPEC2A?\\b|P68204120'],
];

export const ECU_MODULE_SPECS: EcuModuleSpec[] = RAW_MODULE_SPECS.map((r) => ({
  moduleCode: r[0],
  ecuId: r[1],
  displayName: r[2],
  brandId: r[3],
  manufacturer: r[4],
  partNumber: r[5],
  mcu: r[6],
  fuel: r[7],
  fileSizeBytes: r[8] * K,
  vehicleLabel: r[9],
  engineLabel: r[10],
  softwareVersion: r[11],
  stockHp: r[12],
  stockNm: r[13],
  dtcCount: r[14],
  blockCount: r[15],
  extraPattern: r[16],
  supportsLaunch: r[17],
}));

/** Deterministic 32-bit FNV-1a hex seed so every ECU has a stable, unique baseSeedHex & block hashes */
function fnv32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makeSeedHex(code: string): string {
  return fnv32(`ATUNER:${code}`).toString(16).toUpperCase().padStart(8, '0');
}

function makeBlockHexes(code: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const v = fnv32(`ATUNER:${code}:B${i}`) & 0xffff;
    return `0x${v.toString(16).toUpperCase().padStart(4, '0')}`;
  });
}

function sanitizeFileName(brandId: string, moduleCode: string, sw: string): string {
  const b = brandId.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const m = moduleCode.toUpperCase().replace(/[^A-Z0-9_]+/g, '');
  const s = sw.toUpperCase().replace(/[^A-Z0-9_-]+/g, '').slice(0, 20);
  return `${b}_${m}_${s}.bin`.slice(0, 110);
}

/** Lookup map by workspace ecuId (e.g. 'MED17.5.25' -> spec) */
export const MODULE_SPEC_BY_ECU_ID: Record<string, EcuModuleSpec> = Object.fromEntries(
  ECU_MODULE_SPECS.map((spec) => [spec.ecuId, spec])
);

/** Lookup map by raw .dll module code (e.g. 'MED17525' -> spec) */
export const MODULE_SPEC_BY_CODE: Record<string, EcuModuleSpec> = Object.fromEntries(
  ECU_MODULE_SPECS.map((spec) => [spec.moduleCode.toUpperCase(), spec])
);

/** Convert a module spec into a full workspace EcuDefinition */
export function specToEcuDefinition(spec: EcuModuleSpec): EcuDefinition {
  const firestoreFuel: 'PETROL' | 'DIESEL' = spec.fuel === 'DIESEL' ? 'DIESEL' : 'PETROL';
  return {
    id: spec.ecuId,
    displayName: spec.displayName,
    headerTitle: `${spec.manufacturer} ${spec.displayName}`.replace(
      /^(Bosch|Siemens|Continental|Delphi|Magneti Marelli|ZF|Cummins|Denso|Hitachi|Keihin|Transtron|Melco)\s+\1\s+/i,
      '$1 '
    ),
    brandId: spec.brandId,
    fuelType: firestoreFuel,
    softwareVersion: spec.softwareVersion,
    defaultFileName: sanitizeFileName(spec.brandId, spec.moduleCode, spec.softwareVersion),
    fileSizeBytes: spec.fileSizeBytes,
    baseSeedHex: makeSeedHex(spec.moduleCode),
    vehicleLabel: spec.vehicleLabel,
    engineLabel: spec.engineLabel,
    totalDtcCount: spec.dtcCount,
    baseDisabledDtcCount: 0,
    blockCount: Math.min(6, Math.max(1, spec.blockCount)),
    initialBlockHexes: makeBlockHexes(spec.moduleCode, Math.min(6, Math.max(1, spec.blockCount))),
    supportsLaunch: spec.supportsLaunch,
    stockHp: spec.stockHp,
    stockNm: spec.stockNm,
    moduleCode: spec.moduleCode,
    partNumber: spec.partNumber,
    mcu: spec.mcu,
    manufacturer: spec.manufacturer,
    moduleCategory: spec.fuel === 'TCU' ? 'TCU' : 'ECU',
  };
}

/**
 * Merges all 220 verified ECU/TCU modules cleanly into CAR_BRANDS:
 * - Enriches existing workspace ECUs with moduleCode, partNumber, mcu, manufacturer
 * - Adds missing OEM brand groups (Fiat/Alfa/Iveco, Ford/Mazda, Volvo, Porsche, JLR, Honda, China, Jeep, Dodge, Chrysler, Heavy Duty)
 * - Appends every new ECU/TCU under its exact OEM manufacturer without duplicating any ecuId
 */
export function mergeModulesIntoBrands(baseBrands: BrandDefinition[]): BrandDefinition[] {
  const brandMap = new Map<BrandId, BrandDefinition>();
  const existingIds = new Set<string>();

  for (const b of baseBrands) {
    const enrichedEcus = b.ecus.map((e) => {
      existingIds.add(e.id);
      const spec = MODULE_SPEC_BY_ECU_ID[e.id];
      if (!spec) return e;
      return {
        ...e,
        moduleCode: e.moduleCode ?? spec.moduleCode,
        partNumber: e.partNumber ?? spec.partNumber,
        mcu: e.mcu ?? spec.mcu,
        manufacturer: e.manufacturer ?? spec.manufacturer,
        moduleCategory: e.moduleCategory ?? (spec.fuel === 'TCU' ? 'TCU' : 'ECU'),
      };
    });
    brandMap.set(b.id, { ...b, ecus: enrichedEcus });
  }

  for (const hdr of EXTRA_BRAND_HEADERS) {
    if (!brandMap.has(hdr.id)) {
      brandMap.set(hdr.id, { id: hdr.id, name: hdr.name, ecus: [] });
    }
  }

  // Ensure China/Jeep/Dodge/Chrysler also have their iconic GPEC2 / ME17.8.8 entries if empty later
  for (const spec of ECU_MODULE_SPECS) {
    if (existingIds.has(spec.ecuId)) continue;
    const targetBrand = brandMap.get(spec.brandId);
    if (!targetBrand) continue;
    targetBrand.ecus.push(specToEcuDefinition(spec));
    existingIds.add(spec.ecuId);
  }

  // Return non-empty brands in clean logical order (preserve base order first, then new OEM groups)
  const ordered: BrandDefinition[] = [];
  for (const b of baseBrands) {
    const entry = brandMap.get(b.id);
    if (entry && entry.ecus.length > 0) ordered.push(entry);
  }
  for (const hdr of EXTRA_BRAND_HEADERS) {
    if (baseBrands.some((b) => b.id === hdr.id)) continue;
    const entry = brandMap.get(hdr.id);
    if (entry && entry.ecus.length > 0) ordered.push(entry);
  }
  return ordered;
}

/**
 * Longest-first auto-detection rules built from all 220 verified modules so specific variants
 * (e.g. EDC16CP33RENAULT2, SIMOS1841C8, MED17.5.25, IAW5SF8HW413) always beat base families
 * (EDC16CP33, SIMOS18, MED17, IAW5SF).
 */
export interface ModuleDetectionRule {
  pattern: RegExp;
  ecuId: string;
  mcu: string;
  partNumber: string;
  moduleCode: string;
  priority: number;
}

function escapeRx(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const MODULE_DETECTION_RULES: ModuleDetectionRule[] = [...ECU_MODULE_SPECS]
  .sort((a, b) => {
    // Specific variants first (longer moduleCode first; base generic modules last)
    const genericSet = new Set([
      'EDC15', 'EDC15C', 'EDC16', 'EDC16U', 'EDC16CP3', 'EDC17',
      'MDG1', 'ME9', 'MED17', 'MEVD', 'SIMOS', 'DELCO', 'ENGINECONTROL',
      'DCM1', 'DCM6', 'MJET', 'EMS2', 'EMS3', 'EMS21',
    ]);
    const ag = genericSet.has(a.moduleCode) ? 1 : 0;
    const bg = genericSet.has(b.moduleCode) ? 1 : 0;
    if (ag !== bg) return ag - bg;
    return b.moduleCode.length - a.moduleCode.length;
  })
  .map((spec, idx) => {
    const rawCodeRx =
      spec.moduleCode.length >= 5 || !spec.extraPattern
        ? `\\b${escapeRx(spec.moduleCode)}(?:\\.DLL)?\\b`
        : `\\b${escapeRx(spec.moduleCode)}\\.DLL\\b`;
    const combined = spec.extraPattern
      ? `(?:${spec.extraPattern}|${rawCodeRx})`
      : rawCodeRx;
    return {
      pattern: new RegExp(combined, 'i'),
      ecuId: spec.ecuId,
      mcu: spec.mcu,
      partNumber: spec.partNumber,
      moduleCode: spec.moduleCode,
      priority: idx,
    };
  });
