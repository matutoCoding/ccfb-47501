/** 默认洗车程序：预洗 → 泡沫 → 高压 → 风干 四段 */
import type { WashProgram, WashStage } from '../types';
import { uid } from './math.ts';

function stage(
  type: WashStage['type'],
  name: string,
  durationSec: number,
  pressureBar: number,
  foamConcentration: number,
  color: string,
  kinds: WashStage['nozzleKinds'],
): WashStage {
  return { id: uid('stg'), type, name, durationSec, pressureBar, foamConcentration, color, nozzleKinds: kinds };
}

export function buildStandardProgram(): WashProgram {
  return {
    id: uid('prg'),
    name: '标准四步精洗程序',
    conveyorSpeed: 0.18,
    stages: [
      stage('prewash', '预洗浸润', 28, 3.5, 0, '#38bdf8', ['prewash', 'highPressure']),
      stage('foam', '泡沫包覆', 34, 2.2, 3.5, '#d8f3ff', ['foam', 'prewash']),
      stage('highPressure', '高压冲洗', 30, 8.5, 0, '#22d3ee', ['highPressure']),
      stage('dryer', '风干预干', 22, 0.6, 0, '#fbbf24', ['dryer']),
    ],
    builtin: true,
    updatedAt: Date.now(),
  };
}

export function buildExpressProgram(): WashProgram {
  const p = buildStandardProgram();
  return {
    ...p,
    id: uid('prg'),
    name: '快速通道程序（节水）',
    conveyorSpeed: 0.26,
    stages: p.stages.map((s) =>
      s.type === 'foam'
        ? { ...s, id: uid('stg'), durationSec: 22, foamConcentration: 2.2 }
        : s.type === 'dryer'
          ? { ...s, id: uid('stg'), durationSec: 16 }
          : { ...s, id: uid('stg'), durationSec: Math.round(s.durationSec * 0.75) },
    ),
    builtin: true,
    updatedAt: Date.now(),
  };
}
