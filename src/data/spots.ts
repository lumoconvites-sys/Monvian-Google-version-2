import type { Spot, WeatherInfo } from '../types.js';
import { CAMPOS_36_BUILT_SPOTS } from './campos36Catalog.js';

// Verified catalog of 36 real tourist attractions of Campos do Jordão - SP (v2 catalog).
export const CAMPOS_SPOTS: Spot[] = CAMPOS_36_BUILT_SPOTS;

export const INITIAL_WEATHER: WeatherInfo = {
  temperature: 13,
  condition: 'Clima de Montanha • Nevoeiro Suave',
  humidity: 78,
  windSpeed: 12,
  altitude: '1.628m (Altitude Média)',
  thermalSensation: 11,
  rainChance: 25,
  forecast: [
    { day: 'Hoje', temp: 13, icon: 'cloud-fog' },
    { day: 'Amanhã', temp: 11, icon: 'cloud-snow' },
    { day: 'Dom', temp: 14, icon: 'sun-cloud' },
    { day: 'Seg', temp: 16, icon: 'sun' },
    { day: 'Ter', temp: 12, icon: 'cloud-rain' },
  ],
};
