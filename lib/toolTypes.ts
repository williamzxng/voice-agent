export type CurrentWeather = {
  location: string;
  localTime: string;
  timezone: string;
  conditions: string;
  temperatureC: number;
  precipitationMm: number;
  windKmh: number;
  source: "Open-Meteo";
};

export type CurrencyConversion = {
  amount: number;
  from: string;
  to: string;
  convertedAmount: number;
  rate: number;
  rateDate: string | null;
  source: "Frankfurter" | null;
};

export type ToolResult = { value: number | CurrentWeather | CurrencyConversion; expression?: string; steps?: string[] } | { error: string };
export type Approval = { ticket: string; location: string };
export type Activity = {
  id: string;
  name: string;
  earlier?: boolean;
  conversion?: CurrencyConversion;
  status: "Running" | "Confirm" | "Done" | "Failed" | "Declined" | "Cancelled";
  detail: string;
  steps?: string[];
};
