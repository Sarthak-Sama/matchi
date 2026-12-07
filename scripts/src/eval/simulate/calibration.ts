import { mean } from "../../lib/stats.js";

export interface CalibrationSample {
  pBest: number;
  topIsBest: boolean;
  riskYen: number;
  realisedRegretYen: number;
}

const CALIBRATION_BINS = 10;

export interface PBestBin {
  from: number;
  to: number;
  n: number;
  meanPBest: number;
  hitRate: number;
}

export interface RiskBin {
  n: number;
  meanRiskYen: number;
  meanRealisedRegretYen: number;
}

export interface Calibration {
  samples: number;
  pBestBins: PBestBin[];
  riskBins: RiskBin[];
  ece: number;
}

export function calibrate(samples: readonly CalibrationSample[]): Calibration {
  const pBestBins: PBestBin[] = [];
  let gap = 0;
  for (let b = 0; b < CALIBRATION_BINS; b++) {
    const from = b / CALIBRATION_BINS;
    const to = (b + 1) / CALIBRATION_BINS;
    const inBin = samples.filter(
      (s) => s.pBest >= from && (s.pBest < to || (b === CALIBRATION_BINS - 1 && s.pBest <= to)),
    );
    const meanPBest = mean(inBin.map((s) => s.pBest));
    const hitRate = mean(inBin.map((s) => (s.topIsBest ? 1 : 0)));
    if (inBin.length > 0) gap += (inBin.length / samples.length) * Math.abs(meanPBest - hitRate);
    pBestBins.push({ from, to, n: inBin.length, meanPBest, hitRate });
  }
  return {
    samples: samples.length,
    pBestBins,
    riskBins: riskBins(samples),
    ece: samples.length > 0 ? gap : NaN,
  };
}

function riskBins(samples: readonly CalibrationSample[]): RiskBin[] {
  const sorted = [...samples].sort((a, b) => a.riskYen - b.riskYen);
  return Array.from({ length: CALIBRATION_BINS }, (_, b) => {
    const inBin = sorted.slice(
      Math.floor((b * sorted.length) / CALIBRATION_BINS),
      Math.floor(((b + 1) * sorted.length) / CALIBRATION_BINS),
    );
    return {
      n: inBin.length,
      meanRiskYen: mean(inBin.map((s) => s.riskYen)),
      meanRealisedRegretYen: mean(inBin.map((s) => s.realisedRegretYen)),
    };
  });
}
