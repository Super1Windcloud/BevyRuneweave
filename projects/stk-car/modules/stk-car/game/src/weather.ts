export const weatherKinds = ["rain", "snow"] as const;
export type WeatherKind = typeof weatherKinds[number];
export interface TrackWeather { kind: WeatherKind; lightning: boolean; }
export const weatherPeriodHeight = 8;
export const weatherModel = (kind: WeatherKind): string => `models/weather-${kind}.glb`;
export const kartParticles = {
  boost: "models/race-boost.glb",
  sparks: "models/race-sparks.glb",
} as const;

export class Weather {
  private elapsed = 0;
  private nextLightning = 12 + Math.random() * 20;
  private flash = 0;

  constructor(readonly spec: TrackWeather) {}

  update(dt: number): { offset: number; flash?: number } {
    this.elapsed += dt;
    const offset = -(this.elapsed * (this.spec.kind === "rain" ? 30 : 10)) % weatherPeriodHeight;
    if (!this.spec.lightning) return { offset };
    if (this.elapsed >= this.nextLightning) {
      this.nextLightning = this.elapsed + 35 + Math.random() * 35;
      this.flash = 1;
      return { offset, flash: 1 };
    }
    if (this.flash > 0 && dt > 0) {
      this.flash = Math.max(0, this.flash - dt);
      return { offset, flash: this.flash };
    }
    return { offset };
  }
}
