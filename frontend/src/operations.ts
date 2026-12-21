export interface Configuration {
  database: string;
  modelConfigured: boolean;
  model: string | null;
  tirionConfigured: boolean;
  sonarConfigured: boolean;
  githubConfigured: boolean;
  demoWritable: boolean;
}

export interface Incident {
  id: number;
  run: string;
  category: string;
  disposition: string;
  severity: string;
  detectedAt: string;
  status: string;
  outcome: string;
  attempts: number;
  errorCode: string;
  diagnosis: { rootCause: string; confidence: string } | null;
}

export interface Operations {
  status: 'connected';
  configuration: Configuration;
  report: {
    generatedAt: string;
    completedEpochs: number;
    successfulPipelines: number;
    warehouseReplays: number;
    failureAttempts: number;
    workflowHandoffs: number;
    checkpoints: number;
    open: number;
    recovered: number;
    pendingApprovals: {
      repository: string;
      number: number;
      url: string | null;
      decision: string;
      draft: boolean;
      checkedAt: string | null;
    }[];
    sonar: {
      project: string;
      branch: string;
      checkedAt: string;
      assessment: {
        revision: string;
        state: string;
        findings?: {
          state: string;
          total?: number;
          issues?: {
            key: string;
            component: string;
            message: string;
            line?: number;
            type?: string;
            severity?: string;
          }[];
        };
      };
    }[];
    agents: { name: string; decisions: number }[];
    incidents: Incident[];
  };
  pipelines: {
    id: number;
    batchId: string;
    name: string;
    status: string;
    input: number;
    output: number;
    detail: string;
  }[];
  attempts: {
    id: number;
    incidentId: number | null;
    attempt: number;
    time: string;
    status: string;
    code: string;
    pipeline: string;
    auditAttempt: number | null;
  }[];
  handoffs: {
    id: number;
    run: string;
    agent: string;
    state: string;
    next: string;
    time: string;
    summary: string;
  }[];
  checkpoints: {
    id: number;
    run: string;
    checkpoint: string;
    time: string;
    status: string;
    phase: string;
    superstep: number;
  }[];
}

export type Snapshot =
  | Operations
  | { status: 'waiting' | 'unavailable'; configuration: Configuration };
