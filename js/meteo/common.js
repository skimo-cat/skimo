// Shared by the map's forecast layers (forecast.js) and their worker (worker.js)
export const LAPSE = 0.0065;              // °C less per metre up
export const SNOW_RATIO = 0.7;            // cm of new snow per mm of water (as Open-Meteo)
export const snowFraction = t => t <= 0 ? 1 : t >= 2 ? 0 : 1 - t / 2;   // of the precipitation, by temperature (°C)
export const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
export const tileLat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
export const tileLon = (x, z) => x / 2 ** z * 360 - 180;

// Colours: [value, [r, g, b, a]]
export const SNOW_STOPS = [[0.5, [190, 225, 255, 0]], [1, [190, 225, 255, 110]], [5, [120, 180, 250, 150]], [10, [60, 120, 235, 170]],
    [20, [90, 60, 210, 185]], [30, [150, 50, 190, 195]], [50, [215, 50, 150, 205]], [80, [245, 110, 90, 215]], [120, [255, 200, 120, 225]]];
