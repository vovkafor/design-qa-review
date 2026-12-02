import { DEFAULT_VISION_MODEL, reviewVisual } from './vision.js';
import type { VisualInput, VisualReview } from './vision.js';

type Label = 'same' | 'difference';
type Mode = 'full' | 'crop';

export interface VisionBenchmarkCase {
  id: string;
  label: Label;
  full: VisualInput;
  crop: VisualInput;
}

export interface VisionBenchmarkOptions {
  model?: string;
  repetitions?: number;
}

interface VisionBenchmarkObservation extends VisualReview {
  id: string;
  label: Label;
  mode: Mode;
  repetition: number;
  inputImageBytes: number;
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.ceil(sorted.length * fraction) - 1]!;
}

function summarize(observations: readonly VisionBenchmarkObservation[]) {
  const correct = observations.filter(observation => observation.kind === observation.label).length;
  const uncertain = observations.filter(observation => observation.kind === 'uncertain').length;
  const misses = observations.filter(
    observation => observation.label === 'difference' && observation.kind === 'same',
  ).length;
  const falseAlarms = observations.filter(
    observation => observation.label === 'same' && observation.kind === 'difference',
  ).length;
  const durations = observations.map(observation => observation.elapsedMs).sort((a, b) => a - b);
  return {
    cases: observations.length,
    correct,
    uncertain,
    misses,
    falseAlarms,
    accuracy: correct / observations.length,
    coverage: (observations.length - uncertain) / observations.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
    totalImageBytes: observations.reduce((sum, observation) => sum + observation.inputImageBytes, 0),
  };
}

export async function runVisionBenchmark(
  cases: readonly VisionBenchmarkCase[],
  { model = DEFAULT_VISION_MODEL, repetitions = 1 }: VisionBenchmarkOptions = {},
) {
  if (!cases.length) throw new Error('Provide at least one labeled vision case.');
  if (new Set(cases.map(item => item.id)).size !== cases.length) {
    throw new Error('Vision benchmark case IDs must be unique.');
  }
  if (!Number.isSafeInteger(repetitions) || repetitions < 1) {
    throw new Error('Vision benchmark repetitions must be a positive integer.');
  }

  const observations: VisionBenchmarkObservation[] = [];
  for (let repetition = 0; repetition < repetitions; repetition += 1) {
    for (const [index, item] of cases.entries()) {
      // Alternate which input runs first to reduce systematic warm-up bias.
      const modes: readonly Mode[] = (index + repetition) % 2 ? ['crop', 'full'] : ['full', 'crop'];
      for (const mode of modes) {
        const input = item[mode];
        observations.push({
          ...await reviewVisual(input, model),
          id: item.id,
          label: item.label,
          mode,
          repetition: repetition + 1,
          inputImageBytes: input.expected.length + input.actual.length,
        });
      }
    }
  }

  return {
    model,
    labeledCases: cases.length,
    repetitions,
    modes: {
      full: summarize(observations.filter(observation => observation.mode === 'full')),
      crop: summarize(observations.filter(observation => observation.mode === 'crop')),
    },
    observations,
  };
}
