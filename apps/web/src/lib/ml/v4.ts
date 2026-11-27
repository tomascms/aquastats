import type { Predictor } from "./backtest";
import { calibrated } from "./calibration";
import { V1_CALIBRATION } from "./v1";
import { predictV4, V4_DEFAULT_HYPER, type V4Hyper } from "./v4/model";

/** O v4 sem conformal (o torneio afina `hyper`). */
export function v4Base(hyper: V4Hyper = V4_DEFAULT_HYPER): Predictor {
  return {
    name: "v4.0",
    description: "Modelo hierárquico dinâmico: forma do atleta (Kalman), desvio por tipo de rep, contexto em três níveis e efeito da sessão.",
    predict: (team, horizon) => predictV4(team, horizon, hyper),
  };
}

export const V4: Predictor = calibrated(v4Base(V4_DEFAULT_HYPER), "v4.0 + conformal", V1_CALIBRATION);
