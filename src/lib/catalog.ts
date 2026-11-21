/** Optional starter catalog. Values are common industry starting points and MUST be reviewed/edited by the business owner. */
export const STARTER_PRODUCTS = [
  { name: "Dates", sku: "DATES", storageType: "refrigerated", tempMin: 0, tempMax: 4, humidityMin: 65, humidityMax: 75, maxStorageDays: 270, monthlyDeteriorationPct: 0.5 },
  { name: "Pomegranates", sku: "POMEG", storageType: "refrigerated", tempMin: 5, tempMax: 7, humidityMin: 90, humidityMax: 95, maxStorageDays: 90, monthlyDeteriorationPct: 2 },
  { name: "Oranges", sku: "ORANG", storageType: "refrigerated", tempMin: 3, tempMax: 8, humidityMin: 85, humidityMax: 90, maxStorageDays: 60, monthlyDeteriorationPct: 3 },
  { name: "Apples", sku: "APPLE", storageType: "refrigerated", tempMin: 0, tempMax: 4, humidityMin: 90, humidityMax: 95, maxStorageDays: 150, monthlyDeteriorationPct: 1.5 },
  { name: "Grapes", sku: "GRAPE", storageType: "refrigerated", tempMin: -1, tempMax: 0, humidityMin: 90, humidityMax: 95, maxStorageDays: 45, monthlyDeteriorationPct: 4 },
  { name: "Peaches", sku: "PEACH", storageType: "refrigerated", tempMin: 0, tempMax: 2, humidityMin: 90, humidityMax: 95, maxStorageDays: 21, monthlyDeteriorationPct: 8 },
  { name: "Apricots", sku: "APRIC", storageType: "refrigerated", tempMin: 0, tempMax: 2, humidityMin: 90, humidityMax: 95, maxStorageDays: 18, monthlyDeteriorationPct: 8 },
  { name: "Figs", sku: "FIGS", storageType: "refrigerated", tempMin: 0, tempMax: 2, humidityMin: 85, humidityMax: 90, maxStorageDays: 10, monthlyDeteriorationPct: 15 },
  { name: "Potatoes", sku: "POTAT", storageType: "refrigerated", tempMin: 4, tempMax: 10, humidityMin: 90, humidityMax: 95, maxStorageDays: 150, monthlyDeteriorationPct: 1 },
  { name: "Onions", sku: "ONION", storageType: "ambient", tempMin: 0, tempMax: 4, humidityMin: 65, humidityMax: 70, maxStorageDays: 180, monthlyDeteriorationPct: 1 },
] as const;

export const DEFAULT_GRADES = [
  { code: "A", name: "Grade A", rank: 1, isRejected: false },
  { code: "B", name: "Grade B", rank: 2, isRejected: false },
  { code: "C", name: "Grade C", rank: 3, isRejected: false },
  { code: "REJ", name: "Rejected", rank: 9, isRejected: true },
];
export const DEFAULT_FORMATS = [1, 2, 5, 10, 15, 20].map((k) => ({ name: `${k} kg carton`, netKg: k, packagingType: "carton" }));
