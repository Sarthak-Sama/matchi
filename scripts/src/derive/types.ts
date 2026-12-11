import type { Pool } from "pg";

export interface StepOutput {
  readonly rowsWritten: number;
}

export interface StepResult extends StepOutput {
  readonly name: string;
  readonly durationMs: number;
}

export type StepRunner = (pool: Pool) => Promise<StepOutput>;
